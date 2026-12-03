'use strict';
/* Pruebas de las funciones de Netlify con Google, Firestore y Meta simulados (no usan internet).
   Ejecutar:  node --test        (Node 18 o superior; si hay openssl, también prueba certificados x509 reales) */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const FN = path.join(__dirname, '..', 'netlify', 'functions');
const firestore = require(FN + '/_lib/firestore.js');
const authLib = require(FN + '/_lib/auth.js');
const { extractEvents } = require(FN + '/_lib/normalize.js');
const graphLib = require(FN + '/_lib/graph.js');
const webhook = require(FN + '/meta-webhook.js').handler;
const send = require(FN + '/meta-send.js').handler;

/* ───────── Claves de prueba ───────── */
const PROJECT = 'macru-test';
const ADMIN = 'cliente@macru.mx';
const saKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = {
  client_email: 'svc@macru-test.iam.gserviceaccount.com', project_id: PROJECT,
  private_key: saKey.privateKey.export({ type: 'pkcs8', format: 'pem' })
};
const googleKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'kid-1';
let CERT_PEM;      // certificado x509 si hay openssl; si no, la llave pública
try {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'macru-cert-'));
  fs.writeFileSync(path.join(dir, 'k.pem'), googleKey.privateKey.export({ type: 'pkcs8', format: 'pem' }));
  execFileSync('openssl', ['req', '-new', '-x509', '-key', path.join(dir, 'k.pem'), '-subj', '/CN=test', '-days', '2', '-out', path.join(dir, 'c.pem')], { stdio: 'ignore' });
  CERT_PEM = fs.readFileSync(path.join(dir, 'c.pem'), 'utf8');
} catch (e) { CERT_PEM = googleKey.publicKey.export({ type: 'spki', format: 'pem' }); }

const b64u = (b) => Buffer.from(b).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
function idToken(over, key) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Object.assign({ aud: PROJECT, iss: 'https://securetoken.google.com/' + PROJECT, sub: 'uid1', iat: now - 10, exp: now + 3000, email: ADMIN }, over || {});
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: KID }));
  const body = b64u(JSON.stringify(payload));
  const sig = b64u(crypto.createSign('RSA-SHA256').update(head + '.' + body).sign((key || googleKey).privateKey));
  return head + '.' + body + '.' + sig;
}

/* ───────── Servicios simulados ───────── */
let DB, GRAPH_CALLS, GRAPH_REPLY, FS_FAIL, TOKEN_CALLS;
function reset() {
  DB = new Map(); GRAPH_CALLS = []; GRAPH_REPLY = null; FS_FAIL = 0; TOKEN_CALLS = 0;
  firestore._reset(); authLib._reset();
  Object.assign(process.env, {
    FIREBASE_SERVICE_ACCOUNT: JSON.stringify(SA), ADMIN_EMAILS: ' Cliente@Macru.mx , otro@x.com',
    META_APP_SECRET: 'secreto', META_VERIFY_TOKEN: 'verifica', WHATSAPP_TOKEN: 'wa-token', WHATSAPP_PHONE_NUMBER_ID: '111222',
    PAGE_ACCESS_TOKEN: 'page-token'
  });
  delete process.env.META_GRAPH_VERSION;
}

const jsonRes = (status, obj, headers) => ({ ok: status < 400, status, headers: { get: (k) => (headers || {})[k.toLowerCase()] || null }, text: async () => JSON.stringify(obj), json: async () => obj });

function fsDoc(p) { return { name: 'projects/' + PROJECT + '/databases/(default)/documents/' + p, fields: DB.get(p).fields, updateTime: '2026-01-01T00:00:00Z' }; }

