// ============================================================================
// Cola offline de marcas de servicio (portal del conductor).
//
// Cuando el conductor marca un hito, la hora, la ubicación y las fotos se
// guardan primero EN EL CELULAR (IndexedDB) y recién después se suben. Si no
// hay señal, quedan en la cola y se vuelven a intentar solas al recuperar
// internet (evento "online", al volver a la app o cada pocos segundos), aunque
// el conductor haya cerrado la app entre medio.
//
// La hora que se sube es la del momento en que marcó, no la de la subida:
// el valor para Odoo se calcula al encolar, y los registros de ubicación y
// fotos llevan created_at = momento de la marca.
//
// Cada operación se procesa en orden (FIFO). Las subidas son idempotentes:
// los registros llevan un id generado al encolar (un reintento que choca con
// "ya existe" cuenta como hecho) y lo ya subido de una operación se anota en
// ella, para no repetirlo si se corta a la mitad.
//
// Si el servidor contesta con error:
//  - Rechazo definitivo (ej. el servicio pasó a otro conductor): la hora no se
//    pierde, queda en conductor_marcas como "rechazada" y se le avisa al
//    conductor.
//  - Error que podría pasar solo: espera ese servicio, los demás siguen
//    subiendo. Si no pasa en HORAS_ESPERA_SERVIDOR, se trata como rechazo.
// ============================================================================

import { createClient } from '@/lib/supabase/client'
import { faltaSql } from './marcas'

export type GeoUbicacion = { lat: number; lng: number; accuracy: number }

interface OpBase {
  /** Clave de IndexedDB (orden de llegada). La asigna la cola. */
  seq?: number
  id: string
  taskId: number
  conductorId: string
  creadoEn: string
  /** Orden de llegada, estable aunque dos marcas caigan en el mismo milisegundo */
  orden: number
  /** Intentos fallidos por falta de conexión / error temporal */
  intentos: number
  ultimoError?: string
  /** Desde cuándo (ISO) y cuántas veces el servidor contestó con error. La
   * falta de conexión no cuenta. */
  falloServidorDesde?: string
  fallosServidor?: number
}

export interface OpHito extends OpBase {
  kind: 'hito'
  stepIndex: number
  hitoKey: string
  hitoLabel: string
  field: string
  tipoServicio: string
  /** Hora del hito en formato Odoo (float), calculada al marcar */
  valor: number
  /** ISO del momento en que el conductor marcó */
  marcadoEn: string
  ubicacion: GeoUbicacion | null
  /** Mientras el GPS responde, la marca ya está guardada pero no se sube
   * hasta esta hora (ISO) o hasta que llegue la ubicación. Si la app se
   * cierra antes, se sube igual sin ubicación. */
  ubicacionPendienteHasta?: string
  ubicacionId: string
  fotos: File[]
  fotoIds: string[]
  /** «Saltar»: solo se registra el motivo, no lleva hora, ubicación ni fotos */
  salto?: boolean
  // Los que siguen no existen en marcas encoladas con la versión anterior
  codigo?: string
  motivo?: string | null
  lugarEsperado?: string | null
  segundosDesdeAnterior?: number | null
  hecho: {
    odoo?: boolean
    /** Por qué el servidor no aceptó la hora */
    rechazo?: string
    registro?: boolean
    ubicacion?: boolean
    fotosUrls?: (string | null)[]
    fotosRegistradas?: boolean
  }
}

export interface OpCampos extends OpBase {
  kind: 'campos'
  fields: Record<string, unknown>
}

export interface OpProgreso extends OpBase {
  kind: 'progreso'
  step: number
}

export interface OpCompletado extends OpBase {
  kind: 'completado'
  codigo: string
  hecho: { completado?: boolean }
}

export interface OpFinalizar extends OpBase {
  kind: 'finalizar'
}

export type OpCola = OpHito | OpCampos | OpProgreso | OpCompletado | OpFinalizar

type DistributiveOmit<T, K extends keyof OpBase> = T extends unknown ? Omit<T, K> : never
export type NuevaOp = DistributiveOmit<OpCola, 'seq' | 'id' | 'creadoEn' | 'orden' | 'intentos'>

