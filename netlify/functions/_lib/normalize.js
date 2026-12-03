'use strict';
/* Convierte los webhooks de Meta (WhatsApp, Instagram, Messenger) en eventos simples:
   { canal, contactoId, externoId, de:'cliente'|'negocio', texto, tipo, metaId, ts(ms), nombre, usuario } */

const PREFIX = { whatsapp: 'wa_', instagram: 'ig_', facebook: 'fb_' };

const ETIQUETA = {
  image: '[Imagen]', video: '[Video]', audio: '[Audio]', voice: '[Nota de voz]', document: '[Documento]', file: '[Archivo]',
  sticker: '[Sticker]', location: '[Ubicación]', contacts: '[Contacto]', share: '[Publicación compartida]', story_mention: '[Mención en historia]',
  reel: '[Reel]', ig_reel: '[Reel]', fallback: '[Enlace]', template: '[Mensaje]', unsupported: '[Mensaje no compatible]'
};

function clip(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) : s; }

/* "5217225126855" → "+527225126855" (formato igual al del formulario) */
function waTelefono(digits) {
  digits = String(digits).replace(/\D/g, '');
  if (/^521\d{10}$/.test(digits)) digits = '52' + digits.slice(3);
  return '+' + digits;
}

function fromWhatsApp(body, env) {
  const out = [];
  for (const entry of body.entry || []) {
    for (const ch of entry.changes || []) {
      if (ch.field && ch.field !== 'messages') continue;
      const v = ch.value || {};
      if (env && env.WHATSAPP_PHONE_NUMBER_ID && v.metadata && v.metadata.phone_number_id && v.metadata.phone_number_id !== env.WHATSAPP_PHONE_NUMBER_ID) continue;
      const nombres = {};
      for (const c of v.contacts || []) { if (c.wa_id) nombres[c.wa_id] = c.profile && c.profile.name || ''; }
      for (const m of v.messages || []) {
        if (!m.from || !m.id) continue;
        const tipo = m.type || 'unsupported';
        if (tipo === 'reaction' || tipo === 'system') continue;
        let texto = '';
        if (tipo === 'text') texto = m.text && m.text.body || '';
        else if (tipo === 'button') texto = m.button && (m.button.text || m.button.payload) || '';
        else if (tipo === 'interactive') {
          const i = m.interactive || {};
          texto = (i.button_reply && i.button_reply.title) || (i.list_reply && i.list_reply.title) || '';
        } else if (tipo === 'location') {
          const l = m.location || {};
          texto = '[Ubicación] ' + [l.name, l.address].filter(Boolean).join(' · ') + (l.latitude != null ? ' (' + l.latitude + ', ' + l.longitude + ')' : '');
        } else {
          const media = m[tipo] || {};
          texto = (ETIQUETA[tipo] || '[Archivo adjunto]') + (media.caption ? ' ' + media.caption : '');
        }
        if (!texto) texto = ETIQUETA[tipo] || '[Mensaje]';
        const ts = Number(m.timestamp) * 1000 || Date.now();
        out.push({
          canal: 'whatsapp', contactoId: PREFIX.whatsapp + String(m.from).replace(/\D/g, ''), externoId: String(m.from).replace(/\D/g, ''),
          de: 'cliente', texto: clip(texto, 4096), tipo, metaId: m.id, ts, nombre: clip(nombres[m.from] || '', 100), usuario: ''
        });
      }
    }
  }
  return out;
}

function fromMessaging(body, canal) {
  const out = [];
  for (const entry of body.entry || []) {
    for (const ev of entry.messaging || []) {
      const m = ev.message;
      if (!m || !m.mid) continue;               // lecturas, entregas, etc.
      if (m.is_deleted) continue;
      const eco = !!m.is_echo || (ev.sender && entry.id && ev.sender.id === entry.id);
      const otro = eco ? ev.recipient && ev.recipient.id : ev.sender && ev.sender.id;
      if (!otro) continue;
      let texto = m.text || '';
      let tipo = 'text';
      if (!texto && Array.isArray(m.attachments) && m.attachments.length) {
        tipo = m.attachments[0].type || 'file';
        texto = m.attachments.map((a) => ETIQUETA[a.type] || '[Archivo adjunto]').join(' ');
      }
      if (!texto) { texto = '[Mensaje]'; tipo = 'unsupported'; }
      out.push({
        canal, contactoId: PREFIX[canal] + String(otro).replace(/[^A-Za-z0-9]/g, ''), externoId: String(otro),
        de: eco ? 'negocio' : 'cliente', texto: clip(texto, 2000), tipo, metaId: m.mid, ts: Number(ev.timestamp) || Date.now(), nombre: '', usuario: ''
      });
    }
  }
  return out;
}

function extractEvents(body, env) {
  if (!body || typeof body !== 'object') return [];
  if (body.object === 'whatsapp_business_account') return fromWhatsApp(body, env);
  if (body.object === 'instagram') return fromMessaging(body, 'instagram');
  if (body.object === 'page') return fromMessaging(body, 'facebook');
  return [];
}

module.exports = { extractEvents, waTelefono, PREFIX };
