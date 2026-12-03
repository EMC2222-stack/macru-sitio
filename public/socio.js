/* ───────── Programa de socios MACRU ─────────
   Identifica de qué socio (tienda) viene cada cliente para pagar comisiones.

   Dos formas de llegar:
   1) Link con código:   https://macrumx.netlify.app/?ref=casareal
   2) Sitio co-marcado:  define window.MACRU_SOCIO_FIJO = 'casareal' antes de cargar este archivo.

   El código se guarda 60 días en el navegador del cliente. Se agrega:
   • a cada solicitud del sitio (campo "ref" en Firestore → se ve en el panel y en el de socios)
   • a cada mensaje de WhatsApp que el cliente envía desde el sitio ("Referido por: CASA REAL")

   Para dar de alta un socio nuevo: agrégalo aquí y crea su documento en Firestore (ver LEEME-SOCIOS.md). */
(function () {
  var SOCIOS = {
    casareal: { nombre: 'CASA REAL' }
  };
  var KEY = 'macru_ref', DIAS = 60;

  function limpio(v) { v = String(v || '').toLowerCase().trim(); return /^[a-z0-9-]{2,30}$/.test(v) && SOCIOS[v] ? v : ''; }
  function leer() {
    try { var o = JSON.parse(localStorage.getItem(KEY) || 'null'); if (o && limpio(o.id) && Date.now() - o.t < DIAS * 864e5) return o.id; } catch (e) {}
    return '';
  }
  function guardar(id) { try { localStorage.setItem(KEY, JSON.stringify({ id: id, t: Date.now() })); } catch (e) {} }

  var fijo = limpio(window.MACRU_SOCIO_FIJO);
  var deUrl = '';
  try { deUrl = limpio(new URLSearchParams(location.search).get('ref')); } catch (e) {}
  var id = fijo || deUrl || leer();
  if (deUrl && !fijo) guardar(deUrl);

  window.macruRef = function () { return id ? { id: id, nombre: SOCIOS[id].nombre, fijo: !!fijo } : null; };

  if (!id) return;
  var socio = SOCIOS[id];
  document.documentElement.setAttribute('data-socio', id);

  /* Cada link de WhatsApp del sitio lleva el socio en el mensaje */
  document.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('a[href*="wa.me/"]');
    if (!a) return;
    try {
      var u = new URL(a.href);
      var t = u.searchParams.get('text') || 'Hola, quiero información de MACRU.';
      if (t.indexOf('Referido por:') < 0) a.href = u.origin + u.pathname + '?text=' + encodeURIComponent(t + '\n\nReferido por: ' + socio.nombre);
    } catch (e) {}
  }, true);

  /* Franja de co-marca */
  function franja() {
    if (document.getElementById('socioBar')) return;
    var bar = document.createElement('div');
    bar.id = 'socioBar';
    bar.className = 'socio-bar';
    bar.innerHTML = fijo
      ? '<strong>' + socio.nombre + '</strong><span>×</span><strong>MACRU</strong><em>Compra tu material en ' + socio.nombre + ' · instalación profesional por MACRU</em>'
      : '<span>Recomendado por</span><strong>' + socio.nombre + '</strong>';
    document.body.insertBefore(bar, document.body.firstChild);
    document.documentElement.classList.add('con-socio');
  }
  if (document.body) franja(); else document.addEventListener('DOMContentLoaded', franja);
})();
