-- ============================================================================
-- Programación semanal: los camiones salen de Odoo
--
-- programacion_camiones deja de ser la lista de camiones: ahora solo guarda, de
-- cada uno, su conductor habitual y si sale o no en la programación.
-- Necesita 20261229000001_programacion_semanal.sql. Se puede correr con la
-- versión anterior de la app funcionando, y más de una vez. No borra datos.
-- ============================================================================

ALTER TABLE public.programacion_camiones
  -- false = está en Odoo, pero no se le crea fila (en taller, por ejemplo)
  ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT true;

-- Con un parámetro más es otra función: se quita la anterior para que no queden
-- dos. La app anterior la sigue llamando igual, porque el nuevo es opcional.
DROP FUNCTION IF EXISTS public.programacion_crear_dias(DATE, DATE, UUID);

-- p_placas: camiones que salen, según Odoo. Null (Odoo no respondió) = los
-- guardados que están activos.
CREATE OR REPLACE FUNCTION public.programacion_crear_dias(p_desde DATE, p_hasta DATE, p_usuario UUID, p_placas TEXT[] DEFAULT NULL)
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
  CROSS JOIN (
    SELECT x.placa, g.conductor
    FROM (SELECT DISTINCT unnest(COALESCE(p_placas, ARRAY(SELECT placa FROM programacion_camiones))) AS placa) x
    LEFT JOIN programacion_camiones g ON g.placa = x.placa
    WHERE COALESCE(g.activo, true)
  ) c
  WHERE NOT EXISTS (SELECT 1 FROM programacion_servicios s WHERE s.fecha = d::date);

  GET DIAGNOSTICS creadas = ROW_COUNT;
  RETURN creadas;
END;
$$;

REVOKE ALL ON FUNCTION public.programacion_crear_dias(DATE, DATE, UUID, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.programacion_crear_dias(DATE, DATE, UUID, TEXT[]) TO service_role;

NOTIFY pgrst, 'reload schema';
