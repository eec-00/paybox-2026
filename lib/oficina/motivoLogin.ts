// Por qué el sticker de asistencia terminó en la pantalla de login. El proxy
// dice qué recibió; el navegador sabe si tiene sesión y si ya entró antes.

export type MotivoServidor = 'sin-cookie' | 'rechazada'
export type CodigoLogin = 'S1' | 'S2' | 'S3' | 'S4'

export const EXPLICACION: Record<CodigoLogin, string> = {
  // Primera vez, o una pestaña privada: cada una empieza de cero.
  S1: 'Este navegador no recuerda ningún inicio de sesión. Si ya habías entrado en este celular, revisa que no estés en una pestaña privada.',
  S2: 'Ya habías iniciado sesión aquí, pero el navegador borró la sesión.',
  S3: 'El navegador tiene tu sesión, pero no la envió al abrir el sticker.',
  S4: 'Tu sesión anterior ya no es válida.',
}

export function codigoLogin(motivo: string | null, tieneSesion: boolean, entroAntes: boolean): CodigoLogin | null {
  if (motivo === 'rechazada') return 'S4'
  if (motivo !== 'sin-cookie') return null
  if (tieneSesion) return 'S3'
  return entroAntes ? 'S2' : 'S1'
}