async function fakeFetch(url, opts) {
  opts = opts || {};
  const u = new URL(url);
  if (u.host === 'oauth2.googleapis.com') {
    TOKEN_CALLS++;
    const assertion = /assertion=([^&]+)/.exec(opts.body)[1];
    const [h, c, s] = assertion.split('.');
    const claims = JSON.parse(Buffer.from(c, 'base64').toString());
    const ok = crypto.createVerify('RSA-SHA256').update(h + '.' + c).verify(saKey.publicKey, Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
    if (!ok || claims.iss !== SA.client_email || claims.scope !== 'https://www.googleapis.com/auth/datastore' || claims.aud !== 'https://oauth2.googleapis.com/token') return jsonRes(400, { error: 'invalid_grant', error_description: 'JWT mal formado' });
    return jsonRes(200, { access_token: 'tok-' + TOKEN_CALLS, expires_in: 3600 });
  }
  if (u.host === 'www.googleapis.com' && u.pathname.includes('securetoken')) return jsonRes(200, { [KID]: CERT_PEM }, { 'cache-control': 'public, max-age=3600' });
  if (u.host === 'firestore.googleapis.com') {
    if (!/^Bearer tok-/.test(opts.headers.authorization)) return jsonRes(401, { error: { message: 'sin token' } });
    if (FS_FAIL > 0) { FS_FAIL--; return jsonRes(503, { error: { message: 'no disponible' } }); }
    const prefix = '/v1/projects/' + PROJECT + '/databases/(default)/documents/';
    assert.ok(u.pathname.startsWith(prefix), 'ruta de Firestore: ' + u.pathname);
    const p = decodeURIComponent(u.pathname.slice(prefix.length));
    if (opts.method === 'GET') return DB.has(p) ? jsonRes(200, fsDoc(p)) : jsonRes(404, { error: { message: 'no existe' } });
    if (opts.method === 'POST') {
      const full = p + '/' + u.searchParams.get('documentId');
      if (DB.has(full)) return jsonRes(409, { error: { message: 'ya existe' } });
      DB.set(full, { fields: JSON.parse(opts.body).fields }); return jsonRes(200, fsDoc(full));
    }
    if (opts.method === 'PATCH') {
      const mask = u.searchParams.getAll('updateMask.fieldPaths');
      const incoming = JSON.parse(opts.body).fields;
      const cur = DB.get(p) ? Object.assign({}, DB.get(p).fields) : {};
      mask.forEach((k) => { if (k in incoming) cur[k] = incoming[k]; else delete cur[k]; });
      DB.set(p, { fields: cur }); return jsonRes(200, fsDoc(p));
    }
  }
  if (u.host === 'graph.facebook.com') {
    const call = { url, method: opts.method || 'GET', headers: opts.headers, body: opts.body ? JSON.parse(opts.body) : null };
    GRAPH_CALLS.push(call);
    if (GRAPH_REPLY) return GRAPH_REPLY(call);
    if (call.method === 'POST' && u.pathname.endsWith('/111222/messages')) return jsonRes(200, { messages: [{ id: 'wamid.OUT' + GRAPH_CALLS.length }] });
    if (call.method === 'POST' && u.pathname.endsWith('/me/messages')) return jsonRes(200, { recipient_id: call.body.recipient.id, message_id: 'mid.OUT' + GRAPH_CALLS.length });
    if (call.method === 'GET') return jsonRes(200, { name: 'Daniela Vega', username: 'daniela.vega' });
  }
  throw new Error('Llamada no simulada: ' + url);
}
const realFetch = globalThis.fetch;
test.before(() => { globalThis.fetch = fakeFetch; });
test.after(() => { globalThis.fetch = realFetch; });
test.beforeEach(reset);

/* Lee un documento de la base simulada ya decodificado */
const read = (p) => (DB.has(p) ? firestore.decFields(DB.get(p).fields) : null);
const hiloOf = (id) => [...DB.keys()].filter((k) => k.startsWith('mensajes/' + id + '/hilo/'));

/* ───────── Payloads de Meta ───────── */
const T0 = 1767225600;   // 2026-01-01T00:00:00Z
const waBody = (msgs, extra) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'WABA', changes: [{ field: 'messages', value: Object.assign({
    messaging_product: 'whatsapp', metadata: { display_phone_number: '527225126855', phone_number_id: '111222' },
    contacts: [{ profile: { name: 'Roberto Salinas' }, wa_id: '5217225550102' }], messages: msgs
  }, extra || {}) }] }]
});
const waText = (id, text, ts) => ({ from: '5217225550102', id, timestamp: String(ts || T0), type: 'text', text: { body: text } });
const igBody = (m) => ({ object: 'instagram', entry: [{ id: 'IGBIZ', time: 1, messaging: [m] }] });
const fbBody = (m) => ({ object: 'page', entry: [{ id: 'PAGE1', time: 1, messaging: [m] }] });

