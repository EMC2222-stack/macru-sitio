'use strict';
/* Verifica un ID token de Firebase Auth (RS256) sin dependencias y comprueba que el correo sea de un administrador.
   Es la misma lista de correos que usa firestore.rules, para que el panel y el servidor coincidan. */
const crypto = require('crypto');

const CERT_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let certCache = { certs: null, exp: 0 };

function authError(status, msg) { const e = new Error(msg); e.status = status; e.code = status === 403 ? 'prohibido' : 'sin_sesion'; return e; }

function parseAdminEmails(raw) {
  return String(raw || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}

async function getCerts(force) {
  const now = Date.now();
  if (!force && certCache.certs && certCache.exp > now) return certCache.certs;
  const r = await fetch(CERT_URL);
  if (!r.ok) throw authError(503, 'No se pudieron obtener los certificados de Google');
  const certs = await r.json();
  const m = /max-age=(\d+)/.exec((r.headers && r.headers.get && r.headers.get('cache-control')) || '');
  certCache = { certs, exp: now + (m ? Number(m[1]) * 1000 : 3600 * 1000) };
  return certs;
}

const b64urlToBuf = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

async function verifyIdToken(token, opts) {
  const projectId = opts.projectId;
  const admins = opts.adminEmails || [];
  const now = Math.floor((opts.now || Date.now()) / 1000);
  if (!token || typeof token !== 'string') throw authError(401, 'Falta la sesión');
  const parts = token.split('.');
  if (parts.length !== 3) throw authError(401, 'Sesión inválida');
  let header, payload;
  try {
    header = JSON.parse(b64urlToBuf(parts[0]).toString('utf8'));
    payload = JSON.parse(b64urlToBuf(parts[1]).toString('utf8'));
  } catch (e) { throw authError(401, 'Sesión inválida'); }
  if (header.alg !== 'RS256' || !header.kid) throw authError(401, 'Sesión inválida');

  let certs = await getCerts(false);
  let pem = certs[header.kid];
  if (!pem) { certs = await getCerts(true); pem = certs[header.kid]; }
  if (!pem) throw authError(401, 'Sesión inválida');

  const ok = crypto.createVerify('RSA-SHA256').update(parts[0] + '.' + parts[1]).verify(pem, b64urlToBuf(parts[2]));
  if (!ok) throw authError(401, 'Sesión inválida');

  if (payload.aud !== projectId || payload.iss !== 'https://securetoken.google.com/' + projectId) throw authError(401, 'Sesión de otro proyecto');
  if (!payload.sub || typeof payload.sub !== 'string') throw authError(401, 'Sesión inválida');
  if (typeof payload.exp !== 'number' || payload.exp <= now) throw authError(401, 'La sesión caducó, vuelve a entrar');
  if (typeof payload.iat !== 'number' || payload.iat > now + 300) throw authError(401, 'Sesión inválida');

  const email = String(payload.email || '').toLowerCase();
  if (!email || admins.indexOf(email) === -1) throw authError(403, 'Esta cuenta no es administradora');
  return { email, uid: payload.sub };
}

function _reset() { certCache = { certs: null, exp: 0 }; }

module.exports = { verifyIdToken, parseAdminEmails, _reset };
