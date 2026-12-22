-- ============================================================================
-- Control de guías físicas (Servicios > Trailers)
--
-- Las guías que vuelven a la oficina con el sello del cliente. Un servicio
-- puede tener una o más, y cada una lleva su propio estado.
-- Solo AGREGA 2 tablas: se puede correr con la versión anterior de la app
-- funcionando, y más de una vez. Mientras falte, la app oculta la columna y el
-- filtro.
--
-- 1. servicio_guias: una fila por servicio, con la lista de sus guías.
-- 2. servicio_guias_historial: copia de cada cambio, con quién y cuándo.
-- ============================================================================

-- Si se llegó a correr el primer borrador (un solo estado por servicio), se
-- reemplaza. Solo si está vacío: con datos, se detiene y no toca nada.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'servicio_guias' AND column_name = 'estado'
  ) THEN
    IF EXISTS (SELECT 1 FROM public.servicio_guias) THEN
      RAISE EXCEPTION 'servicio_guias ya tiene datos del primer borrador: no se cambió nada';
    END IF;
    DROP TABLE public.servicio_guias;
    DROP TABLE IF EXISTS public.servicio_guias_historial;
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.servicio_guias (
  -- Id de la tarea en Odoo
  servicio_id INTEGER PRIMARY KEY,
  -- [{ "tipo": "remitente"|"transportista", "numero": "EG03-8686"|null,
  --    "estado": "pendiente"|"en_oficina"|"separada", "manual": false }]
  guias       JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(guias) = 'array'),
  -- El servicio no lleva guía (ej. planta que pernocta y se repite al día siguiente)
  sin_guia    BOOLEAN NOT NULL DEFAULT false,
  nota        TEXT CHECK (char_length(nota) <= 300),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT servicio_guias_sin_guia_vacia CHECK (NOT sin_guia OR guias = '[]'::jsonb)
);

COMMENT ON TABLE public.servicio_guias IS
  'Guías físicas de cada servicio: cuáles ya volvieron a oficina y cuáles se separaron para facturar.';

CREATE TABLE IF NOT EXISTS public.servicio_guias_historial (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  servicio_id  INTEGER NOT NULL,
  guias        JSONB NOT NULL,
  sin_guia     BOOLEAN NOT NULL,
  nota         TEXT,
  cambiado_at  TIMESTAMPTZ NOT NULL,
  cambiado_por UUID
);

CREATE INDEX IF NOT EXISTS servicio_guias_historial_servicio_idx
  ON public.servicio_guias_historial (servicio_id, id DESC);

CREATE OR REPLACE FUNCTION public.servicio_guias_registrar()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.servicio_guias_historial
    (servicio_id, guias, sin_guia, nota, cambiado_at, cambiado_por)
  VALUES
    (NEW.servicio_id, NEW.guias, NEW.sin_guia, NEW.nota, NEW.updated_at, NEW.updated_by);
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
