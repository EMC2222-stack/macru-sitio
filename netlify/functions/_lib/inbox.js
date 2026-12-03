'use strict';
/* Lógica del inbox: guardar mensajes entrantes y mandar respuestas.
   Cada conversación es un documento en `mensajes/{wa_|ig_|fb_ + id}` (mismo esquema que los demás contactos)
   y sus mensajes viven en la subcolección `hilo`. */
const fs = require('./firestore');
const graph = require('./graph');
const { waTelefono } = require('./normalize');

const VENTANA_MS = 24 * 60 * 60 * 1000;
const ORIGEN = { whatsapp: 'WhatsApp (API)', instagram: 'Instagram (mensajes directos)', facebook: 'Facebook Messenger' };
const SIN_NOMBRE = { instagram: 'Contacto de Instagram', facebook: 'Contacto de Facebook' };

const preview = (t) => String(t).replace(/\s+/g, ' ').trim().slice(0, 140);
const ms = (d) => (d instanceof Date ? d.getTime() : 0);

/* Guarda un mensaje (de cliente, o eco de uno enviado desde la app del negocio). Idempotente. */
async function processEvent(ev, env) {
  env = env || process.env;
  const ref = 'mensajes/' + ev.contactoId;
  const hiloCol = ref + '/hilo';
  const hiloId = fs.safeId(ev.metaId);

  if (await fs.getDoc(hiloCol + '/' + hiloId)) return { duplicado: true };

  const ts = new Date(ev.ts);
  const cliente = ev.de === 'cliente';
  const cur = await fs.getDoc(ref);
  let nuevo = false;

  if (!cur) {
    let nombre = ev.nombre, usuario = ev.usuario || '';
    if (!nombre && ev.canal !== 'whatsapp' && cliente) {
      const p = await graph.getProfile(ev.canal, ev.externoId, env);
      if (p) { nombre = p.nombre; usuario = p.usuario || ''; }
    }
    const tel = ev.canal === 'whatsapp' ? waTelefono(ev.externoId) : '';
    const r = await fs.createDoc('mensajes', ev.contactoId, {
      canal: ev.canal,
      nombre: nombre || tel || SIN_NOMBRE[ev.canal] || 'Contacto',
      telefono: tel,
      email: '',
      servicio: '',
      mensaje: ev.texto,
      estado: cliente ? 'nuevo' : 'en_proceso',
      leido: !cliente,
      creado: ts,
      origen: ORIGEN[ev.canal],
      conversacion: true,
      externoId: ev.externoId,
      usuario,
      actualizado: ts,
      ultimoMensaje: preview(ev.texto),
      ultimoDe: ev.de,
      ultimoEntrante: cliente ? ts : null
    });
    nuevo = r.created;
  }

  if (cur || !nuevo) {
    // Contacto existente (o creado en paralelo por otro aviso): solo se actualiza la actividad.
    const d = (cur && cur.data) || {};
    const upd = {};
    if (ms(ts) >= ms(d.actualizado)) {
      upd.actualizado = ts;
      upd.ultimoMensaje = preview(ev.texto);
      upd.ultimoDe = ev.de;
    }
    if (cliente) {
      if (ms(ts) >= ms(d.ultimoEntrante)) upd.ultimoEntrante = ts;
      upd.leido = false;
      if (d.estado === 'cerrado') upd.estado = 'nuevo';
      if (ev.nombre && (!d.nombre || d.nombre === d.telefono || d.nombre === SIN_NOMBRE[ev.canal])) upd.nombre = ev.nombre;
    }
    if (Object.keys(upd).length) await fs.mergeDoc(ref, upd);
  }

  await fs.createDoc(hiloCol, hiloId, { de: ev.de, texto: ev.texto, ts, tipo: ev.tipo, metaId: ev.metaId });
  return { duplicado: false, nuevo };
}

function err(status, code, mensaje) { const e = new Error(mensaje); e.status = status; e.code = code; return e; }

/* Manda una respuesta desde el panel y la guarda en el hilo. */
async function sendReply(req, env) {
  env = env || process.env;
  const id = String(req.id || '');
  const texto = String(req.texto == null ? '' : req.texto).trim();
  if (!/^(wa|ig|fb)_[A-Za-z0-9_-]+$/.test(id)) throw err(400, 'solicitud', 'Esta conversación no es de WhatsApp, Instagram ni Facebook.');
  if (!texto) throw err(400, 'solicitud', 'Escribe un mensaje antes de enviar.');

  const cur = await fs.getDoc('mensajes/' + id);
  if (!cur || !cur.data.conversacion || !cur.data.externoId) throw err(404, 'no_existe', 'No encontré esta conversación.');
  const d = cur.data;
  const canal = d.canal;

  const largo = graph.validarTexto(canal, texto);
  if (largo) throw err(400, 'largo', largo);

  const ultimo = ms(d.ultimoEntrante);
  if (!ultimo || Date.now() - ultimo > VENTANA_MS) {
    throw err(409, 'ventana', 'Pasaron más de 24 horas desde el último mensaje del cliente, así que Meta ya no permite responder aquí. Contesta por llamada o espera a que escriba de nuevo.');
  }

  const metaId = await graph.sendText(canal, d.externoId, texto, env);

  const ts = new Date();
  let guardado = true;
  try {
    await fs.createDoc('mensajes/' + id + '/hilo', fs.safeId(metaId), { de: 'negocio', texto, ts, tipo: 'text', metaId, enviadoPor: String(req.email || '') });
    const upd = { actualizado: ts, ultimoMensaje: preview(texto), ultimoDe: 'negocio', leido: true };
    if (d.estado === 'nuevo') upd.estado = 'en_proceso';
    await fs.mergeDoc('mensajes/' + id, upd);
  } catch (e) {
    guardado = false;   // el mensaje ya salió; solo falló guardarlo en el panel
  }
  return { ok: true, metaId, guardado };
}

module.exports = { processEvent, sendReply, VENTANA_MS };
