-- ============================================================================
-- ASISTENCIA: marca automática al iniciar un servicio
-- Si el conductor inicia un servicio y todavía no marcó su entrada del día, el
-- servidor (/api/conductor/asistencia-auto) le registra la entrada con la hora
-- y la ubicación del inicio. Esa marca:
--   · queda identificada con origen = 'inicio_servicio' (y el servicio que la
--     originó) para que RRHH la distinga de una marca hecha a mano;
--   · NO pasa por la geocerca: un servicio suele empezar fuera de las zonas
--     de asistencia.
-- Solo el servidor (service_role) puede crear marcas automáticas: la policy de
-- INSERT del conductor ahora exige origen = 'manual', así que desde el celular
-- no se puede crear una marca "automática" para saltarse la geocerca.
-- ============================================================================

ALTER TABLE public.asistencias_conductor
  ADD COLUMN IF NOT EXISTS origen TEXT NOT NULL DEFAULT 'manual'
    CHECK (origen IN ('manual', 'inicio_servicio')),
  ADD COLUMN IF NOT EXISTS servicio_id INTEGER;

COMMENT ON COLUMN public.asistencias_conductor.origen IS
  '''manual'' = el conductor marcó desde Asistencia; ''inicio_servicio'' = se marcó sola al iniciar un servicio sin entrada previa.';
COMMENT ON COLUMN public.asistencias_conductor.servicio_id IS
  'Tarea de Odoo cuyo inicio generó la marca automática (solo origen = inicio_servicio).';

DROP POLICY IF EXISTS "asistencias_conductor_insert_own" ON public.asistencias_conductor;
CREATE POLICY "asistencias_conductor_insert_own"
  ON public.asistencias_conductor FOR INSERT
  WITH CHECK (conductor_id = auth.uid() AND origen = 'manual' AND servicio_id IS NULL);

-- El conductor tampoco puede convertir su marca en automática editándola
-- (la policy de UPDATE le deja editar su fila del día para marcar salida).
CREATE OR REPLACE FUNCTION public.asistencia_bloquear_cambio_origen()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF (NEW.origen IS DISTINCT FROM OLD.origen OR NEW.servicio_id IS DISTINCT FROM OLD.servicio_id)
     AND coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'No se puede cambiar el origen de una marca de asistencia.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_asistencia_bloquear_cambio_origen ON public.asistencias_conductor;
CREATE TRIGGER trg_asistencia_bloquear_cambio_origen
  BEFORE UPDATE ON public.asistencias_conductor
  FOR EACH ROW
  EXECUTE FUNCTION public.asistencia_bloquear_cambio_origen();

-- Geocerca: igual que antes, salvo que la entrada automática por inicio de
-- servicio no se valida (la salida sí, aunque la entrada haya sido automática).
CREATE OR REPLACE FUNCTION public.asistencia_check_geocerca()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  chk_lat         DOUBLE PRECISION;
  chk_lng         DOUBLE PRECISION;
  zona            RECORD;
  distancia_m     DOUBLE PRECISION;
  mejor_nombre    TEXT;
  mejor_distancia DOUBLE PRECISION;
  dentro          BOOLEAN := false;
  total_zonas     INTEGER;
  accion_txt      TEXT;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.origen = 'inicio_servicio' THEN
    RETURN NEW; -- entrada automática al iniciar un servicio: sin geocerca
  ELSIF TG_OP = 'INSERT' THEN
    chk_lat := NEW.lat;
    chk_lng := NEW.lng;
    accion_txt := 'entrada';
  ELSIF TG_OP = 'UPDATE' AND OLD.salida_at IS NULL AND NEW.salida_at IS NOT NULL THEN
    chk_lat := NEW.salida_lat;
    chk_lng := NEW.salida_lng;
    accion_txt := 'salida';
  ELSE
    RETURN NEW; -- otros updates (ej. correcciones de admin) no se validan
  END IF;

  SELECT count(*) INTO total_zonas FROM public.asistencia_ubicaciones WHERE activo;
  IF total_zonas = 0 THEN
    RETURN NEW; -- sin zonas configuradas todavía: no se restringe
  END IF;

  FOR zona IN SELECT nombre, lat, lng, radio_metros FROM public.asistencia_ubicaciones WHERE activo LOOP
    -- Haversine (radio de la Tierra ≈ 6,371,000 m)
    distancia_m := 6371000 * acos(
      LEAST(1.0, GREATEST(-1.0,
        cos(radians(chk_lat)) * cos(radians(zona.lat)) * cos(radians(zona.lng) - radians(chk_lng))
        + sin(radians(chk_lat)) * sin(radians(zona.lat))
      ))
    );
    IF mejor_distancia IS NULL OR distancia_m < mejor_distancia THEN
      mejor_distancia := distancia_m;
      mejor_nombre := zona.nombre;
    END IF;
    IF distancia_m <= zona.radio_metros THEN
      dentro := true;
    END IF;
  END LOOP;

  IF NOT dentro THEN
    RAISE EXCEPTION 'Estás fuera del área permitida para marcar tu %. Estás a %m de "%". Acércate e intenta de nuevo.',
      accion_txt, round(coalesce(mejor_distancia, 0)::numeric)::int, coalesce(mejor_nombre, 'la zona más cercana')
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;
