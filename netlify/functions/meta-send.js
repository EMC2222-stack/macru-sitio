'use strict';
/* Envía una respuesta desde el panel por WhatsApp, Instagram o Facebook.
   POST /.netlify/functions/meta-send   Authorization: Bearer <ID token de Firebase del administrador>
   Cuerpo: { "id": "wa_5217225126855", "texto": "Hola..." } */
const { verifyIdToken, parseAdminEmails } = require('./_lib/auth');
const { projectId } = require('./_lib/firestore');
const { sendReply } = require('./_lib/inbox');

const json = (statusCode, obj) => ({ statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(obj) });
const fallo = (statusCode, code, mensaje, extra) => json(statusCode, Object.assign({ ok: false, error: { code, mensaje } }, extra || {}));

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return fallo(405, 'metodo', 'Método no permitido');
  const env = process.env;

  try {
    const admins = parseAdminEmails(env.ADMIN_EMAILS);
    if (!admins.length) return fallo(500, 'config', 'Falta ADMIN_EMAILS en Netlify (correo del administrador).');

    const h = event.headers || {};
    let auth = '';
    for (const k of Object.keys(h)) if (k.toLowerCase() === 'authorization') auth = String(h[k]);
    const m = /^Bearer\s+(.+)$/i.exec(auth);
    const user = await verifyIdToken(m ? m[1] : '', { projectId: projectId(), adminEmails: admins });

    let body;
    try { body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '')); }
    catch (e) { return fallo(400, 'solicitud', 'Solicitud inválida'); }
    if (!body || typeof body !== 'object') return fallo(400, 'solicitud', 'Solicitud inválida');

    const r = await sendReply({ id: body.id, texto: body.texto, email: user.email }, env);
    return json(200, r);
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error('meta-send:', e.code || '', e.message, e.detalle || '');
    return fallo(status, e.code || 'error', e.message || 'Error inesperado', e.detalle ? { detalle: e.detalle } : undefined);
  }
};
