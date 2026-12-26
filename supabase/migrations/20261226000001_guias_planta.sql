-- ============================================================================
-- Guías físicas: opción «Planta» (Servicios > Trailers)
--
-- En los servicios de planta la guía puede llegar una semana después: mientras
-- estén marcados no cuentan como pendientes, tengan o no guías registradas.
-- Requiere 20261222000002_guias_fisicas.sql. Solo AGREGA una columna: se puede
-- correr con la versión anterior de la app funcionando, y más de una vez.
-- Correrlo ANTES de publicar la nueva versión: mientras falte, las guías se
-- ven pero no se pueden guardar.
-- ============================================================================

ALTER TABLE public.servicio_guias
  ADD COLUMN IF NOT EXISTS planta BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.servicio_guias_historial
  ADD COLUMN IF NOT EXISTS planta BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.servicio_guias.planta IS
  'Servicio de planta: la guía puede llegar después, no cuenta como pendiente.';

ALTER TABLE public.servicio_guias DROP CONSTRAINT IF EXISTS servicio_guias_planta_o_sin_guia;
ALTER TABLE public.servicio_guias
  ADD CONSTRAINT servicio_guias_planta_o_sin_guia CHECK (NOT (planta AND sin_guia));

CREATE OR REPLACE FUNCTION public.servicio_guias_registrar()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.servicio_guias_historial
    (servicio_id, guias, sin_guia, planta, nota, cambiado_at, cambiado_por)
  VALUES
    (NEW.servicio_id, NEW.guias, NEW.sin_guia, NEW.planta, NEW.nota, NEW.updated_at, NEW.updated_by);
  RETURN NULL;
END;
$$;

-- Para que la app vea la columna nueva al instante
NOTIFY pgrst, 'reload schema';
