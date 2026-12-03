'use strict';
/* Envío de mensajes y perfiles con la Graph API de Meta (WhatsApp Cloud API, Instagram y Messenger). */

const VERSION = () => process.env.META_GRAPH_VERSION || 'v23.0';
const HOST = 'https://graph.facebook.com';

async function gfetch(url, opts) {
  opts = opts || {};
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeout || 10000);
  try {
    const r = await fetch(url, { method: opts.method || 'GET', headers: opts.headers, body: opts.body, signal: ctl.signal });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* no JSON */ }
    return { ok: r.ok, status: r.status, json, text };
  } finally { clearTimeout(timer); }
}

/* Convierte el error de Meta en un código nuestro + mensaje en español para el panel. */
function mapError(status, json) {
  const e = (json && json.error) || {};
  const c = e.code, s = e.error_subcode;
  let code = 'meta', mensaje = 'Meta no pudo enviar el mensaje.';
  if (c === 131047 || s === 2018278 || s === 2534022) {
    code = 'ventana'; mensaje = 'Pasaron más de 24 horas desde el último mensaje del cliente, así que Meta ya no permite responder aquí. Contesta por llamada o espera a que escriba de nuevo.';
  } else if (c === 190) {
    code = 'token'; mensaje = 'El token de acceso de Meta caducó o es inválido. Hay que generar uno nuevo y actualizarlo en Netlify.';
  } else if (c === 131030) {
    code = 'prueba'; mensaje = 'Este número no está en la lista de destinatarios de prueba de WhatsApp. Agrégalo en Meta o pasa la app a modo producción.';
  } else if (c === 131026 || c === 551) {
    code = 'no_entregable'; mensaje = 'No se pudo entregar: el contacto no está disponible o no puede recibir este mensaje.';
  } else if (c === 4 || c === 17 || c === 32 || c === 613 || c === 80007 || c === 130429 || c === 131056) {
    code = 'limite'; mensaje = 'Meta está limitando los envíos por ahora. Intenta de nuevo en unos minutos.';
  } else if (c === 10 || c === 3 || (c >= 200 && c <= 299)) {
    code = 'permiso'; mensaje = 'Meta rechazó el envío por falta de permisos de la app o del token. Revisa los permisos de mensajería en Meta.';
  } else if (c === 100) {
    code = 'solicitud'; mensaje = 'Meta rechazó la solicitud (datos inválidos o contacto no encontrado).';
  }
  return { code, mensaje, detalle: e.message || ('HTTP ' + status), meta: { code: c, subcode: s } };
}

function graphError(status, json) {
  const m = mapError(status, json);
  const err = new Error(m.mensaje);
  err.status = m.code === 'ventana' ? 409 : 502;
  err.code = m.code; err.detalle = m.detalle; err.meta = m.meta;
  return err;
}

/* WhatsApp entrega los números mexicanos como 521XXXXXXXXXX; para responder se usa 52XXXXXXXXXX. */
function toSendNumber(digits) {
  digits = String(digits).replace(/\D/g, '');
  if (/^521\d{10}$/.test(digits)) return '52' + digits.slice(3);
  return digits;
}

const LIMITES = {
  whatsapp: { max: 4096, bytes: false },
  instagram: { max: 1000, bytes: true },
  facebook: { max: 2000, bytes: false }
};

function validarTexto(canal, texto) {
  const l = LIMITES[canal];
  if (!l) return 'Canal no soportado';
  const n = l.bytes ? Buffer.byteLength(texto, 'utf8') : texto.length;
  if (n > l.max) return 'El mensaje es demasiado largo para ' + (canal === 'instagram' ? 'Instagram' : canal === 'facebook' ? 'Facebook' : 'WhatsApp') + ' (máximo ' + l.max + (l.bytes ? ' bytes, unas ' + Math.floor(l.max / 1.2) + ' letras con acentos' : ' caracteres') + ').';
  return null;
}

/* Devuelve el id del mensaje en Meta. */
async function sendText(canal, externoId, texto, env) {
  env = env || process.env;
  if (canal === 'whatsapp') {
    if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) { const e = new Error('Falta configurar WhatsApp (WHATSAPP_TOKEN y WHATSAPP_PHONE_NUMBER_ID) en Netlify.'); e.status = 500; e.code = 'config'; throw e; }
    const r = await gfetch(HOST + '/' + VERSION() + '/' + encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID) + '/messages', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + env.WHATSAPP_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: toSendNumber(externoId), type: 'text', text: { preview_url: false, body: texto } })
    });
    if (!r.ok) throw graphError(r.status, r.json);
    const id = r.json && r.json.messages && r.json.messages[0] && r.json.messages[0].id;
    if (!id) { const e = new Error('Meta respondió sin id de mensaje'); e.status = 502; e.code = 'meta'; throw e; }
    return id;
  }
  if (canal === 'instagram' || canal === 'facebook') {
    if (!env.PAGE_ACCESS_TOKEN) { const e = new Error('Falta configurar PAGE_ACCESS_TOKEN en Netlify para Instagram y Facebook.'); e.status = 500; e.code = 'config'; throw e; }
    const body = { recipient: { id: externoId }, message: { text: texto } };
    if (canal === 'facebook') body.messaging_type = 'RESPONSE';
    const r = await gfetch(HOST + '/' + VERSION() + '/me/messages', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + env.PAGE_ACCESS_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!r.ok) throw graphError(r.status, r.json);
    const id = r.json && r.json.message_id;
    if (!id) { const e = new Error('Meta respondió sin id de mensaje'); e.status = 502; e.code = 'meta'; throw e; }
    return id;
  }
  const e = new Error('Canal no soportado'); e.status = 400; e.code = 'canal'; throw e;
}

/* Nombre del contacto de Instagram/Facebook. Mejor esfuerzo: si falla, devuelve null. */
async function getProfile(canal, externoId, env) {
  env = env || process.env;
  if (!env.PAGE_ACCESS_TOKEN) return null;
  try {
    const fields = canal === 'instagram' ? 'name,username' : 'name';
    const r = await gfetch(HOST + '/' + VERSION() + '/' + encodeURIComponent(externoId) + '?fields=' + fields, {
      headers: { authorization: 'Bearer ' + env.PAGE_ACCESS_TOKEN }, timeout: 3500
    });
    if (!r.ok || !r.json) return null;
    const nombre = r.json.name || r.json.username || '';
    return nombre ? { nombre, usuario: r.json.username || '' } : null;
  } catch (e) { return null; }
}

module.exports = { sendText, getProfile, mapError, toSendNumber, validarTexto, LIMITES };