// ─── Almacenamiento (IndexedDB, con respaldo en memoria) ─────────────────────

const DB_NAME = 'paybox-offline'
const STORE = 'marcas-servicio'

let dbPromise: Promise<IDBDatabase | null> | null = null
const memoria = new Map<number, OpCola>()
let memoriaSeq = 1

const porOrden = (a: OpCola, b: OpCola) => (a.orden ?? 0) - (b.orden ?? 0)

function abrirDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise(resolve => {
    try {
      if (typeof indexedDB === 'undefined') { resolve(null); return }
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'seq', autoIncrement: true })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

function tx<T>(db: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode)
    const req = fn(t.objectStore(STORE))
    let result: T
    req.onsuccess = () => { result = req.result }
    t.oncomplete = () => resolve(result)
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error)
  })
}

export async function listarCola(): Promise<OpCola[]> {
  const db = await abrirDb()
  if (!db) return [...memoria.values()].sort(porOrden)
  let all: OpCola[] = []
  try {
    all = await tx<OpCola[]>(db, 'readonly', s => s.getAll() as IDBRequest<OpCola[]>)
  } catch {}
  // Lo que no se pudo guardar en IndexedDB (ej. Safari viejo con fotos) va
  // en memoria con seq negativo para no chocar con los de la base.
  return [...all, ...memoria.values()].sort(porOrden)
}

async function guardar(op: OpCola): Promise<OpCola> {
  const enMemoria = op.seq !== undefined && op.seq < 0
  const db = enMemoria ? null : await abrirDb()
  if (db) {
    try {
      const registro = { ...op }
      if (registro.seq === undefined) delete registro.seq // la asigna autoIncrement
      const seq = await tx<IDBValidKey>(db, 'readwrite', s => s.put(registro))
      return { ...op, seq: Number(seq) }
    } catch {
      // cae a memoria
    }
  }
  const seq = enMemoria ? op.seq! : -(memoriaSeq++)
  const conSeq = { ...op, seq }
  memoria.set(seq, conSeq)
  return conSeq
}

async function borrar(op: OpCola) {
  if (op.seq === undefined) return
  if (memoria.delete(op.seq)) return
  const db = await abrirDb()
  if (!db) return
  try { await tx(db, 'readwrite', s => s.delete(op.seq!)) } catch {}
}

// ─── Suscripción para la UI ──────────────────────────────────────────────────

type Listener = (ops: OpCola[]) => void
const listeners = new Set<Listener>()

async function notificar() {
  const ops = await listarCola()
  listeners.forEach(l => l(ops))
}

/** Llama a `cb` con la cola actual y cada vez que cambia. Devuelve el unsubscribe. */
export function suscribirCola(cb: Listener): () => void {
  listeners.add(cb)
  listarCola().then(cb)
  return () => { listeners.delete(cb) }
}

function nuevoId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  // Respaldo para navegadores viejos (formato UUID v4)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

let ultimoOrden = 0

export async function encolar(op: NuevaOp): Promise<OpCola> {
  ultimoOrden = Math.max(Date.now(), ultimoOrden + 1)
  const completa = {
    ...op,
    id: nuevoId(),
    creadoEn: new Date().toISOString(),
    orden: ultimoOrden,
    intentos: 0,
  } as OpCola
  if (completa.kind === 'hito') {
    completa.ubicacionId = completa.ubicacionId || nuevoId()
    completa.fotoIds = completa.fotos.map((_, i) => completa.fotoIds?.[i] || nuevoId())
  }
  const guardada = await guardar(completa)
  notificar()
  return guardada
}

/** Completa la ubicación de una marca ya guardada. Si ya venció la espera,
 * no se toca (la marca pudo empezar a subirse sin ubicación). */
export async function ponerUbicacion(op: OpCola, ubicacion: GeoUbicacion | null) {
  if (op.kind !== 'hito') return
  const actual = (await listarCola()).find(o => o.id === op.id)
  if (!actual || actual.kind !== 'hito' || !actual.ubicacionPendienteHasta) return
  if (Date.now() >= Date.parse(actual.ubicacionPendienteHasta)) return
  actual.ubicacion = ubicacion
  delete actual.ubicacionPendienteHasta
  await guardar(actual)
  notificar()
}

