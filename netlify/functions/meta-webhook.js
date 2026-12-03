'use strict';
/* Webhook único para WhatsApp, Instagram y Messenger.
   URL para Meta:  https://TU-SITIO.netlify.app/.netlify/functions/meta-webhook
   GET  = verificación de Meta (hub.challenge)
   POST = mensajes nuevos (firmados con META_APP_SECRET) */
const crypto = require('crypto');
const { extractEvents } = require('./_lib/normalize');
const { processEvent } = require('./_lib/inbox');

const json = (statusCode, obj) => ({ statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(obj) });
const text = (statusCode, s) => ({ statusCode, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: s });

function eq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function header(event, name) {
  const h = event.headers || {};
  for (const k of Object.keys(h)) if (k.toLowerCase() === name) return h[k];
  return '';
}

exports.handler = async (event) => {
  const env = process.env;

  if (event.httpMethod === 'GET') {
    const q = event.queryStringParameters || {};
    if (env.META_VERIFY_TOKEN && q['hub.mode'] === 'subscribe' && q['hub.verify_token'] && eq(q['hub.verify_token'], env.META_VERIFY_TOKEN)) {
      return text(200, String(q['hub.challenge'] || ''));
    }
    return text(403, 'Token de verificación incorrecto');
  }

  if (event.httpMethod !== 'POST') return text(405, 'Método no permitido');

  if (!env.META_APP_SECRET) return json(500, { error: 'Falta META_APP_SECRET' });   // sin secreto no se acepta nada

  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64') : Buffer.from(event.body || '', 'utf8');
  const sig = String(header(event, 'x-hub-signature-256'));
  const esperado = 'sha256=' + crypto.createHmac('sha256', env.META_APP_SECRET).update(raw).digest('hex');
  if (!sig || !eq(sig, esperado)) return json(401, { error: 'Firma inválida' });

  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch (e) { return json(400, { error: 'JSON inválido' }); }

  const eventos = extractEvents(body, env);
  let guardados = 0, duplicados = 0, fallos = 0;
  for (const ev of eventos) {
    try {
      const r = await processEvent(ev, env);
      if (r.duplicado) duplicados++; else guardados++;
    } catch (e) {
      fallos++;
      console.error('meta-webhook: no se pudo guardar', ev.canal, ev.metaId, e && e.message);
    }
  }
  // Si algo falló devolvemos 500: Meta reintenta y el guardado es idempotente.
  if (fallos) return json(500, { guardados, duplicados, fallos });
  return json(200, { guardados, duplicados });
};
