'use strict';
/* Cliente mínimo de Firestore por REST con cuenta de servicio (sin dependencias).
   Las cuentas de servicio se saltan las reglas de seguridad: por eso solo se usa desde las funciones. */
const crypto = require('crypto');

let saCache = { raw: null, sa: null };
let tokenCache = { key: null, token: null, exp: 0 };

function cfgError(msg) { const e = new Error(msg); e.status = 500; e.code = 'config'; return e; }

function loadServiceAccount(raw) {
  raw = raw === undefined ? process.env.FIREBASE_SERVICE_ACCOUNT : raw;
  if (!raw) {
    // Alternativa más corta (por si Netlify limita el tamaño de las variables): tres variables separadas.
    const e = process.env;
    if (e.FIREBASE_PROJECT_ID && e.FIREBASE_CLIENT_EMAIL && e.FIREBASE_PRIVATE_KEY) {
      raw = JSON.stringify({ project_id: e.FIREBASE_PROJECT_ID, client_email: e.FIREBASE_CLIENT_EMAIL, private_key: e.FIREBASE_PRIVATE_KEY });
    } else {
      throw cfgError('Falta la variable FIREBASE_SERVICE_ACCOUNT (o bien FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY)');
    }
  }
  if (saCache.raw === raw) return saCache.sa;
  let txt = String(raw).trim();
  if (txt[0] !== '{') txt = Buffer.from(txt, 'base64').toString('utf8');
  let sa;
  try { sa = JSON.parse(txt); } catch (e) { throw cfgError('FIREBASE_SERVICE_ACCOUNT no es un JSON válido (ni base64 de un JSON)'); }
  if (!sa.client_email || !sa.private_key || !sa.project_id) throw cfgError('FIREBASE_SERVICE_ACCOUNT incompleto: faltan client_email, private_key o project_id');
  sa.private_key = String(sa.private_key).replace(/\\n/g, '\n');
  saCache = { raw, sa };
  return sa;
}

function projectId() { return loadServiceAccount().project_id; }

const b64url = (b) => Buffer.from(b).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

async function getAccessToken() {
  const sa = loadServiceAccount();
  const now = Math.floor(Date.now() / 1000);
  if (tokenCache.key === sa.client_email && tokenCache.exp - 60 > now) return tokenCache.token;
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  }));
  const unsigned = head + '.' + claims;
  const sig = b64url(crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key));
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + unsigned + '.' + sig
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    const e = new Error('Google rechazó la cuenta de servicio: ' + (j.error_description || j.error || r.status));
    e.status = 500; e.code = 'config';
    throw e;
  }
  tokenCache = { key: sa.client_email, token: j.access_token, exp: now + (Number(j.expires_in) || 3600) };
  return j.access_token;
}

/* ---------- Conversión de valores ---------- */
function enc(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  if (typeof v === 'object') return { mapValue: { fields: encFields(v) } };
  throw new Error('Valor no soportado en Firestore: ' + typeof v);
}
function encFields(o) {
  const f = {};
  for (const k of Object.keys(o)) { if (o[k] !== undefined) f[k] = enc(o[k]); }
  return f;
}
function dec(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return new Date(v.timestampValue);
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
  if ('mapValue' in v) return decFields(v.mapValue.fields || {});
  return null;
}
function decFields(f) {
  const o = {};
  for (const k of Object.keys(f || {})) o[k] = dec(f[k]);
  return o;
}

/* ---------- Ids ---------- */
function safeId(s) {
  s = String(s).replace(/[^A-Za-z0-9_-]/g, '_');
  if (s.length > 150) s = s.slice(0, 100) + '_' + crypto.createHash('sha1').update(s).digest('hex').slice(0, 20);
  return s;
}

/* ---------- Llamadas ---------- */
function base() { return 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(projectId()) + '/databases/(default)/documents'; }
const seg = (p) => String(p).split('/').map(encodeURIComponent).join('/');

async function call(method, url, body) {
  const token = await getAccessToken();
  const r = await fetch(url, {
    method,
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const txt = await r.text();
  let j = null;
  try { j = txt ? JSON.parse(txt) : null; } catch (e) { /* respuesta no JSON */ }
  return { status: r.status, ok: r.ok, json: j, text: txt };
}

function fail(what, res) {
  const msg = res.json && res.json.error && res.json.error.message || res.text || res.status;
  const e = new Error('Firestore (' + what + '): ' + res.status + ' ' + msg);
  e.status = 502; e.code = 'firestore';
  return e;
}

function toDoc(j) {
  const name = j.name || '';
  return { id: name.split('/').pop(), data: decFields(j.fields), updateTime: j.updateTime };
}

async function getDoc(path) {
  const res = await call('GET', base() + '/' + seg(path));
  if (res.status === 404) return null;
  if (!res.ok) throw fail('leer ' + path, res);
  return toDoc(res.json);
}

/* Crea un documento con id fijo. Devuelve { created:false } si ya existía. */
async function createDoc(collectionPath, id, data) {
  const res = await call('POST', base() + '/' + seg(collectionPath) + '?documentId=' + encodeURIComponent(id), { fields: encFields(data) });
  if (res.status === 409) return { created: false };
  if (!res.ok) throw fail('crear ' + collectionPath + '/' + id, res);
  return { created: true };
}

/* Actualiza solo los campos dados (crea el documento si no existe). */
async function mergeDoc(path, data) {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  keys.forEach((k) => { if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new Error('Nombre de campo inválido: ' + k); });
  const mask = keys.map((k) => 'updateMask.fieldPaths=' + k).join('&');
  const res = await call('PATCH', base() + '/' + seg(path) + '?' + mask, { fields: encFields(data) });
  if (!res.ok) throw fail('actualizar ' + path, res);
  return true;
}

function _reset() { saCache = { raw: null, sa: null }; tokenCache = { key: null, token: null, exp: 0 }; }

module.exports = { loadServiceAccount, projectId, getAccessToken, enc, dec, encFields, decFields, safeId, getDoc, createDoc, mergeDoc, _reset };
