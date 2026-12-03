# Bandeja unificada MACRU · Conectar WhatsApp, Instagram y Facebook

Todo entra a la misma bandeja del panel (`/admin`) y se responde desde ahí.

```
Cliente escribe por WhatsApp / Instagram / Facebook
        │
        ▼
   Meta ──(aviso firmado)──▶  /.netlify/functions/meta-webhook  ──▶  Firestore  ──▶  Panel /admin (tiempo real)
                                                                                         │
Cliente recibe la respuesta ◀── Meta ◀── /.netlify/functions/meta-send ◀── botón Enviar ─┘
```

> Los menús de Meta cambian seguido. Si un nombre no coincide exacto, busca el parecido.
> Lo que está en este paquete se probó con servicios simulados (31 pruebas del servidor + pruebas del panel en navegador). **No se pudo probar contra Meta real desde aquí**: la primera prueba en vivo la haces tú con la sección 6.

---

## 0. Antes de empezar (checklist)

- [ ] Firebase ya funciona (formulario y `/admin` ya los tienes).
- [ ] Cuenta de **Facebook Business / Meta Business Suite** del negocio, con una **Página de Facebook** de MACRU.
- [ ] Instagram `@macrucya` convertido a cuenta **profesional** y **vinculado a esa Página**.
- [ ] Decidiste qué número de WhatsApp usar (sección 5).
- [ ] El correo del administrador (el mismo con el que entra al panel).

---

## 1. Subir el sitio CON las funciones

La estructura nueva es:

```
macru-sitio/
├─ public/              ← el sitio (index.html, admin.html, firebase-config.js)
├─ netlify/functions/   ← el servidor (webhook y envío)
├─ firestore.rules      ← reglas (ya incluyen las conversaciones)
├─ netlify.toml
└─ LEEME-META.md
```

**Arrastrar solo la carpeta `public` publica el sitio, pero NO las funciones.** Netlify no documenta con claridad que arrastrar una carpeta con funciones las despliegue, así que usa una de estas dos:

**A) Por terminal (más rápido, sitio existente `macrumx`)**
```bash
cd macru-sitio
npx netlify-cli login
npx netlify-cli link        # elige el sitio que ya tienes (macrumx)
npx netlify-cli deploy --prod
```

**B) Con GitHub** (si quieres que cada cambio se publique solo): sube la carpeta a un repositorio **privado**, en Netlify → *Add new site → Import from Git*. Netlify lee `netlify.toml` solo. **Nunca subas llaves ni tokens al repositorio** (van en el paso 2).

Comprueba que las funciones existen: en Netlify → *Logs → Functions* deben aparecer `meta-webhook` y `meta-send`. Y abrir
`https://TU-SITIO.netlify.app/.netlify/functions/meta-webhook` debe mostrar *Token de verificación incorrecto* (eso es buena señal: la función respondió).

---

## 2. Variables de entorno (Netlify → Site configuration → Environment variables)

| Variable | De dónde sale |
|---|---|
| `ADMIN_EMAILS` | Correo del administrador, en minúsculas. Varios separados por coma. **Igual que en `firestore.rules`.** |
| `FIREBASE_SERVICE_ACCOUNT` | Firebase → ⚙ Configuración del proyecto → *Cuentas de servicio* → *Generar nueva clave privada*. Pega **todo el contenido del JSON** (o ese JSON en base64). |
| `META_APP_SECRET` | Meta for Developers → tu app → *Configuración → Básica → Clave secreta*. |
| `META_VERIFY_TOKEN` | Invéntalo: una frase larga y aleatoria. Lo vuelves a pegar en Meta en el paso 3. |
| `WHATSAPP_TOKEN` | Token permanente del usuario del sistema (paso 4A). |
| `WHATSAPP_PHONE_NUMBER_ID` | WhatsApp → *API Setup* → **Phone number ID** (no es el número de teléfono). |
| `PAGE_ACCESS_TOKEN` | Token de la Página (paso 4B). Sirve para Instagram y Facebook. |
| `META_GRAPH_VERSION` | Opcional. Por defecto `v23.0`. |

**Si Netlify se queja del tamaño de las variables** (puede pasar con la llave de Firebase), no uses `FIREBASE_SERVICE_ACCOUNT` y pon tres variables más cortas con los mismos datos del JSON: `FIREBASE_PROJECT_ID` (`project_id`), `FIREBASE_CLIENT_EMAIL` (`client_email`) y `FIREBASE_PRIVATE_KEY` (`private_key`, tal cual, con sus `\n`).

Después de cambiar variables hay que **volver a desplegar** (`npx netlify-cli deploy --prod`) para que las funciones las lean.