function post(body, opts) {
  opts = opts || {};
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const sig = 'sha256=' + crypto.createHmac('sha256', opts.secret || 'secreto').update(raw).digest('hex');
  const headers = opts.noSig ? {} : { 'X-Hub-Signature-256': opts.sig || sig };
  return webhook({ httpMethod: 'POST', headers, body: opts.b64 ? Buffer.from(raw).toString('base64') : raw, isBase64Encoded: !!opts.b64 });
}

/* ═════════ normalize ═════════ */
test('normalize: mensaje de texto de WhatsApp', () => {
  const ev = extractEvents(waBody([waText('wamid.A', 'Hola MACRU')]));
  assert.equal(ev.length, 1);
  assert.deepEqual({ canal: ev[0].canal, id: ev[0].contactoId, de: ev[0].de, texto: ev[0].texto, nombre: ev[0].nombre, ts: ev[0].ts },
    { canal: 'whatsapp', id: 'wa_5217225550102', de: 'cliente', texto: 'Hola MACRU', nombre: 'Roberto Salinas', ts: T0 * 1000 });
});
test('normalize: imágenes, ubicación, reacciones y estados', () => {
  const ev = extractEvents(waBody([
    { from: '5217225550102', id: 'w1', timestamp: String(T0), type: 'image', image: { caption: 'así está el piso', id: 'x' } },
    { from: '5217225550102', id: 'w2', timestamp: String(T0), type: 'reaction', reaction: { emoji: '👍' } },
    { from: '5217225550102', id: 'w3', timestamp: String(T0), type: 'location', location: { latitude: 19.25, longitude: -99.6, name: 'Obra' } },
    { from: '5217225550102', id: 'w4', timestamp: String(T0), type: 'interactive', interactive: { button_reply: { title: 'Cotizar' } } }
  ], { statuses: [{ id: 'x', status: 'delivered' }] }));
  assert.deepEqual(ev.map((e) => e.metaId), ['w1', 'w3', 'w4']);
  assert.equal(ev[0].texto, '[Imagen] así está el piso');
  assert.match(ev[1].texto, /^\[Ubicación\] Obra/);
  assert.equal(ev[2].texto, 'Cotizar');
});
test('normalize: ignora otro número de WhatsApp de la misma app', () => {
  assert.equal(extractEvents(waBody([waText('w1', 'x')]), { WHATSAPP_PHONE_NUMBER_ID: '999' }).length, 0);
  assert.equal(extractEvents(waBody([waText('w1', 'x')]), { WHATSAPP_PHONE_NUMBER_ID: '111222' }).length, 1);
});
test('normalize: Instagram, eco y Facebook', () => {
  const ig = extractEvents(igBody({ sender: { id: 'U1' }, recipient: { id: 'IGBIZ' }, timestamp: 1767225600000, message: { mid: 'm1', text: 'Hola' } }))[0];
  assert.deepEqual([ig.canal, ig.contactoId, ig.de], ['instagram', 'ig_U1', 'cliente']);
  const eco = extractEvents(igBody({ sender: { id: 'IGBIZ' }, recipient: { id: 'U1' }, timestamp: 1767225600000, message: { mid: 'm2', text: 'Respuesta', is_echo: true } }))[0];
  assert.deepEqual([eco.contactoId, eco.de], ['ig_U1', 'negocio']);
  const fb = extractEvents(fbBody({ sender: { id: 'P9' }, recipient: { id: 'PAGE1' }, timestamp: 1767225600000, message: { mid: 'm3', attachments: [{ type: 'image' }] } }))[0];
  assert.deepEqual([fb.canal, fb.contactoId, fb.texto], ['facebook', 'fb_P9', '[Imagen]']);
  assert.equal(extractEvents(fbBody({ sender: { id: 'P9' }, recipient: { id: 'PAGE1' }, timestamp: 1, read: { watermark: 1 } })).length, 0);
  assert.equal(extractEvents({ object: 'otra_cosa' }).length, 0);
});

