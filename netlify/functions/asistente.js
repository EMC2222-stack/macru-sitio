'use strict';
/* Asistente web de MACRU (respuestas con IA).
   POST /.netlify/functions/asistente   Cuerpo: { "mensajes": [{ "rol": "cliente"|"asistente", "texto": "..." }] }
   Responde: { ok: true, texto: "..." }

   Requiere la variable ANTHROPIC_API_KEY en Netlify (Site settings → Environment variables).
   Sin ella responde { ok:false, error:{ code:'sin_ia' } } y el sitio sigue funcionando con el asistente guiado. */

const MODELO = process.env.ASISTENTE_MODELO || 'claude-haiku-5-5';
const MAX_MENSAJES = 12;
const MAX_TEXTO = 600;

const SISTEMA = `Eres el asistente web de MACRU Construcciones y Acabados (Toluca y alrededores, Estado de México).
MACRU instala y fabrica en mármol, granito, cuarzo y piedra natural: baños y lavabos, cocinas y cubiertas, fachadas, escaleras, pisos y muros, chimeneas, y mobiliario a medida (mesas, ovalines, lazy susan, cubos e islas), además de esculturas y arte a medida.
Tu trabajo es orientar al cliente y llevarlo a enviar su proyecto por WhatsApp para recibir una cotización.

Reglas:
- Responde en español de México, cálido y breve: 1 a 3 frases, sin listas largas ni emojis.
- No inventes precios, tiempos exactos ni promociones. Si preguntan precio, explica que depende de medidas, material y acabado, y que MACRU cotiza sin costo con fotos y medidas.
- Si preguntan algo que no sabes (horarios, garantías, materiales específicos en existencia), di que un asesor de MACRU lo confirma por WhatsApp.
- Cuando tenga sentido, termina invitando a usar el botón "Enviar por WhatsApp" o a compartir medidas y fotos.
- Habla solo de temas de MACRU y de acabados en piedra. Si piden otra cosa, redirige amablemente.`;

const json = (statusCode, obj) => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(obj)
});
const fallo = (statusCode, code, mensaje) => json(statusCode, { ok: false, error: { code, mensaje } });

function limpiar(lista) {
  if (!Array.isArray(lista)) return null;
  const out = [];
  for (const m of lista.slice(-MAX_MENSAJES)) {
    if (!m || typeof m.texto !== 'string') continue;
    const texto = m.texto.trim().slice(0, MAX_TEXTO);
    if (!texto) continue;
    const role = m.rol === 'asistente' ? 'assistant' : 'user';
    if (out.length && out[out.length - 1].role === role) out[out.length - 1].content += '\n' + texto;
    else out.push({ role, content: texto });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  if (!out.length || out[out.length - 1].role !== 'user') return null;
  return out;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return fallo(405, 'metodo', 'Método no permitido');
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return fallo(503, 'sin_ia', 'El asistente con IA no está configurado.');

  let body;
  try { body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '')); }
  catch (e) { return fallo(400, 'solicitud', 'Solicitud inválida'); }
  if ((event.body || '').length > 20000) return fallo(413, 'solicitud', 'Solicitud demasiado grande');

  const messages = limpiar(body && body.mensajes);
  if (!messages) return fallo(400, 'solicitud', 'Faltan mensajes');

  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 9000);
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: MODELO, max_tokens: 300, system: SISTEMA, messages })
    });
    clearTimeout(t);
    if (!r.ok) return fallo(502, 'ia', 'El asistente no pudo responder.');
    const data = await r.json();
    const texto = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('').trim();
    if (!texto) return fallo(502, 'ia', 'Respuesta vacía');
    return json(200, { ok: true, texto: texto.slice(0, 1200) });
  } catch (e) {
    return fallo(502, 'ia', 'El asistente no pudo responder.');
  }
};

exports._limpiar = limpiar;
