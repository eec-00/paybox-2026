-- ============================================================================
-- Control de guías físicas (Servicios > Trailers)
--
-- Las guías que vuelven a la oficina con el sello del cliente. Solo AGREGA
-- 2 tablas: se puede correr con la versión anterior de la app funcionando, y
-- más de una vez. Mientras falte, la app oculta la columna y el filtro.
--
-- 1. servicio_guias: estado actual, una fila por servicio. Un servicio sin
--    fila está «Pendiente».
-- 2. servicio_guias_historial: copia de cada cambio, con quién y cuándo.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.servicio_guias (
  -- Id de la tarea en Odoo
  servicio_id   INTEGER PRIMARY KEY,
  estado        TEXT NOT NULL DEFAULT 'pendiente'
                CHECK (estado IN ('pendiente', 'en_oficina', 'separada', 'sin_guia')),
  guia_manual   BOOLEAN NOT NULL DEFAULT false,
  -- Listas: un servicio puede llevar más de una guía
  remitente     TEXT[] NOT NULL DEFAULT '{}',
  transportista TEXT[] NOT NULL DEFAULT '{}',
  nota          TEXT CHECK (char_length(nota) <= 300),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

COMMENT ON TABLE public.servicio_guias IS
  'Guías físicas de cada servicio: si ya volvieron a oficina y si se separaron para facturar.';

CREATE TABLE IF NOT EXISTS public.servicio_guias_historial (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  servicio_id   INTEGER NOT NULL,
  estado        TEXT NOT NULL,
  guia_manual   BOOLEAN NOT NULL,
  remitente     TEXT[] NOT NULL,
  transportista TEXT[] NOT NULL,
  nota          TEXT,
  cambiado_at   TIMESTAMPTZ NOT NULL,
  cambiado_por  UUID
);

CREATE INDEX IF NOT EXISTS servicio_guias_historial_servicio_idx
  ON public.servicio_guias_historial (servicio_id, cambiado_at DESC);

CREATE OR REPLACE FUNCTION public.servicio_guias_registrar()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.servicio_guias_historial
    (servicio_id, estado, guia_manual, remitente, transportista, nota, cambiado_at, cambiado_por)
  VALUES
    (NEW.servicio_id, NEW.estado, NEW.guia_manual, NEW.remitente, NEW.transportista, NEW.nota, NEW.updated_at, NEW.updated_by);
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS servicio_guias_registrar ON public.servicio_guias;
CREATE TRIGGER servicio_guias_registrar
  AFTER INSERT OR UPDATE ON public.servicio_guias
  FOR EACH ROW EXECUTE FUNCTION public.servicio_guias_registrar();

-- Escribir va solo por /api/servicios/guias (valida el permiso de Servicios).
ALTER TABLE public.servicio_guias ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.servicio_guias_historial ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Personal lee guias" ON public.servicio_guias;
CREATE POLICY "Personal lee guias" ON public.servicio_guias
  FOR SELECT TO authenticated
  USING ((SELECT public.current_user_role()) <> 'conductor');

DROP POLICY IF EXISTS "Personal lee historial de guias" ON public.servicio_guias_historial;
CREATE POLICY "Personal lee historial de guias" ON public.servicio_guias_historial
  FOR SELECT TO authenticated
  USING ((SELECT public.current_user_role()) <> 'conductor');

-- Para que la app vea las tablas nuevas al instante
NOTIFY pgrst, 'reload schema';