/* ═════════ firestore (conversión y cuenta de servicio) ═════════ */
test('firestore: conversión de valores ida y vuelta', () => {
  const o = { a: 'x', b: 3, c: 2.5, d: true, e: null, f: new Date('2026-01-01T00:00:00Z'), g: [1, 'dos'], h: { i: 1 } };
  const back = firestore.decFields(firestore.encFields(o));
  assert.deepEqual(back, o);
});
test('firestore: ids seguros y acepta cuenta de servicio en base64', () => {
  assert.equal(firestore.safeId('wamid.HBg/M+=='), 'wamid_HBg_M___');
  assert.ok(firestore.safeId('x'.repeat(400)).length <= 150);
  process.env.FIREBASE_SERVICE_ACCOUNT = Buffer.from(JSON.stringify(SA)).toString('base64');
  assert.equal(firestore.loadServiceAccount().project_id, PROJECT);
  assert.throws(() => firestore.loadServiceAccount('{"x":1}'), /incompleto/);
});

test('firestore: cuenta de servicio en tres variables separadas (con \\n literales)', async () => {
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  Object.assign(process.env, { FIREBASE_PROJECT_ID: PROJECT, FIREBASE_CLIENT_EMAIL: SA.client_email, FIREBASE_PRIVATE_KEY: SA.private_key.replace(/\n/g, '\\n') });
  try {
    firestore._reset();
    assert.equal(firestore.projectId(), PROJECT);
    assert.equal(await firestore.getAccessToken(), 'tok-1');   // el JWT se firmó bien con la llave reconstruida
  } finally { delete process.env.FIREBASE_PROJECT_ID; delete process.env.FIREBASE_CLIENT_EMAIL; delete process.env.FIREBASE_PRIVATE_KEY; }
});

