/* ───────── Configuración del cotizador ─────────
   IMPORTANTE: los precios de abajo son EJEMPLOS para que el cotizador funcione.
   MACRU debe reemplazarlos por sus precios reales (MXN por unidad, mínimo y máximo).
   Mientras MOSTRAR_PRECIOS sea false, el cliente NO ve cifras: solo arma su proyecto y
   te manda la solicitud con todos los datos. Cuando los precios estén confirmados,
   cambia MOSTRAR_PRECIOS a true y el cliente verá un rango estimado. */
window.MACRU_COTIZADOR = {
  MOSTRAR_PRECIOS: false,

  niveles: {
    esencial: { nombre: 'Esencial', desc: 'Cerámica o porcelanato de línea (Lamosa y similares)' },
    plus:     { nombre: 'Plus',     desc: 'Porcelanato de gran formato o acabado premium' },
    piedra:   { nombre: 'Piedra natural', desc: 'Mármol, granito, cuarzo o cantera' }
  },

  /* unidad: m2 | ml (metro lineal) | pza (piezas/peldaños)
     instalacion / material: [mínimo, máximo] en MXN por unidad, por nivel  ← EJEMPLOS, reemplazar */
  proyectos: {
    piso:     { nombre: 'Piso',                   unidad: 'm²',       def: 30, min: 2,  max: 1000, paso: 1,
                instalacion: { esencial: [250, 350], plus: [350, 500],  piedra: [600, 900] },
                material:    { esencial: [250, 450], plus: [500, 900],  piedra: [1500, 3500] } },
    bano:     { nombre: 'Baño completo',          unidad: 'm² de baño', def: 5, min: 2, max: 60, paso: 1,
                instalacion: { esencial: [4500, 6500], plus: [6500, 9000], piedra: [9000, 14000] },
                material:    { esencial: [3500, 6000], plus: [6000, 10000], piedra: [12000, 25000] } },
    cocina:   { nombre: 'Cubierta de cocina',     unidad: 'metros lineales', def: 4, min: 1, max: 30, paso: 0.5,
                instalacion: { esencial: [900, 1300], plus: [1200, 1800], piedra: [1500, 2500] },
                material:    { esencial: [2500, 4000], plus: [4000, 7000], piedra: [6000, 14000] } },
    muro:     { nombre: 'Recubrimiento de muro',  unidad: 'm²',       def: 20, min: 2,  max: 1000, paso: 1,
                instalacion: { esencial: [280, 380], plus: [380, 550],  piedra: [650, 1000] },
                material:    { esencial: [250, 450], plus: [500, 900],  piedra: [1500, 3500] } },
    fachada:  { nombre: 'Fachada',                unidad: 'm²',       def: 40, min: 5,  max: 2000, paso: 5,
                instalacion: { esencial: [350, 500], plus: [450, 650],  piedra: [700, 1100] },
                material:    { esencial: [300, 550], plus: [550, 950],  piedra: [900, 2500] } },
    escalera: { nombre: 'Escalera',               unidad: 'peldaños', def: 15, min: 3,  max: 80,  paso: 1,
                instalacion: { esencial: [450, 650], plus: [650, 900],  piedra: [900, 1500] },
                material:    { esencial: [400, 700], plus: [700, 1200], piedra: [1500, 3500] } }
  }
};
