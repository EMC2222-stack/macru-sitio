# Programa de socios MACRU — CASA REAL

Los clientes que llegan por la tienda CASA REAL quedan marcados como suyos. MACRU los atiende en su bandeja (admin.html) y la tienda ve sus clientes y su comisión en `socios.html`.

## Cómo llega un cliente

| Camino | Qué es | Cómo se marca |
|---|---|---|
| Sitio co-marcado | Copia del sitio con la franja "CASA REAL × MACRU" (carpeta `casareal-macru`) | Siempre como CASA REAL |
| Link con código | `https://macrumx.netlify.app/?ref=casareal` | El navegador lo recuerda 60 días |
| Letrero con QR | `casareal-letrero-qr.pdf` para el mostrador | Abre el link con código |

En los tres casos:
- las solicitudes del cotizador y del formulario se guardan con `ref: "casareal"`;
- los mensajes de WhatsApp que el cliente manda desde el sitio terminan con "Referido por: CASA REAL".

## Pasos para dejarlo funcionando (una sola vez)

1. **Reglas de Firestore.** Firebase Console → Firestore Database → Reglas → pega `firestore.rules` → Publicar.
   (Recuerda poner el correo del administrador en lugar de `CORREO_DEL_CLIENTE@gmail.com`).
2. **Usuario del socio.** Firebase Console → Authentication → Usuarios → Agregar usuario, con el correo y una contraseña para CASA REAL.
3. **Ficha del socio.** Firestore → colección `socios` → documento con ID = ese correo en minúsculas, con estos campos:
   - `ref` (texto): `casareal`
   - `nombre` (texto): `CASA REAL`
   - `comision` (número): el porcentaje acordado, por ejemplo `10`
4. **Sitio co-marcado.** En Netlify → Add new site → Deploy manually → arrastra la carpeta `casareal-macru`.
   Si Netlify te da un nombre, puedes cambiarlo a algo como `casareal-macru.netlify.app`.
   Si en Google Cloud la API key de Firebase tiene restricción por sitio web, agrega ese dominio nuevo.
5. **Sitio principal.** Sube `public/` de este proyecto como siempre (macrumx).

## Día a día

- **MACRU (admin.html):** las solicitudes de socios muestran "Socio: CASA REAL". Cuando cierres el trabajo, marca el estado **Cerrado** y escribe el **monto vendido** en "Venta para comisión". La comisión se calcula sola con el porcentaje de la ficha del socio.
- **CASA REAL (macrumx.netlify.app/socios.html):** entra con su correo y contraseña y ve sus clientes, el estado de cada uno, el monto vendido y su comisión. También ve su link para compartir y puede descargar su QR. Solo ve sus propios clientes y no puede modificar nada.
- **Vista de ejemplo del panel:** `socios.html?demo=1`.

## Cotizador

- Los precios están en `public/cotizador-config.js`. **Los que vienen son ejemplos**: MACRU debe poner sus precios reales (mínimo y máximo por m², metro lineal o peldaño, por nivel de acabado, con y sin material).
- Mientras `MOSTRAR_PRECIOS` sea `false`, el cliente no ve cifras: arma su proyecto y manda la solicitud con todos los datos. Al poner `true`, ve un rango estimado.
- El cotizador dice "Te lo enviamos hoy": MACRU debe responder el mismo día. Si no es posible, cambia ese texto en `index.html` (busca "Te lo enviamos hoy").

## Agregar otro socio

1. Agrégalo en `public/socio.js` (lista `SOCIOS`) y en `public/admin.html` (lista `SOCIOS`), por ejemplo `tiendax: { nombre: 'TIENDA X' }`.
2. Crea su usuario y su ficha en Firestore (pasos 2 y 3).
3. Su link será `https://macrumx.netlify.app/?ref=tiendax`.