/* ═════════ webhook ═════════ */
test('webhook GET: verificación de Meta', async () => {
  const ok = await webhook({ httpMethod: 'GET', queryStringParameters: { 'hub.mode': 'subscribe', 'hub.verify_token': 'verifica', 'hub.challenge': '12345' } });
  assert.equal(ok.statusCode, 200); assert.equal(ok.body, '12345');
  const mal = await webhook({ httpMethod: 'GET', queryStringParameters: { 'hub.mode': 'subscribe', 'hub.verify_token': 'otro', 'hub.challenge': '1' } });
  assert.equal(mal.statusCode, 403);
  delete process.env.META_VERIFY_TOKEN;
  assert.equal((await webhook({ httpMethod: 'GET', queryStringParameters: { 'hub.mode': 'subscribe', 'hub.verify_token': '', 'hub.challenge': '1' } })).statusCode, 403);
});
test('webhook POST: rechaza firma mala, ausente o sin secreto configurado', async () => {
  const body = waBody([waText('w1', 'hola')]);
  assert.equal((await post(body, { secret: 'incorrecto' })).statusCode, 401);
  assert.equal((await post(body, { noSig: true })).statusCode, 401);
  assert.equal((await post(body, { sig: 'sha256=abc' })).statusCode, 401);
  assert.equal(DB.size, 0);
  delete process.env.META_APP_SECRET;
  assert.equal((await post(body)).statusCode, 500);
  assert.equal(DB.size, 0);
});
test('webhook POST: primer mensaje de WhatsApp crea contacto con el esquema del panel y su hilo', async () => {
  const r = await post(waBody([waText('wamid.A1', 'Hola, quiero cotizar una escalera', T0)]));
  assert.equal(r.statusCode, 200);
  const c = read('mensajes/wa_5217225550102');
  assert.equal(c.canal, 'whatsapp'); assert.equal(c.nombre, 'Roberto Salinas'); assert.equal(c.telefono, '+527225550102');
  assert.equal(c.estado, 'nuevo'); assert.equal(c.leido, false); assert.equal(c.conversacion, true);
  assert.equal(c.mensaje, 'Hola, quiero cotizar una escalera'); assert.equal(c.ultimoDe, 'cliente');
  assert.equal(c.creado.getTime(), T0 * 1000); assert.equal(c.ultimoEntrante.getTime(), T0 * 1000);
  const h = read('mensajes/wa_5217225550102/hilo/wamid_A1');
  assert.deepEqual([h.de, h.texto, h.tipo], ['cliente', 'Hola, quiero cotizar una escalera', 'text']);
  assert.equal(TOKEN_CALLS, 1);
});
test('webhook POST: cuerpo en base64 y reutiliza el token de Google', async () => {
  await post(waBody([waText('w1', 'uno')]), { b64: true });
  await post(waBody([waText('w2', 'dos', T0 + 5)]), { b64: true });
  assert.equal(hiloOf('wa_5217225550102').length, 2);
  assert.equal(TOKEN_CALLS, 1);
});
test('webhook POST: reenvío del mismo mensaje no duplica ni vuelve a marcar no leído', async () => {
  const body = waBody([waText('wamid.D', 'hola', T0)]);
  await post(body);
  DB.get('mensajes/wa_5217225550102').fields.leido = firestore.enc(true);   // el administrador ya lo leyó
  const r = await post(body);
  assert.equal(JSON.parse(r.body).duplicados, 1);
  assert.equal(hiloOf('wa_5217225550102').length, 1);
  assert.equal(read('mensajes/wa_5217225550102').leido, true);
});
test('webhook POST: mensajes siguientes actualizan la conversación; un cerrado se reabre', async () => {
  await post(waBody([waText('w1', 'primero', T0)]));
  DB.get('mensajes/wa_5217225550102').fields.estado = firestore.enc('cerrado');
  DB.get('mensajes/wa_5217225550102').fields.leido = firestore.enc(true);
  await post(waBody([waText('w2', 'segundo', T0 + 3600)]));
  const c = read('mensajes/wa_5217225550102');
  assert.equal(c.mensaje, 'primero'); assert.equal(c.ultimoMensaje, 'segundo');
  assert.equal(c.estado, 'nuevo'); assert.equal(c.leido, false);
  assert.equal(c.ultimoEntrante.getTime(), (T0 + 3600) * 1000); assert.equal(c.creado.getTime(), T0 * 1000);
});
test('webhook POST: un mensaje viejo que llega tarde no pisa el último', async () => {
  await post(waBody([waText('w2', 'reciente', T0 + 600)]));
  await post(waBody([waText('w1', 'antiguo', T0)]));
  const c = read('mensajes/wa_5217225550102');
  assert.equal(c.ultimoMensaje, 'reciente'); assert.equal(c.ultimoEntrante.getTime(), (T0 + 600) * 1000);
  assert.equal(hiloOf('wa_5217225550102').length, 2);
});
test('webhook POST: Instagram trae el nombre desde Graph', async () => {
  const r = await post(igBody({ sender: { id: 'U1' }, recipient: { id: 'IGBIZ' }, timestamp: T0 * 1000, message: { mid: 'mid.1', text: 'Hola, ¿hacen cocinas?' } }));
  assert.equal(r.statusCode, 200);
  const c = read('mensajes/ig_U1');
  assert.deepEqual([c.canal, c.nombre, c.usuario, c.telefono, c.origen], ['instagram', 'Daniela Vega', 'daniela.vega', '', 'Instagram (mensajes directos)']);
  const g = GRAPH_CALLS[0];
  assert.match(g.url, /\/v23\.0\/U1\?fields=name,username/); assert.equal(g.headers.authorization, 'Bearer page-token');
});
test('webhook POST: si Graph falla, igual guarda con nombre genérico', async () => {
  GRAPH_REPLY = () => jsonRes(400, { error: { message: 'x', code: 100 } });
  await post(fbBody({ sender: { id: 'P9' }, recipient: { id: 'PAGE1' }, timestamp: T0 * 1000, message: { mid: 'mid.f', text: 'Buenas' } }));
  assert.equal(read('mensajes/fb_P9').nombre, 'Contacto de Facebook');
});
test('webhook POST: eco de un mensaje enviado desde la app no marca no leído', async () => {
  await post(igBody({ sender: { id: 'U1' }, recipient: { id: 'IGBIZ' }, timestamp: T0 * 1000, message: { mid: 'mid.1', text: 'Hola' } }));
  DB.get('mensajes/ig_U1').fields.leido = firestore.enc(true);
  await post(igBody({ sender: { id: 'IGBIZ' }, recipient: { id: 'U1' }, timestamp: (T0 + 60) * 1000, message: { mid: 'mid.2', text: 'Hola, con gusto', is_echo: true } }));
  const c = read('mensajes/ig_U1');
  assert.equal(c.leido, true); assert.equal(c.ultimoDe, 'negocio'); assert.equal(c.ultimoMensaje, 'Hola, con gusto');
  assert.equal(c.ultimoEntrante.getTime(), T0 * 1000);
});
test('webhook POST: si Firestore falla responde 500 y el reintento de Meta funciona', async () => {
  const body = waBody([waText('w1', 'hola', T0)]);
  FS_FAIL = 1;
  const r1 = await post(body);
  assert.equal(r1.statusCode, 500);
  const r2 = await post(body);
  assert.equal(r2.statusCode, 200);
  assert.equal(hiloOf('wa_5217225550102').length, 1);
  assert.equal(read('mensajes/wa_5217225550102').ultimoMensaje, 'hola');
});
test('webhook: JSON roto y método no permitido', async () => {
  assert.equal((await post('no es json')).statusCode, 400);
  assert.equal((await webhook({ httpMethod: 'PUT', headers: {} })).statusCode, 405);
});

