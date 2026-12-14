import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { ALL_HITO_FIELDS, TIPO_SERVICIO_BOOL_FIELDS, getHitosForTask } from '@/lib/servicios/hitos'
import { finalizadoPorEtapa } from '@/lib/servicios/progreso'
import { odooAuth, odooCall } from '@/lib/odoo'
// Datos operativos en vivo (hitos, GPS, servicios recién creados como subtareas
// de devolución) — nunca debe servirse cacheado, ni la ruta ni los fetch a Odoo.
export const dynamic = 'force-dynamic'




const BASE_FIELDS = ['name', 'stage_id', 'partner_id', 'date_deadline', 'parent_id', 'create_date']
const CANDIDATE_FIELDS = [
  'x_studio_fecha_de_la_programacin',
  'x_studio_hora_de_cita',
  'x_studio_placa',
  'x_studio_placa_carreta',
  'x_studio_conductor',
  'x_studio_referenciabooking',
  'x_studio_agencia',
  'x_studio_nmero_de_contenedor',
  'x_studio_almacen_de_retiro',
  'x_studio_almacen_de_destino',
  'x_studio_almacen_de_devolucion',
  'x_studio_es_importacion',
  'x_studio_modalidad_de_devolucion',
  'x_studio_modalidad_de_retiro',
  ...TIPO_SERVICIO_BOOL_FIELDS,
  ...ALL_HITO_FIELDS,
]

