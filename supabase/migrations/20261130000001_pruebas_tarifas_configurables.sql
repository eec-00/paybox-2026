-- ============================================================================
-- Pruebas · Pagos conductores: tarifas por destino configurables
-- ============================================================================
-- Amplía pruebas_tarifas_distrito: además de validar la tarifa de la zona
-- para un distrito nuevo, ahora se puede
--   · fijar el importe a mano (destinos en Provincia o zonas sin tarifa única),
--   · editar el importe de un destino ya configurado,
--   · reemplazar el importe del Excel de un distrito que ya tenía tarifa,
--   · indicar desde qué fecha de servicio rige (sin retroactivo por defecto).
-- Solo simulación. Se sigue escribiendo y leyendo únicamente con service role.

ALTER TABLE public.pruebas_tarifas_distrito
  ADD COLUMN IF NOT EXISTS vigente_desde date,
  ADD COLUMN IF NOT EXISTS notas text,
  ADD COLUMN IF NOT EXISTS actualizado_por uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS actualizado_por_nombre text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz;

COMMENT ON COLUMN public.pruebas_tarifas_distrito.zona IS 'Zona 1..7 o Provincia';
COMMENT ON COLUMN public.pruebas_tarifas_distrito.vigente_desde IS 'Fecha de servicio desde la que rige; NULL = siempre';