/* ═════════ auth (ID token de Firebase) ═════════ */
const verify = (t) => authLib.verifyIdToken(t, { projectId: PROJECT, adminEmails: authLib.parseAdminEmails(process.env.ADMIN_EMAILS) });
test('auth: acepta token válido de administrador (correo sin importar mayúsculas)', async () => {
  const u = await verify(idToken({ email: 'CLIENTE@macru.mx' }));
  assert.equal(u.email, 'cliente@macru.mx');
});
test('auth: rechaza token vencido, de otro proyecto, sin firma válida, no admin o basura', async () => {
  const now = Math.floor(Date.now() / 1000);
  await assert.rejects(verify(idToken({ exp: now - 5 })), { status: 401 });
  await assert.rejects(verify(idToken({ aud: 'otro' })), { status: 401 });
  await assert.rejects(verify(idToken({ iss: 'https://securetoken.google.com/otro' })), { status: 401 });
  await assert.rejects(verify(idToken({}, crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }))), { status: 401 });
  await assert.rejects(verify(idToken({ email: 'intruso@x.com' })), { status: 403 });
  await assert.rejects(verify(idToken({ email: undefined })), { status: 403 });
  await assert.rejects(verify('abc.def.ghi'), { status: 401 });
  await assert.rejects(verify(''), { status: 401 });
  const parts = idToken().split('.');
  await assert.rejects(verify(parts[0] + '.' + b64u(JSON.stringify({ aud: PROJECT, email: ADMIN, exp: 9e9 })) + '.' + parts[2]), { status: 401 });
});

/* ═════════ meta-send ═════════ */
async function seedConv(id, over) {
  const base = { canal: 'whatsapp', nombre: 'Roberto', telefono: '+527225550102', email: '', servicio: '', mensaje: 'hola', estado: 'nuevo', leido: false,
    creado: new Date(), origen: 'WhatsApp (API)', conversacion: true, externoId: '5217225550102', usuario: '', actualizado: new Date(),
    ultimoMensaje: 'hola', ultimoDe: 'cliente', ultimoEntrante: new Date(Date.now() - 3600e3) };
  DB.set('mensajes/' + id, { fields: firestore.encFields(Object.assign(base, over || {})) });
}
const sendReq = (body, token, extra) => send(Object.assign({ httpMethod: 'POST', headers: token === null ? {} : { Authorization: 'Bearer ' + (token === undefined ? idToken() : token) }, body: JSON.stringify(body) }, extra || {}));
const parse = (r) => JSON.parse(r.body);

