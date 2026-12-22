-- ============================================================================
-- Control de las marcas de los conductores (portal /conductor)
--
-- Solo AGREGA cosas (2 tablas y 2 columnas): se puede correr con la versión
-- anterior de la app funcionando, y se puede correr más de una vez.
-- Conviene correrlo ANTES de publicar la nueva versión: mientras falte, la app
-- sigue guardando las horas en Odoo, pero no guarda el detalle de cada marca.
--
-- 1. conductor_marcas: un registro por cada marca, con la hora del celular, la
--    hora en que llegó al servidor, si hubo GPS, el motivo y si fue rechazada.
-- 2. lugares_servicio: dónde queda cada almacén (lo llena la oficina).
-- 3. conductor_servicios_completados: quién cerró (conductor u oficina).
-- ============================================================================

-- ─── 1. Registro de marcas ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.conductor_marcas (
  -- Lo genera el celular al marcar: un reintento no duplica la fila
  id                     UUID PRIMARY KEY,
  conductor_id           UUID NOT NULL,
  servicio_id            INTEGER NOT NULL,
  servicio_nombre        TEXT,
  -- marca: marcó el hito · salto: usó «Saltar»
  -- modalidad / cierre: solo se registran si el servidor las rechazó
  accion                 TEXT NOT NULL DEFAULT 'marca'
                         CHECK (accion IN ('marca', 'salto', 'modalidad', 'cierre')),
  estado                 TEXT NOT NULL DEFAULT 'ok' CHECK (estado IN ('ok', 'rechazada')),
  error                  TEXT,
  step_index             INTEGER,
  hito_key               TEXT,
  hito_label             TEXT,
  campo                  TEXT,
  tipo_servicio          TEXT,
  -- Hora que se mandó a Odoo (decimal: 14.5 = 14:30)
  valor                  DOUBLE PRECISION,
  -- Hora del celular al momento de marcar
  capturado_at           TIMESTAMPTZ NOT NULL,
  -- Hora en que llegó al servidor: la pone la base, no el celular
  recibido_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  lat                    DOUBLE PRECISION,
  lng                    DOUBLE PRECISION,
  accuracy               DOUBLE PRECISION,
  sin_gps                BOOLEAN NOT NULL DEFAULT false,
  -- Almacén donde debía estar según el servicio, al momento de marcar
  lugar_esperado         TEXT,
  segundos_desde_anterior INTEGER,
  motivo                 TEXT CHECK (char_length(motivo) <= 300),
  -- Se llena al reiniciar el servicio: la marca ya no vale, pero queda el rastro
  anulada_at             TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS conductor_marcas_servicio_idx ON public.conductor_marcas (servicio_id);
CREATE INDEX IF NOT EXISTS conductor_marcas_capturado_idx ON public.conductor_marcas (capturado_at DESC);

COMMENT ON TABLE public.conductor_marcas IS
  'Registro de cada marca o salto del conductor: hora del celular, hora de recepción, GPS, motivo y rechazos.';

-- La hora de recepción no se acepta del celular, siempre es la de la base.
CREATE OR REPLACE FUNCTION public.conductor_marcas_recibido()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.recibido_at := now();
  NEW.anulada_at := NULL;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS conductor_marcas_recibido ON public.conductor_marcas;
CREATE TRIGGER conductor_marcas_recibido
  BEFORE INSERT ON public.conductor_marcas
  FOR EACH ROW EXECUTE FUNCTION public.conductor_marcas_recibido();

ALTER TABLE public.conductor_marcas ENABLE ROW LEVEL SECURITY;

-- El conductor registra y ve lo suyo; no puede editar ni borrar.
DROP POLICY IF EXISTS "Conductor inserta sus marcas" ON public.conductor_marcas;
CREATE POLICY "Conductor inserta sus marcas" ON public.conductor_marcas
  FOR INSERT TO authenticated
  WITH CHECK (conductor_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Conductor lee sus marcas" ON public.conductor_marcas;
CREATE POLICY "Conductor lee sus marcas" ON public.conductor_marcas
  FOR SELECT TO authenticated
  USING (conductor_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Personal lee marcas" ON public.conductor_marcas;
CREATE POLICY "Personal lee marcas" ON public.conductor_marcas
  FOR SELECT TO authenticated
  USING ((SELECT public.current_user_role()) <> 'conductor');

-- ─── 2. Ubicación de los almacenes ───────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.lugares_servicio (
  -- Nombre del almacén tal como viene de Odoo
  nombre       TEXT PRIMARY KEY,
  lat          DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng          DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  radio_metros INTEGER NOT NULL DEFAULT 1000 CHECK (radio_metros > 0),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by   UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

COMMENT ON TABLE public.lugares_servicio IS
  'Ubicación de cada almacén de Odoo, para avisar cuando una marca se hizo lejos. Se guarda desde el detalle del servicio.';

ALTER TABLE public.lugares_servicio ENABLE ROW LEVEL SECURITY;

-- Escribir va solo por /api/servicios/lugares (valida el permiso de Servicios).
DROP POLICY IF EXISTS "Personal lee lugares" ON public.lugares_servicio;
CREATE POLICY "Personal lee lugares" ON public.lugares_servicio
  FOR SELECT TO authenticated
  USING ((SELECT public.current_user_role()) <> 'conductor');

-- ─── 3. Quién cerró el servicio ──────────────────────────────────────────────

ALTER TABLE public.conductor_servicios_completados
  ADD COLUMN IF NOT EXISTS cerrado_por TEXT CHECK (cerrado_por IN ('conductor', 'oficina')),
  ADD COLUMN IF NOT EXISTS cerrado_por_usuario UUID;

COMMENT ON COLUMN public.conductor_servicios_completados.cerrado_por IS
  'conductor = lo terminó en su celular; oficina = botón «Finalizar servicio». NULL = cerrado antes de este control.';

-- Con sesión de usuario es el conductor desde su celular; sin sesión es el
-- servidor (botón de la oficina). Así no depende de lo que mande el celular.
CREATE OR REPLACE FUNCTION public.completados_cerrado_por()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.cerrado_por := 'conductor';
    NEW.cerrado_por_usuario := auth.uid();
  ELSIF NEW.cerrado_por IS NULL THEN
    NEW.cerrado_por := 'oficina';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS completados_cerrado_por ON public.conductor_servicios_completados;
CREATE TRIGGER completados_cerrado_por
  BEFORE INSERT ON public.conductor_servicios_completados
  FOR EACH ROW EXECUTE FUNCTION public.completados_cerrado_por();

-- Para que la app vea las tablas nuevas al instante
NOTIFY pgrst, 'reload schema';