> La llave de Firebase da acceso total al proyecto. Solo vive en Netlify. No la mandes por chat ni la subas a GitHub. Si se filtra: Firebase → Cuentas de servicio → bórrala y genera otra.

---

## 3. Crear la app en Meta y apuntar el webhook

1. [developers.facebook.com](https://developers.facebook.com) → *My Apps → Create App* → tipo **Business**. Asócialo al portafolio comercial de MACRU.
2. Agrega los productos: **WhatsApp**, **Messenger** e **Instagram** (en el menú nuevo son casos de uso: *Connect with customers through WhatsApp*, *Engage with customers on Messenger*, *Manage messaging and content on Instagram*).
3. En cada uno hay una sección **Webhooks / Configuration**. En los tres pon lo mismo:
   - **URL de devolución de llamada:** `https://TU-SITIO.netlify.app/.netlify/functions/meta-webhook`
   - **Token de verificación:** el valor de `META_VERIFY_TOKEN`
   - Presiona *Verify and save*. Si falla: revisa que el token sea idéntico y que ya hayas desplegado después de crear las variables.
4. Suscribe estos campos:
   - **WhatsApp:** `messages`
   - **Messenger (Página):** `messages` y `message_echoes`
   - **Instagram:** `messages`

---

## 4. Tokens (no caducan)

### A) WhatsApp
1. [business.facebook.com](https://business.facebook.com) → *Configuración del negocio → Usuarios → Usuarios del sistema* → **Agregar** (rol Admin).
2. *Agregar activos*: tu app (control total) y tu cuenta de WhatsApp Business (control total).
3. *Generar token*, elige tu app, permisos **`whatsapp_business_messaging`** y **`whatsapp_business_management`**, caducidad **Nunca**. Cópialo a `WHATSAPP_TOKEN`.

### B) Instagram y Facebook (token de Página)
1. Con el mismo usuario del sistema, agrega como activos la **Página** de MACRU (control total) y la cuenta de Instagram.
2. Genera un token con los permisos **`pages_messaging`**, **`pages_show_list`**, **`pages_manage_metadata`**, **`pages_read_engagement`**, **`instagram_basic`**, **`instagram_manage_messages`**.
3. Convierte ese token en el de la Página (consulta en el *Graph API Explorer*):
   `GET /{ID_DE_LA_PAGINA}?fields=access_token` → el valor `access_token` que devuelve es tu `PAGE_ACCESS_TOKEN`.
4. Suscribe la Página a tu app (una sola vez, con ese token de Página):
   `POST /{ID_DE_LA_PAGINA}/subscribed_apps?subscribed_fields=messages,message_echoes`
5. En la **app de Instagram** del celular: *Configuración → Mensajes y respuestas a historias → Controles de mensajes → Herramientas conectadas → Permitir acceso a los mensajes*. Sin esto Instagram no entrega los mensajes.

---

## 5. El número de WhatsApp: decide esto antes de conectarlo

El número que usa el sitio hoy es **+52 722 512 6855**. Confirma que es el **número del negocio** y no un WhatsApp personal. Un número registrado en la API de WhatsApp **deja de funcionar normal en la app del teléfono**, salvo con coexistencia. Opciones:

| Opción | Qué pasa | Cuándo conviene |
|---|---|---|
| **1. Número nuevo solo para la API** | Cero riesgo. Hay que cambiar el número en los botones del sitio (`wa.me/…`). | Lo más simple y seguro para empezar. |
| **2. Coexistencia** | El número sigue en la app *WhatsApp Business* **y** conecta a la API. Se sincronizan contactos y hasta 6 meses de chats. Hay límites (por ejemplo, listas de difusión pasan a solo lectura y los grupos no se sincronizan). Requiere que el número esté en la app *WhatsApp Business* (no el WhatsApp normal). | Si el cliente quiere seguir usando el celular como hoy. |
| **3. Migrar el número a la API** | El número deja de funcionar en la app y se pierden esos chats en el teléfono. | Solo si el cliente ya no necesita la app. |

Nota de coexistencia: lo que se escriba **desde la app del teléfono** no aparece en el panel (solo se ve lo que entra y lo que se envía desde el panel).

---

## 6. Probar de punta a punta

1. **Verificación:** abre en el navegador
   `https://TU-SITIO.netlify.app/.netlify/functions/meta-webhook?hub.mode=subscribe&hub.verify_token=TU_TOKEN&hub.challenge=hola`
   Debe mostrar `hola`.
2. **Publica las reglas nuevas:** Firebase → Firestore → Reglas → pega `firestore.rules` **con el correo del administrador** → Publicar. (Sin esto el panel muestra *"Faltan publicar las reglas nuevas"* al abrir una conversación.)
3. **Manda un mensaje** desde tu celular a la Página de Facebook, a `@macrucya` y al WhatsApp. En segundos debe aparecer en `/admin` con su canal.
4. **Responde desde el panel.** Debe llegar al celular y verse en el hilo.
5. Si algo falla: Netlify → *Logs → Functions* → `meta-webhook` o `meta-send`.

| Síntoma | Causa probable |
|---|---|
| Meta no verifica el webhook | `META_VERIFY_TOKEN` distinto, o no se redesplegó tras crear variables. |
| No llegan mensajes y el log dice *Firma inválida* (401) | `META_APP_SECRET` incorrecto (usa el de **esta** app). |
| No llegan mensajes y no hay nada en el log | Faltan suscripciones (paso 3.4 y 4B.4), o Instagram no permite acceso a mensajes. |
| El panel dice *"El servicio de envío no está instalado"* | No se desplegaron las funciones (paso 1). |
| *"El token de acceso de Meta caducó"* (190) | `WHATSAPP_TOKEN` / `PAGE_ACCESS_TOKEN` incorrectos o de usuario normal (usa usuario del sistema). |
| *"…no está en la lista de destinatarios de prueba"* (131030) | La app está en modo desarrollo: agrega el número en Meta o pasa a producción. |
| *"Pasaron más de 24 horas"* | Regla de Meta: solo se responde dentro de 24 h del último mensaje del cliente. |
| Panel: *"Esta cuenta no es administradora"* o permiso denegado | El correo no coincide entre `ADMIN_EMAILS` y `firestore.rules`. |

---

## 7. Para recibir clientes reales (no solo tú y tu equipo)

Mientras la app de Meta está en **modo desarrollo**, solo las personas con rol en la app pueden escribirle por Instagram/Messenger, y WhatsApp solo permite unos pocos números de prueba. Para el público hay que:

- Pasar la app a **modo Live** (pide política de privacidad, categoría, etc.).
- Pedir los permisos de mensajería en **App Review**. Meta tiene un trámite para *"apps para tu propio negocio"* (cuando la app solo atiende los mensajes de tu propia cuenta). Puede pedir **verificación del negocio** en Meta Business. Esto lo decide Meta y suele tardar días; conviene empezarlo pronto.

---

## 8. Lo que hace y lo que NO hace esta versión

**Hace**
- Recibe texto (y avisa `[Imagen]`, `[Audio]`, `[Ubicación]`… cuando mandan otra cosa) de WhatsApp, Instagram y Facebook.
- Crea la conversación en la bandeja, la marca *sin leer*, y la **reabre** si estaba cerrada y el cliente vuelve a escribir.
- Responde texto desde el panel con aviso de la ventana de 24 h y errores de Meta explicados en español.
- Ignora avisos repetidos (Meta reenvía) y mensajes que llegan desordenados.
- Solo el administrador puede enviar (se verifica su sesión de Firebase en el servidor).
- En el panel, un mismo teléfono en formulario y WhatsApp se enlaza como *"Mismo contacto en otros mensajes"*.

**No hace (todavía)**
- Mostrar o descargar fotos, audios o documentos del cliente (solo la etiqueta).
- Enviar imágenes o archivos desde el panel.
- Plantillas de WhatsApp para escribir primero o después de 24 h.
- Etiqueta *Human Agent* de Meta (ventana de 7 días en Messenger/Instagram).
- Ver en el panel lo que se escribe desde la app del teléfono en WhatsApp (en Instagram y Facebook sí).
- Mostrar palomitas de entregado/leído.

---

## 9. Pruebas incluidas

```bash
cd macru-sitio
npm test        # 32 pruebas del servidor (necesita Node 18+; no usa internet)
```

Cubren: verificación del webhook, firma falsa, mensajes duplicados o desordenados, reintento si Firestore falla, ventana de 24 h, errores de Meta, límites de largo, y que solo el administrador pueda enviar.

---

## Fotos del sitio

Las fotos están en `public/img/` (`t/` = miniaturas para las galerías, `g/` = versión grande para el visor).
Todas en WebP optimizado y con carga diferida (`loading="lazy"`), así la página inicial sigue siendo ligera.

- **Portafolio** (`#portafolio`): trabajos terminados con filtros por tipo (Escaleras, Cocinas, Baños, Fachadas, Exteriores, Interiores, Renders).
- **Proceso de obra** (`#obra`): fotos de obra en curso, en tres etapas (Estructura y obra civil, Corte y taller, Colocación e instalación).
- **Materiales** (`#materiales`): muestras reales de piedra.
- Dentro de cada grupo las fotos van ordenadas por fecha de la foto, así las de una misma obra quedan juntas.