test('meta-send: exige sesión de administrador', async () => {
  await seedConv('wa_5217225550102');
  assert.equal((await sendReq({ id: 'wa_5217225550102', texto: 'x' }, null)).statusCode, 401);
  assert.equal((await sendReq({ id: 'wa_5217225550102', texto: 'x' }, idToken({ email: 'intruso@x.com' }))).statusCode, 403);
  assert.equal((await sendReq({ id: 'wa_5217225550102', texto: 'x' }, 'basura')).statusCode, 401);
  assert.equal((await send({ httpMethod: 'GET', headers: {} })).statusCode, 405);
  assert.equal(GRAPH_CALLS.length, 0);
  delete process.env.ADMIN_EMAILS;
  assert.equal((await sendReq({ id: 'wa_5217225550102', texto: 'x' })).statusCode, 500);
});
test('meta-send: responde por WhatsApp, guarda en el hilo y actualiza la conversación', async () => {
  await seedConv('wa_5217225550102');
  const r = await sendReq({ id: 'wa_5217225550102', texto: '  Hola Roberto, con gusto te cotizamos.  ' });
  assert.equal(r.statusCode, 200); assert.equal(parse(r).ok, true);
  const g = GRAPH_CALLS[0];
  assert.match(g.url, /\/v23\.0\/111222\/messages$/); assert.equal(g.headers.authorization, 'Bearer wa-token');
  assert.deepEqual(g.body, { messaging_product: 'whatsapp', recipient_type: 'individual', to: '527225550102', type: 'text', text: { preview_url: false, body: 'Hola Roberto, con gusto te cotizamos.' } });
  const h = read('mensajes/wa_5217225550102/hilo/wamid_OUT1');
  assert.deepEqual([h.de, h.texto, h.enviadoPor], ['negocio', 'Hola Roberto, con gusto te cotizamos.', ADMIN]);
  const c = read('mensajes/wa_5217225550102');
  assert.deepEqual([c.ultimoDe, c.leido, c.estado, c.ultimoMensaje], ['negocio', true, 'en_proceso', 'Hola Roberto, con gusto te cotizamos.']);
});
test('meta-send: fuera de las 24 h no llama a Meta', async () => {
  await seedConv('wa_5217225550102', { ultimoEntrante: new Date(Date.now() - 25 * 3600e3) });
  const r = await sendReq({ id: 'wa_5217225550102', texto: 'hola' });
  assert.equal(r.statusCode, 409); assert.equal(parse(r).error.code, 'ventana'); assert.equal(GRAPH_CALLS.length, 0);
  await seedConv('wa_5217225550102', { ultimoEntrante: null });
  assert.equal((await sendReq({ id: 'wa_5217225550102', texto: 'hola' })).statusCode, 409);
});
test('meta-send: traduce los errores de Meta', async () => {
  await seedConv('wa_5217225550102');
  GRAPH_REPLY = () => jsonRes(401, { error: { message: 'Error validating access token', code: 190 } });
  let r = await sendReq({ id: 'wa_5217225550102', texto: 'hola' });
  assert.equal(r.statusCode, 502); assert.equal(parse(r).error.code, 'token'); assert.match(parse(r).error.mensaje, /token/i);
  GRAPH_REPLY = () => jsonRes(400, { error: { message: 'Re-engagement', code: 131047 } });
  r = await sendReq({ id: 'wa_5217225550102', texto: 'hola' });
  assert.equal(r.statusCode, 409); assert.equal(parse(r).error.code, 'ventana');
  GRAPH_REPLY = () => jsonRes(400, { error: { message: 'allowed list', code: 131030 } });
  assert.equal(parse(await sendReq({ id: 'wa_5217225550102', texto: 'hola' })).error.code, 'prueba');
  assert.equal(hiloOf('wa_5217225550102').length, 0);
  assert.equal(read('mensajes/wa_5217225550102').ultimoDe, 'cliente');
});
test('meta-send: Instagram usa el token de página, valida el largo en bytes', async () => {
  await seedConv('ig_U1', { canal: 'instagram', externoId: 'U1' });
  const r = await sendReq({ id: 'ig_U1', texto: 'Claro, te mandamos fotos' });
  assert.equal(r.statusCode, 200);
  const g = GRAPH_CALLS[0];
  assert.match(g.url, /\/v23\.0\/me\/messages$/); assert.equal(g.headers.authorization, 'Bearer page-token');
  assert.deepEqual(g.body, { recipient: { id: 'U1' }, message: { text: 'Claro, te mandamos fotos' } });
  const largo = await sendReq({ id: 'ig_U1', texto: 'á'.repeat(600) });   // 1200 bytes
  assert.equal(largo.statusCode, 400); assert.equal(parse(largo).error.code, 'largo');
  assert.equal(GRAPH_CALLS.length, 1);
});
test('meta-send: Facebook manda messaging_type RESPONSE', async () => {
  await seedConv('fb_P9', { canal: 'facebook', externoId: 'P9' });
  await sendReq({ id: 'fb_P9', texto: 'Hola' });
  assert.deepEqual(GRAPH_CALLS[0].body, { recipient: { id: 'P9' }, message: { text: 'Hola' }, messaging_type: 'RESPONSE' });
});
test('meta-send: el eco que manda Meta después no duplica el mensaje', async () => {
  await seedConv('ig_U1', { canal: 'instagram', externoId: 'U1' });
  await sendReq({ id: 'ig_U1', texto: 'Hola' });
  assert.equal(hiloOf('ig_U1').length, 1);
  await post(igBody({ sender: { id: 'IGBIZ' }, recipient: { id: 'U1' }, timestamp: Date.now(), message: { mid: 'mid.OUT1', text: 'Hola', is_echo: true } }));
  assert.equal(hiloOf('ig_U1').length, 1);
});
test('meta-send: datos inválidos', async () => {
  await seedConv('wa_5217225550102');
  assert.equal((await sendReq({ id: 'abc', texto: 'x' })).statusCode, 400);
  assert.equal((await sendReq({ id: 'wa_5217225550102', texto: '   ' })).statusCode, 400);
  assert.equal((await sendReq({ id: 'wa_999', texto: 'x' })).statusCode, 404);
  await seedConv('wa_5217225550103', { conversacion: false });
  assert.equal((await sendReq({ id: 'wa_5217225550103', texto: 'x' })).statusCode, 404);
  assert.equal((await send({ httpMethod: 'POST', headers: { authorization: 'Bearer ' + idToken() }, body: '{no json' })).statusCode, 400);
  assert.equal(GRAPH_CALLS.length, 0);
});
test('meta-send: sin cuenta de servicio configurada responde error claro', async () => {
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  const r = await sendReq({ id: 'wa_1', texto: 'x' });
  assert.equal(r.statusCode, 500); assert.match(parse(r).error.mensaje, /FIREBASE_SERVICE_ACCOUNT/);
});
test('meta-send: el mensaje sale aunque falle guardarlo en el panel', async () => {
  await seedConv('wa_5217225550102');
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('firestore.googleapis.com') && opts && opts.method === 'POST') return jsonRes(503, { error: { message: 'caído' } });
    return orig(url, opts);
  };
  try {
    const r = await sendReq({ id: 'wa_5217225550102', texto: 'hola' });
    assert.equal(r.statusCode, 200); assert.equal(parse(r).guardado, false);
  } finally { globalThis.fetch = orig; }
});

test('graph: formato de número mexicano para enviar', () => {
  assert.equal(graphLib.toSendNumber('5217225550102'), '527225550102');
  assert.equal(graphLib.toSendNumber('+52 722 555 0102'), '527225550102');
  assert.equal(graphLib.toSendNumber('14155550100'), '14155550100');
});