export async function GET(req: NextRequest) {
  try {
    // Auth
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

    const { data: profile } = await supabase
      .from('user_profiles')
      .select('role, odoo_employee_id, odoo_employee_name')
      .eq('id', user.id)
      .single()

    if (!profile || (profile.role !== 'conductor' && profile.role !== 'admin')) {
      return NextResponse.json({ error: 'Acceso denegado' }, { status: 403 })
    }

    const employeeName: string = profile.odoo_employee_name || ''
    const employeeId: number | null = profile.odoo_employee_id || null

    if (!employeeName && !employeeId) {
      return NextResponse.json({ tasks: [], stats: { total: 0, porEtapa: {}, clientes: [] }, month: '' })
    }

    // Month filter from ?month=YYYY-MM
    const { searchParams } = new URL(req.url)
    const monthParam = searchParams.get('month') || ''

    const uid = await odooAuth()

    // Discover valid fields + conductor field type
    const fieldsMeta = await odooCall<Record<string, { type: string }>>(
      uid, 'project.task', 'fields_get', [CANDIDATE_FIELDS], { attributes: ['type'] }
    )
    const validExtraFields = Object.keys(fieldsMeta)
    const fields = [...BASE_FIELDS, ...validExtraFields]

    // Find project
    const projects = await odooCall<{ id: number }[]>(
      uid, 'project.project', 'search_read',
      [[['name', 'ilike', 'Servicio de Transporte']]],
      { fields: ['id'], limit: 1 }
    )
    if (!projects.length) return NextResponse.json({ error: 'Proyecto no encontrado' }, { status: 404 })
    const projectId = projects[0].id

    // Build conductor filter
    const conductorType = fieldsMeta['x_studio_conductor']?.type
    const conductorFilter: unknown[] =
      conductorType === 'many2one' && employeeId
        ? [['x_studio_conductor', '=', employeeId]]
        : [['x_studio_conductor', 'ilike', employeeName]]

    const domain: unknown[] = [['project_id', '=', projectId], ...conductorFilter]

    // Month date filter
    if (monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
      const [year, month] = monthParam.split('-').map(Number)
      const startDate = `${year}-${String(month).padStart(2, '0')}-01`
      const lastDay = new Date(year, month, 0).getDate()
      const endDate = `${year}-${String(month).padStart(2, '0')}-${lastDay}`
      const dateField = validExtraFields.includes('x_studio_fecha_de_la_programacin')
        ? 'x_studio_fecha_de_la_programacin'
        : 'date_deadline'
      if (dateField) {
        // Las subtareas (p.ej. "Devolución de vacío" creadas cuando un servicio
        // termina antes y la devolución queda como tarea vinculada, ver
        // FEATURES.MD §6) no suelen tener x_studio_fecha_de_la_programacin
        // seteado, así que nunca calzarían con el rango de fecha normal y
        // desaparecerían de todos los meses. Para esas (parent_id seteado) se
        // usa su fecha de creación como fallback.
        domain.push('|',
          '&', [dateField, '>=', startDate], [dateField, '<=', endDate],
          '&', ['parent_id', '!=', false],
          '&', ['create_date', '>=', `${startDate} 00:00:00`], ['create_date', '<=', `${endDate} 23:59:59`],
        )
      }
    }

    const tasks = await odooCall<any[]>(
      uid, 'project.task', 'search_read', [domain],
      { fields, order: 'name desc', limit: 500 }
    )

    // Las subtareas (ej. "Devolución de vacío") se crean duplicando una
    // plantilla en blanco (ver automatización de Odoo), no copiando los datos
    // del servicio padre — así que contenedor, booking, agencia y almacén de
    // devolución les quedan vacíos aunque el conductor los necesita para
    // saber de qué servicio se trata. Si vienen vacíos, se completan con los
    // del servicio padre (nunca se pisa lo que la subtarea sí trae propio,
    // como su placa/conductor, que legítimamente son distintos).
    const PARENT_FALLBACK_FIELDS = [
      'x_studio_nmero_de_contenedor', 'x_studio_referenciabooking',
      'x_studio_agencia', 'x_studio_almacen_de_devolucion',
    ].filter(f => validExtraFields.includes(f))

    if (PARENT_FALLBACK_FIELDS.length > 0) {
      const parentIds = Array.from(new Set(
        tasks
          .filter(t => Array.isArray(t.parent_id) && PARENT_FALLBACK_FIELDS.some(f => !t[f]))
          .map(t => t.parent_id[0] as number)
      ))
      if (parentIds.length > 0) {
        const parents = await odooCall<any[]>(
          uid, 'project.task', 'read', [parentIds], { fields: PARENT_FALLBACK_FIELDS }
        )
        const parentById = new Map(parents.map(p => [p.id, p]))
        for (const t of tasks) {
          if (!Array.isArray(t.parent_id)) continue
          const parent = parentById.get(t.parent_id[0])
          if (!parent) continue
          for (const f of PARENT_FALLBACK_FIELDS) {
            if (!t[f] && parent[f]) t[f] = parent[f]
          }
        }
      }
    }

    // Orden por número de servicio (ej. "S02155"), no alfabético por nombre
    // completo: una subtarea (ej. "Devolución de vacío") no tiene ese prefijo
    // en su propio nombre, así que se ordena usando el número del servicio
    // padre — debe caer junto a su servicio, no al final de la lista.
    const servicioKeyFor = (t: any): string => {
      const nameSource = Array.isArray(t.parent_id) ? t.parent_id[1] : t.name
      return typeof nameSource === 'string' && nameSource.includes(' - ')
        ? nameSource.split(' - ')[0]
        : (nameSource || '')
    }
    tasks.sort((a, b) => servicioKeyFor(b).localeCompare(servicioKeyFor(a), undefined, { numeric: true }))

    // Compute stats. Las subtareas (ej. "Devolución de vacío", parent_id
    // seteado) son parte del mismo servicio del conductor, no un servicio
    // aparte — no cuentan como "servicio" en el total ni en porEtapa/clientes,
    // pero se reportan aparte (subtotal/subPorEtapa) para no perder el dato.
    const mainTasks = (tasks as any[]).filter(t => !t.parent_id)
    const subTasks = (tasks as any[]).filter(t => t.parent_id)
    const stageOf = (t: any) => Array.isArray(t.stage_id) ? t.stage_id[1] : 'Sin etapa'
    const stats = {
      total: mainTasks.length,
      porEtapa: mainTasks.reduce<Record<string, number>>((acc, t) => {
        const stage = stageOf(t)
        acc[stage] = (acc[stage] || 0) + 1
        return acc
      }, {}),
      clientes: [...new Set<string>(
        mainTasks
          .map(t => Array.isArray(t.partner_id) ? t.partner_id[1] as string : '')
          .filter(Boolean)
      )],
      subtotal: subTasks.length,
      subPorEtapa: subTasks.reduce<Record<string, number>>((acc, t) => {
        const stage = stageOf(t)
        acc[stage] = (acc[stage] || 0) + 1
        return acc
      }, {}),
    }

    const [{ data: completados }, { data: progreso }] = await Promise.all([
      supabase.from('conductor_servicios_completados').select('servicio_id').eq('conductor_id', user.id),
      supabase.from('conductor_servicios_progreso').select('servicio_id, step_actual, updated_at').eq('conductor_id', user.id),
    ])

    // Si alguien de la oficina ya lo pasó a "Servicio Finalizado" en Odoo, para
    // el conductor también queda acabado (misma regla que Servicios en PayBox).
    const completedServiceIds = [...new Set([
      ...(completados?.map((c: { servicio_id: number }) => c.servicio_id) ?? []),
      ...(tasks as any[]).filter(t => finalizadoPorEtapa(t)).map(t => t.id as number),
    ])]
    const servicioProgreso: Record<number, number> = {}
    const ultimoAvance: Record<number, string | null> = {}
    for (const p of (progreso ?? []) as { servicio_id: number; step_actual: number; updated_at: string | null }[]) {
      servicioProgreso[p.servicio_id] = p.step_actual
      ultimoAvance[p.servicio_id] = p.updated_at
    }

    // Piso desde Odoo: la hora de cada hito se escribe en Odoo desde el
    // servidor (y se espera la respuesta), pero el avance en Supabase lo
    // guarda el celular aparte — con mala señal esa escritura se perdía y al
    // volver a abrir la app el servicio aparecía en un hito ya marcado (o en
    // "Iniciar"), y el conductor re-marcaba pisando las horas reales. Ahora el
    // avance nunca queda por debajo del último hito con hora en Odoo. Solo
    // sube, nunca baja: un hito marcado justo a medianoche (valor 0) cae al
    // dato de Supabase como antes.
    const completedSet = new Set(completedServiceIds)
    for (const t of tasks as any[]) {
      if (completedSet.has(t.id)) continue
      const hitos = getHitosForTask(t)
      let ultimoConHora = -1
      hitos.forEach((h, i) => { if (Number(t[h.field]) > 0) ultimoConHora = i })
      // Si hasta el último hito tiene hora pero el cierre no quedó guardado,
      // se deja parado en el último para que lo confirme y cierre normal.
      const piso = Math.min(ultimoConHora + 1, hitos.length - 1)
      if (piso > 0 && (servicioProgreso[t.id] ?? -1) < piso) {
        servicioProgreso[t.id] = piso
      }
    }

    // Servicios que el conductor dejó en curso y que NO están en el mes que
    // está viendo (ej. uno programado el 30 que sigue abierto el 1). Sin esto
    // la app solo veía los del mes y lo dejaba iniciar otro: un conductor
    // nunca debe tener dos servicios en curso a la vez.
    const enMes = new Set((tasks as { id: number }[]).map(t => t.id))
    // Solo los que tuvieron avance en los últimos días: un servicio que
    // alguien inició hace meses y nunca cerró (ej. S02638 de septiembre) es
    // un registro colgado, no un servicio en curso — no debe trabar al
    // conductor. Esos se limpian desde el panel con "Reiniciar servicio".
    const DIAS_EN_CURSO = 7
    const desde = Date.now() - DIAS_EN_CURSO * 86400000
    const idsFuera = Object.keys(servicioProgreso).map(Number)
      .filter(id => !enMes.has(id) && !completedSet.has(id))
      .filter(id => {
        const f = ultimoAvance[id]
        return !!f && Date.parse(f) >= desde
      })
    let enCursoFuera: { id: number; name: string; fecha: string | null; step: number }[] = []
    if (idsFuera.length > 0) {
      try {
        type TareaFuera = {
          id: number; name: string; stage_id: [number, string] | false; create_date?: string
          active?: boolean; project_id?: [number, string] | false
          x_studio_conductor: [number, string] | string | false; x_studio_fecha_de_la_programacin?: string | false
        }
        const fuera = await odooCall<TareaFuera[]>(
          uid, 'project.task', 'read', [idsFuera],
          { fields: ['name', 'stage_id', 'x_studio_conductor', 'create_date', 'active', 'project_id', ...(validExtraFields.includes('x_studio_fecha_de_la_programacin') ? ['x_studio_fecha_de_la_programacin'] : [])] }
        )
        enCursoFuera = fuera
          .filter(t => {
            // Archivado o movido a otro proyecto: para todos ya "no existe"
            if (t.active === false) return false
            if (Array.isArray(t.project_id) && t.project_id[0] !== projectId) return false
            // Cerrado en Odoo (finalizado, facturado, cancelado): la fila de
            // progreso quedó colgada, no cuenta como "en curso".
            const etapa = Array.isArray(t.stage_id) ? String(t.stage_id[1]).toLowerCase() : ''
            if (/finaliz|factur|cancel|anulad/.test(etapa)) return false
            // Reasignado a otro conductor: ya no es suyo.
            const ref = t.x_studio_conductor
            if (Array.isArray(ref)) {
              if (employeeId) return ref[0] === employeeId
              return String(ref[1]).toLowerCase().includes(employeeName.trim().toLowerCase())
            }
            if (typeof ref === 'string') return ref.toLowerCase().includes(employeeName.trim().toLowerCase())
            return false
          })
          .map(t => ({
            id: t.id as number,
            name: String(t.name),
            // Mes en que aparece en la app: fecha de programación, o la de
            // creación para subtareas sin fecha (mismo criterio que el filtro)
            fecha: typeof t.x_studio_fecha_de_la_programacin === 'string'
              ? t.x_studio_fecha_de_la_programacin
              : typeof t.create_date === 'string' ? t.create_date.slice(0, 10) : null,
            step: servicioProgreso[t.id] ?? 0,
          }))
      } catch (e) {
        console.error('No se pudieron leer los servicios en curso de otros meses:', e instanceof Error ? e.message : e)
      }
    }

    return NextResponse.json({ tasks, stats, month: monthParam, completedServiceIds, servicioProgreso, enCursoFuera })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[conductor/servicios]', msg)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
