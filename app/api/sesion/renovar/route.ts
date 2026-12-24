// Las cookies las reenvía el proxy (lib/supabase/middleware.ts) al pasar por aquí.
export async function POST() {
  return new Response(null, { status: 204 })
}
