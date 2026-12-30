-- ============================================================================
-- Programación semanal (Servicios > Programación semanal)
--
-- Reemplaza a la hoja REG_OP: una fila por camión y día (o más, si el camión
-- hace varios servicios), que después se envía a Odoo.
-- Solo AGREGA 3 tablas y 2 funciones: se puede correr con la versión anterior
-- de la app funcionando, y más de una vez. Mientras falte, la pantalla avisa.
--
-- 1. programacion_servicios: las filas.
-- 2. programacion_camiones: qué camiones salen cada día y su conductor habitual
--    (hoja MAESTRO_CAMION_CONDUCTOR).
-- 3. programacion_colores: color de cada cliente (los de la hoja).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.programacion_servicios (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fecha              DATE NOT NULL,
  -- Posición dentro del día. Con decimales para insertar entre dos filas.
  orden              DOUBLE PRECISION NOT NULL DEFAULT 0,
  placa              TEXT,
  placa_carreta      TEXT,
  cliente            TEXT,
  sub_cliente        TEXT,
  tipo_servicio      TEXT,
  tipo_carga         TEXT,
  hora_cita          TEXT,
  referencia         TEXT,
  tamanio            TEXT,
  agencia            TEXT,
  almacen_retiro     TEXT,
  destino            TEXT,
  zona               TEXT,
  contenedor         TEXT,
  detalle_devolucion TEXT,
  conductor          TEXT,
  observacion        TEXT,
  -- Envío a Odoo. El id de la orden se guarda apenas se crea: si algo falla
  -- después, se retoma esa misma orden en vez de crear otra.
  codigo             TEXT,
  odoo_order_id      INTEGER,
  odoo_task_id       INTEGER,
  envio_estado       TEXT NOT NULL DEFAULT 'pendiente'
                     CHECK (envio_estado IN ('pendiente', 'enviando', 'enviado', 'error')),
  envio_error        TEXT,
  envio_inicio       TIMESTAMPTZ,
  enviado_at         TIMESTAMPTZ,
  enviado_por        UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by         UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

-- Para mantener la fila igual que en Odoo. Van aparte por si la tabla ya existía.
ALTER TABLE public.programacion_servicios
  -- La orden fue cancelada o eliminada en Odoo
  ADD COLUMN IF NOT EXISTS odoo_cancelado BOOLEAN NOT NULL DEFAULT false,
  -- Lo último que se leyó de Odoo: comparando con esto se sabe qué cambió allá
  ADD COLUMN IF NOT EXISTS odoo_datos JSONB;

CREATE INDEX IF NOT EXISTS programacion_servicios_tarea_idx
  ON public.programacion_servicios (odoo_task_id) WHERE odoo_task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS programacion_servicios_codigo_idx
  ON public.programacion_servicios (codigo) WHERE codigo IS NOT NULL;

CREATE INDEX IF NOT EXISTS programacion_servicios_fecha_idx
  ON public.programacion_servicios (fecha, orden, id);

CREATE TABLE IF NOT EXISTS public.programacion_camiones (
  placa      TEXT PRIMARY KEY,
  -- Null = sale en la programación, pero sin conductor habitual
  conductor  TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.programacion_colores (
  cliente    TEXT PRIMARY KEY,
  color      TEXT NOT NULL CHECK (color ~ '^#[0-9a-f]{6}$'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

-- ─── Datos iniciales, copiados de la hoja el 29/12/2026 ─────────────────────
-- Solo si la tabla está vacía: volver a correr esto no revive lo borrado.

INSERT INTO public.programacion_camiones (placa, conductor)
SELECT * FROM (VALUES
  ('A3R945', 'Rigoberto Esteban Cosme Arana'),
  ('AEV931', 'Raul Pacheco Salas'),
  ('AFO752', 'Miguel Alfredo Sanchez Calderon'),
  ('AFQ733', 'Saul Fermin Garcia Ore'),
  ('AJU872', 'Cristhian Guizado Avila'),
  ('APT815', NULL),
  ('ATV723', 'Jose Jaime Mera Parinango'),
  ('ATV751', 'Reynaldo Atuncar Ortiz'),
  ('AUZ911', 'Victor Manuel Minaya Salazar'),
  ('AWV734', 'Rafael Narciso Lopez Pacheco'),
  ('AYU941', 'Ray Narciso Revelo Panta'),
  ('B0R889', 'Luis Alberto Guillinta Koori'),
  ('B9B720', 'Fredy Edwin Cordero Pampa'),
  ('BLB753', 'Yacks Franz Garcia Durand'),
  ('BPC850', 'Marco Antonio Alvarado Calixto'),
  ('BXK717', 'Oscar Oswaldo Atuncar Lizana'),
  ('C0H747', 'Cliver Marcelo Garcia Ore'),
  ('CAF717', 'Segundo Roberto Cajusol Sirlopu'),
  ('CCO882', 'Walter Benedicto Carranza Diaz'),
  ('CET935', 'Willy Villegas Ruiz'),
  ('CHN743', 'Efrain Rodolfo Machaca Sancho'),
  ('D1U803', NULL),
  ('D3S786', 'Manuel Aristides Flores Ludeña'),
  ('D5A816', 'Efrain Abelardo Yucra Ortiz'),
  ('D5M875', 'Roger Edgar Cordero Pampa'),
  ('F7J880', 'Aldrin Jhonatan Camarena Gonzales'),
  ('F8E856', 'Maximo Arturo Cosme Arana'),
  ('M3Z807', NULL)
) AS v(placa, conductor)
WHERE NOT EXISTS (SELECT 1 FROM public.programacion_camiones);

INSERT INTO public.programacion_colores (cliente, color)
SELECT * FROM (VALUES
  ('QUIMTIA S.A.', '#9fc5e8'),
  ('DP WORLD LOGISTICS S.R.L.', '#00ff00'),
  ('IBEROPLAST S.A.C', '#c27ba0'),
  ('E & M S.R.L', '#ffff00'),
  ('CROSLAND MOTOS S.A.C', '#00ffff'),
  ('INVERSIONES MARITIMAS UNIVERSALES PERU S.A.', '#f4cccc'),
  ('PACIFICO TRANSPORTATION S.A.C', '#b4a7d6'),
  ('NO LABORABLE', '#ffc8ff'),
  ('CONSORCIO LOGISTICO HGS/MAGONSA', '#fbbc04'),
  ('FOSFORERA PERUANA S.A.', '#d9d9d9')
) AS v(cliente, color)
WHERE NOT EXISTS (SELECT 1 FROM public.programacion_colores);

-- ─── Funciones ──────────────────────────────────────────────────────────────

-- Crea las filas de cada día que todavía no tiene ninguna: una por camión, con
-- su conductor habitual. El candado evita duplicar si dos personas la piden a
-- la vez. Devuelve cuántas filas creó.
CREATE OR REPLACE FUNCTION public.programacion_crear_dias(p_desde DATE, p_hasta DATE, p_usuario UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  creadas INTEGER;
BEGIN
  IF p_hasta < p_desde OR p_hasta - p_desde > 31 THEN
    RAISE EXCEPTION 'Rango de fechas inválido';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('programacion_servicios'));

  INSERT INTO programacion_servicios (fecha, orden, placa, conductor, updated_by)
  SELECT d::date, row_number() OVER (PARTITION BY d ORDER BY c.placa), c.placa, c.conductor, p_usuario
  FROM generate_series(p_desde::timestamp, p_hasta::timestamp, interval '1 day') AS d
  CROSS JOIN programacion_camiones c
  WHERE NOT EXISTS (SELECT 1 FROM programacion_servicios s WHERE s.fecha = d::date);

  GET DIAGNOSTICS creadas = ROW_COUNT;
  RETURN creadas;
END;
$$;

-- Trae filas de la hoja. Un día solo se importa si en PayBox está vacío o sin
-- llenar (solo placa y conductor): nunca pisa lo que alguien ya escribió.
-- Devuelve los días importados.
CREATE OR REPLACE FUNCTION public.programacion_importar(p_filas JSONB, p_usuario UUID)
RETURNS SETOF DATE
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  dias DATE[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('programacion_servicios'));

  SELECT array_agg(DISTINCT f.fecha) INTO dias
  FROM jsonb_to_recordset(p_filas) AS f(fecha DATE)
  WHERE f.fecha IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM programacion_servicios s
    WHERE s.fecha = f.fecha AND (
      s.envio_estado <> 'pendiente' OR s.codigo IS NOT NULL OR COALESCE(
        s.placa_carreta, s.cliente, s.sub_cliente, s.tipo_servicio, s.tipo_carga, s.hora_cita, s.referencia,
        s.tamanio, s.agencia, s.almacen_retiro, s.destino, s.zona, s.contenedor, s.detalle_devolucion, s.observacion
      ) IS NOT NULL)
  );
  IF dias IS NULL THEN RETURN; END IF;

  DELETE FROM programacion_servicios WHERE fecha = ANY(dias);

  INSERT INTO programacion_servicios (
    fecha, orden, placa, placa_carreta, cliente, sub_cliente, tipo_servicio, tipo_carga, hora_cita, referencia,
    tamanio, agencia, almacen_retiro, destino, zona, contenedor, detalle_devolucion, conductor, observacion,
    codigo, envio_estado, updated_by)
  SELECT
    f.fecha, f.orden, f.placa, f.placa_carreta, f.cliente, f.sub_cliente, f.tipo_servicio, f.tipo_carga, f.hora_cita, f.referencia,
    f.tamanio, f.agencia, f.almacen_retiro, f.destino, f.zona, f.contenedor, f.detalle_devolucion, f.conductor, f.observacion,
    f.codigo, CASE WHEN f.codigo IS NULL THEN 'pendiente' ELSE 'enviado' END, p_usuario
  FROM jsonb_to_recordset(p_filas) AS f(
    fecha DATE, orden DOUBLE PRECISION, placa TEXT, placa_carreta TEXT, cliente TEXT, sub_cliente TEXT, tipo_servicio TEXT,
    tipo_carga TEXT, hora_cita TEXT, referencia TEXT, tamanio TEXT, agencia TEXT, almacen_retiro TEXT, destino TEXT,
    zona TEXT, contenedor TEXT, detalle_devolucion TEXT, conductor TEXT, observacion TEXT, codigo TEXT)
  WHERE f.fecha = ANY(dias);

  RETURN QUERY SELECT unnest(dias);
END;
$$;

-- Escribir va solo por /api/servicios/programacion (valida el permiso de Servicios).
REVOKE ALL ON FUNCTION public.programacion_crear_dias(DATE, DATE, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.programacion_importar(JSONB, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.programacion_crear_dias(DATE, DATE, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.programacion_importar(JSONB, UUID) TO service_role;

ALTER TABLE public.programacion_servicios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.programacion_camiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.programacion_colores ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Personal lee programacion" ON public.programacion_servicios;
CREATE POLICY "Personal lee programacion" ON public.programacion_servicios
  FOR SELECT TO authenticated
  USING ((SELECT public.current_user_role()) <> 'conductor');

DROP POLICY IF EXISTS "Personal lee camiones de programacion" ON public.programacion_camiones;
CREATE POLICY "Personal lee camiones de programacion" ON public.programacion_camiones
  FOR SELECT TO authenticated
  USING ((SELECT public.current_user_role()) <> 'conductor');

DROP POLICY IF EXISTS "Personal lee colores de programacion" ON public.programacion_colores;
CREATE POLICY "Personal lee colores de programacion" ON public.programacion_colores
  FOR SELECT TO authenticated
  USING ((SELECT public.current_user_role()) <> 'conductor');

-- Para que la app vea las tablas nuevas al instante
NOTIFY pgrst, 'reload schema';