// ─── Envío ───────────────────────────────────────────────────────────────────

/** Error que no se arregla reintentando (ej. el servicio ya no es del conductor). */
class ErrorPermanente extends Error {}

/** No se llegó al servidor, o la sesión venció: lo demás fallaría igual. */
class ErrorConexion extends Error {}

const HORAS_ESPERA_SERVIDOR = 6
const FALLOS_MINIMOS = 10

/** ¿Ya se esperó lo suficiente a que el servidor deje de fallar? */
function seAgotoLaEspera(op: OpCola): boolean {
  return !!op.falloServidorDesde && (op.fallosServidor ?? 0) >= FALLOS_MINIMOS
    && Date.now() - Date.parse(op.falloServidorDesde) >= HORAS_ESPERA_SERVIDOR * 3600_000
}

/** Error según el estado HTTP con que contestó el servidor. */
function errorHttp(status: number, msg: string): Error {
  if (!status || status === 401 || status === 408 || status === 429) return new ErrorConexion(msg)
  return status >= 500 ? new Error(msg) : new ErrorPermanente(msg)
}

async function postServicios(body: unknown) {
  let res: Response
  try {
    res = await fetch('/api/servicios', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch (e) {
    throw new ErrorConexion(`Sin conexión: ${e instanceof Error ? e.message : e}`)
  }
  const data = await res.json().catch(() => ({}))
  if (res.ok) return data
  throw errorHttp(res.status, `${res.status} ${data?.error ?? ''}`.trim())
}

type PgError = { code?: string; message?: string } | null

/** Interpreta el error de un insert/upsert de Supabase. */
function revisarPg(error: PgError, contexto: string) {
  if (!error) return
  if (error.code === '23505') return // ya existía: un reintento de algo que sí llegó
  const msg = `${contexto}: ${error.code ?? ''} ${error.message ?? ''}`.trim()
  // Sin código no contestó la base (red caída); PGRST30x es la sesión vencida.
  if (!error.code || error.code.startsWith('PGRST30')) throw new ErrorConexion(msg)
  // 42xxx (permisos/RLS, columna inexistente) y 23xxx (restricciones) no se
  // arreglan reintentando. El resto sí podría.
  if (error.code.startsWith('42') || error.code.startsWith('23') || error.code.startsWith('22')) {
    throw new ErrorPermanente(msg)
  }
  throw new Error(msg)
}

/** Ejecuta un paso. Si no tiene arreglo (o ya se esperó demasiado) devuelve por
 * qué se descartó, para no trabar el resto: mejor perder una foto que la marca
 * entera. Si conviene reintentar, lanza el error. */
async function paso(op: OpCola, fn: () => Promise<void>, descripcion: string): Promise<string | null> {
  try {
    await fn()
    return null
  } catch (e) {
    const agotado = !(e instanceof ErrorConexion) && seAgotoLaEspera(op)
    if (e instanceof ErrorPermanente || agotado) {
      const motivo = (e as Error).message
      console.error(`[cola marcas] ${descripcion} descartado:`, motivo)
      return motivo
    }
    throw e
  }
}

type Registro = {
  accion: 'marca' | 'salto' | 'modalidad' | 'cierre'
  capturadoEn: string
  error?: string
  hito?: OpHito
}

/** Deja constancia de la marca en conductor_marcas. La hora de recepción la
 * pone la base. Devuelve false si todavía no existe la tabla. */
async function registrar(op: OpCola, r: Registro): Promise<boolean> {
  const h = r.hito
  const { error } = await createClient().from('conductor_marcas').insert({
    id: op.id,
    conductor_id: op.conductorId,
    servicio_id: op.taskId,
    servicio_nombre: h?.codigo ?? null,
    accion: r.accion,
    estado: r.error ? 'rechazada' : 'ok',
    error: r.error ?? null,
    step_index: h?.stepIndex ?? null,
    hito_key: h?.hitoKey ?? null,
    hito_label: h?.hitoLabel ?? null,
    campo: h?.field ?? null,
    tipo_servicio: h?.tipoServicio ?? null,
    valor: h && !h.salto ? h.valor : null,
    capturado_at: r.capturadoEn,
    lat: h?.ubicacion?.lat ?? null,
    lng: h?.ubicacion?.lng ?? null,
    accuracy: h?.ubicacion?.accuracy ?? null,
    sin_gps: !!h && !h.salto && !h.ubicacion,
    lugar_esperado: h?.lugarEsperado ?? null,
    segundos_desde_anterior: h?.segundosDesdeAnterior ?? null,
    motivo: h?.motivo ?? null,
  })
  if (faltaSql(error)) return false
  return (await paso(op, async () => revisarPg(error, 'registro de la marca'), 'registro de la marca')) === null
}

// ─── Avisos al conductor ─────────────────────────────────────────────────────

/** Algo que marcó y el servidor no aceptó. */
export interface AvisoRechazo {
  id: string
  taskId: number
  conductorId: string
  codigo: string
  /** Qué era: el nombre del hito, "Modalidad de devolución"… */
  que: string
  valor: number | null
  /** ¿Quedó anotado para que la oficina lo vea? */
  registrada: boolean
}

const CLAVE_RECHAZOS = 'paybox_marcas_rechazadas'
const rechazosListeners = new Set<(r: AvisoRechazo[]) => void>()

export function listarRechazos(): AvisoRechazo[] {
  try {
    return JSON.parse(localStorage.getItem(CLAVE_RECHAZOS) ?? '[]') ?? []
  } catch {
    return []
  }
}

function guardarRechazos(lista: AvisoRechazo[]) {
  try { localStorage.setItem(CLAVE_RECHAZOS, JSON.stringify(lista.slice(-20))) } catch {}
  rechazosListeners.forEach(l => l(lista))
}

export function suscribirRechazos(cb: (r: AvisoRechazo[]) => void): () => void {
  rechazosListeners.add(cb)
  cb(listarRechazos())
  return () => { rechazosListeners.delete(cb) }
}

/** El conductor ya vio el aviso. */
export function descartarRechazos(ids: string[]) {
  guardarRechazos(listarRechazos().filter(r => !ids.includes(r.id)))
}

/** Registra en el servidor un rechazo y se lo avisa al conductor. */
async function rechazar(op: OpCola, r: Registro & { error: string }, que: string) {
  const registrada = await registrar(op, r)
  const h = r.hito
  guardarRechazos([
    ...listarRechazos().filter(x => x.id !== op.id),
    {
      id: op.id, taskId: op.taskId, conductorId: op.conductorId,
      codigo: h?.codigo ?? `servicio #${op.taskId}`, que, valor: h?.valor ?? null, registrada,
    },
  ])
}

async function ejecutar(op: OpCola, actualizar: (op: OpCola) => Promise<void>) {
  const supabase = createClient()

  switch (op.kind) {
    case 'hito': {
      if (op.salto) {
        await registrar(op, { accion: 'salto', capturadoEn: op.marcadoEn, hito: op })
        return
      }
      if (!op.hecho.odoo) {
        const rechazo = await paso(op, () => postServicios({ id: op.taskId, fields: { [op.field]: op.valor } }), 'hora en Odoo')
        op.hecho.odoo = true
        if (rechazo) op.hecho.rechazo = rechazo
        await actualizar(op)
      }
      if (!op.hecho.registro) {
        const registro = { accion: 'marca' as const, capturadoEn: op.marcadoEn, hito: op }
        if (op.hecho.rechazo) await rechazar(op, { ...registro, error: op.hecho.rechazo }, op.hitoLabel)
        else await registrar(op, registro)
        op.hecho.registro = true
        await actualizar(op)
      }
      if (!op.hecho.ubicacion) {
        if (op.ubicacion) {
          await paso(op, async () => {
            const { error } = await supabase.from('service_locations').insert({
              id: op.ubicacionId,
              task_id: op.taskId,
              step_index: op.stepIndex,
              step_label: op.hitoLabel,
              lat: op.ubicacion!.lat,
              lng: op.ubicacion!.lng,
              accuracy: op.ubicacion!.accuracy,
              created_at: op.marcadoEn,
            })
            revisarPg(error, 'ubicación')
          }, 'ubicación')
        }
        op.hecho.ubicacion = true
        await actualizar(op)
      }
      if (!op.hecho.fotosRegistradas && op.fotos.length > 0) {
        const urls = op.hecho.fotosUrls ?? op.fotos.map(() => null)
        for (let i = 0; i < op.fotos.length; i++) {
          if (urls[i] !== null && urls[i] !== undefined) continue // subida, o descartada ('')
          const file = op.fotos[i]
          const ext = (file.name?.split('.').pop() || 'jpg').toLowerCase()
          const path = `hitos-servicio/${op.taskId}/${op.hitoKey}-${op.id}-${i}.${ext}`
          await paso(op, async () => {
            const { error } = await supabase.storage.from('comprobantes').upload(path, file, {
              contentType: file.type || 'image/jpeg',
              upsert: false,
            })
            if (error) {
              const e = error as { status?: number; statusCode?: string | number; message?: string }
              const status = Number(e.status ?? e.statusCode ?? 0)
              const yaExiste = status === 409 || /already exists|duplicate/i.test(e.message ?? '')
              if (!yaExiste) {
                const msg = `foto: ${status} ${e.message}`
                // Storage contesta 400 cuando venció la sesión
                throw /jwt/i.test(e.message ?? '') ? new ErrorConexion(msg) : errorHttp(status, msg)
              }
            }
            urls[i] = supabase.storage.from('comprobantes').getPublicUrl(path).data.publicUrl
          }, 'foto')
          if (!urls[i]) urls[i] = '' // descartada (permanente): no reintentar
          op.hecho.fotosUrls = urls
          await actualizar(op)
        }
        const filas = urls
          .map((url, i) => ({ url, i }))
          .filter(x => x.url)
          .map(({ url, i }) => ({
            id: op.fotoIds[i],
            conductor_id: op.conductorId,
            servicio_id: op.taskId,
            tipo_servicio: op.tipoServicio,
            hito_key: op.hitoKey,
            hito_label: op.hitoLabel,
            foto_url: url,
            lat: op.ubicacion?.lat ?? null,
            lng: op.ubicacion?.lng ?? null,
            created_at: op.marcadoEn,
          }))
        if (filas.length > 0) {
          await paso(op, async () => {
            // upsert ignorando duplicados: si una parte ya entró en un intento
            // anterior, el resto igual se inserta
            const { error } = await supabase.from('conductor_servicio_hito_fotos')
              .upsert(filas, { onConflict: 'id', ignoreDuplicates: true })
            revisarPg(error, 'registro de fotos')
          }, 'registro de fotos')
        }
        op.hecho.fotosRegistradas = true
      }
      return
    }

    case 'campos': {
      const error = await paso(op, () => postServicios({ id: op.taskId, fields: op.fields }), 'campos en Odoo')
      if (error) await rechazar(op, { accion: 'modalidad', capturadoEn: op.creadoEn, error }, 'Quién hace la devolución')
      return
    }

    case 'progreso':
      await paso(op, async () => {
        const { error } = await supabase.from('conductor_servicios_progreso').upsert({
          conductor_id: op.conductorId, servicio_id: op.taskId, step_actual: op.step, updated_at: op.creadoEn,
        })
        revisarPg(error, 'progreso')
      }, 'progreso')
      return

    case 'completado':
      // Primero "completado" y recién después se borra el progreso: si se
      // corta a la mitad, el servicio no puede quedar como "sin iniciar".
      if (!op.hecho.completado) {
        await paso(op, async () => {
          const { error } = await supabase.from('conductor_servicios_completados').upsert({
            conductor_id: op.conductorId, servicio_id: op.taskId, servicio_nombre: op.codigo,
          })
          revisarPg(error, 'completado')
        }, 'completado')
        op.hecho.completado = true
        await actualizar(op)
      }
      await paso(op, async () => {
        const { error } = await supabase.from('conductor_servicios_progreso')
          .delete().eq('conductor_id', op.conductorId).eq('servicio_id', op.taskId)
        revisarPg(error, 'borrar progreso')
      }, 'borrar progreso')
      return

    case 'finalizar': {
      const error = await paso(op, () => postServicios({ id: op.taskId, action: 'finalize' }), 'finalizar en Odoo')
      if (error) await rechazar(op, { accion: 'cierre', capturadoEn: op.creadoEn, error }, 'Cierre del servicio')
      return
    }
  }
}

export interface ResultadoSync {
  /** Operaciones que se subieron (o descartaron) en esta pasada */
  procesadas: number
  /** Operaciones que siguen esperando */
  pendientes: number
}

let enCurso: Promise<ResultadoSync> | null = null
let siguiente: Promise<ResultadoSync> | null = null

async function procesar(): Promise<ResultadoSync> {
  const ops = await listarCola()
  if (ops.length === 0) return { procesadas: 0, pendientes: 0 }

  const { data } = await createClient().auth.getSession()
  const uid = data.session?.user.id
  // Sin sesión no se puede subir nada: se espera a que vuelva a entrar.
  if (!uid) return { procesadas: 0, pendientes: ops.length }

  let procesadas = 0
  let pendientes = 0
  let cortado = false
  // Servicios con algo trabado: lo de atrás de ese mismo servicio espera (el
  // progreso del paso 5 no debe llegar antes que el del 4), los demás no.
  const enEspera = new Set<number>()
  for (const op of ops) {
    // Marcas de otro conductor que usó este celular: quedan para cuando él entre.
    if (op.conductorId !== uid || cortado || enEspera.has(op.taskId)) { pendientes++; continue }
    // Esperando el GPS: no se sube aún
    if (op.kind === 'hito' && op.ubicacionPendienteHasta && Date.now() < Date.parse(op.ubicacionPendienteHasta)) {
      pendientes++
      enEspera.add(op.taskId)
      continue
    }
    try {
      await ejecutar(op, async o => { await guardar(o) })
      await borrar(op)
      procesadas++
    } catch (e) {
      op.intentos = (op.intentos ?? 0) + 1
      op.ultimoError = e instanceof Error ? e.message : String(e)
      if (e instanceof ErrorConexion) {
        cortado = true
      } else {
        op.falloServidorDesde ??= new Date().toISOString()
        op.fallosServidor = (op.fallosServidor ?? 0) + 1
        enEspera.add(op.taskId)
      }
      await guardar(op)
      pendientes++
    }
    notificar()
  }
  return { procesadas, pendientes }
}

/** Sube lo pendiente. Si ya hay una subida en curso, se programa una pasada
 * más al terminar (lo recién encolado no estaba en la lista de la actual). */
export function sincronizarCola(): Promise<ResultadoSync> {
  if (enCurso) {
    siguiente ??= enCurso.then(() => { siguiente = null; return sincronizarCola() })
    return siguiente
  }
  enCurso = (async () => {
    try {
      // Entre pestañas: una sola sube a la vez (si el navegador lo soporta)
      const locks = typeof navigator !== 'undefined'
        ? (navigator as Navigator & { locks?: LockManager }).locks
        : undefined
      if (locks?.request) {
        return await locks.request('paybox-cola-marcas', { ifAvailable: true }, async lock => {
          if (!lock) return { procesadas: 0, pendientes: (await listarCola()).length }
          return procesar()
        })
      }
      return await procesar()
    } catch {
      return { procesadas: 0, pendientes: (await listarCola()).length }
    } finally {
      enCurso = null
      notificar()
    }
  })()
  return enCurso
}

// ─── Ayudas para la UI ───────────────────────────────────────────────────────

/** ¿Esta operación está esperando señal (no solo "subiéndose ahora")? */
export function esperandoSenal(op: OpCola, online: boolean): boolean {
  return !online || op.intentos > 0
}

/** ¿Hay señal, pero el servidor contestó con error? (se sigue reintentando) */
export function fallaServidor(op: OpCola, online: boolean): boolean {
  return online && !!op.falloServidorDesde
}
