# Extensión de Chrome: conexión de PayBox con SUNAT

Reemplaza el paso de abrir F12 y copiar el token. Cuando alguien abre la
Consulta GRE en SUNAT SOL, la extensión toma el token de esa pantalla y lo manda
a PayBox (`POST /api/sunat/token`), que lo guarda solo si SUNAT lo acepta.

Hace falta porque el token oficial de «Credenciales de API SUNAT» no sirve para
consultar guías: SUNAT lo entrega, pero responde 401 en
`/v1/contribuyente/gre/comprobantes` (probado el 02/01/2027).

## Instalar (una vez por computadora)

1. Descomprimir `paybox-sunat.zip` en una carpeta que no se vaya a borrar.
2. Abrir `chrome://extensions` y activar «Modo de desarrollador».
3. «Cargar descomprimida» y elegir la carpeta.
4. Iniciar sesión en PayBox en ese mismo Chrome.

## Uso

Entrar a SUNAT SOL y abrir la Consulta GRE. El ícono muestra «OK» cuando PayBox
quedó conectado. El token dura cerca de una hora; al volver a abrir la consulta
se renueva.

## Qué ve y qué no

- Lee solo el encabezado `Authorization` de las peticiones a `api-cpe.sunat.gob.pe`.
- No lee la clave SOL ni el contenido de las páginas.
- El token va solo a PayBox y en la extensión queda en memoria.

## Armar el zip

`cd tools && zip -r paybox-sunat.zip sunat-extension -x '*.md'`
