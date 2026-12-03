# Asistente web MACRU

Botón negro en la esquina inferior izquierda ("Asistente MACRU"). En celular también se abre con **Asesor**, en la barra de abajo.

## Qué hace
1. Guía al cliente: servicio → para cuándo → medidas o material (opcional) → zona → nombre → WhatsApp.
2. Guarda la solicitud en la bandeja (admin.html) con canal **Asistente web**. Si el cliente llegó por CASA REAL, queda marcada como de CASA REAL.
3. Abre WhatsApp con el resumen listo para enviar a MACRU.

## Respuestas con IA (opcional)
Si el cliente escribe una pregunta libre ("¿cuánto cuesta?", "¿trabajan en CDMX?"):
- **Sin configurar:** responde con respuestas base y lo lleva a WhatsApp.
- **Con IA:** en Netlify → Site configuration → Environment variables → agrega `ANTHROPIC_API_KEY` con una clave de console.anthropic.com y vuelve a publicar.
  El asistente responde con IA, sin inventar precios, y siempre lleva al cliente a WhatsApp.
  Cada respuesta tiene un costo pequeño en la cuenta de Anthropic.

El texto con lo que sabe el asistente (servicios, zona, reglas) está en `netlify/functions/asistente.js` (constante `SISTEMA`). Las respuestas base están en `public/index.html` (busca `var BASE`).
