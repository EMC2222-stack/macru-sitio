'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const asistente = require('../netlify/functions/asistente.js');

const post = (body) => asistente.handler({ httpMethod: 'POST', body: JSON.stringify(body) });

test('asistente: sin ANTHROPIC_API_KEY responde sin_ia', async () => {
  const k = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
  try {
    const r = await post({ mensajes: [{ rol: 'cliente', texto: 'hola' }] });
    assert.equal(r.statusCode, 503); assert.equal(JSON.parse(r.body).error.code, 'sin_ia');
  } finally { if (k) process.env.ANTHROPIC_API_KEY = k; }
});

test('asistente: limpia historial (último debe ser del cliente, roles alternos)', () => {
  const m = asistente._limpiar([{ rol: 'asistente', texto: 'Hola' }, { rol: 'cliente', texto: 'a' }, { rol: 'cliente', texto: 'b' }]);
  assert.deepEqual(m, [{ role: 'user', content: 'a\nb' }]);
  assert.equal(asistente._limpiar([{ rol: 'cliente', texto: 'x' }, { rol: 'asistente', texto: 'y' }]), null);
  assert.equal(asistente._limpiar('nada'), null);
});

test('asistente: llama a la API y devuelve el texto', async () => {
  process.env.ANTHROPIC_API_KEY = 'test';
  const orig = globalThis.fetch; let enviado;
  globalThis.fetch = async (url, opts) => { enviado = JSON.parse(opts.body); return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'Con gusto te ayudo.' }] }) }; };
  try {
    const r = await post({ mensajes: [{ rol: 'cliente', texto: '¿Cuánto cuesta?' }] });
    assert.equal(r.statusCode, 200); assert.equal(JSON.parse(r.body).texto, 'Con gusto te ayudo.');
    assert.equal(enviado.messages[0].content, '¿Cuánto cuesta?'); assert.ok(enviado.system.includes('MACRU'));
  } finally { globalThis.fetch = orig; delete process.env.ANTHROPIC_API_KEY; }
});
