-- ============================================================================
-- Pruebas · Pagos conductores: tarifas por destino exacto (Almacén de Destino)
-- ============================================================================
-- Las rutas nuevas (Provincia y distritos fuera del tarifario) se hacen para
-- clientes específicos: el mismo distrito puede ser una planta cercana o
-- lejana. Por eso su precio se guarda por el «Almacén de Destino» de Odoo
-- (res.partner). almacen_id = 0 significa «todo el distrito» (lo de antes,
-- y los reemplazos de precios del tarifario).

ALTER TABLE public.pruebas_tarifas_distrito
  ADD COLUMN IF NOT EXISTS almacen_id integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS almacen_nombre text;

ALTER TABLE public.pruebas_tarifas_distrito
  DROP CONSTRAINT IF EXISTS pruebas_tarifas_distrito_zona_distrito_clave_producto_key;

ALTER TABLE public.pruebas_tarifas_distrito
  ADD CONSTRAINT pruebas_tarifas_distrito_destino_key UNIQUE (zona, distrito_clave, producto, almacen_id);

COMMENT ON COLUMN public.pruebas_tarifas_distrito.almacen_id IS 'Almacén de Destino de Odoo (res.partner); 0 = todo el distrito';
