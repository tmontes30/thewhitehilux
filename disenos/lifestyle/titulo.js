// Título "TWH Lifestyle" de la portada en el celular (letras convertidas a trazo, sin cargar tipografías).
// Uso: node disenos/lifestyle/titulo.js  → web/assets/logos/twh-lifestyle.svg
const path = require('path'), fs = require('fs');
const opentype = require(require.resolve('opentype.js', { paths: [path.join(__dirname, '../logos'), path.join(__dirname, '../..'), path.join(__dirname, '../pedido')] }));
const F = (n) => { const b = fs.readFileSync(path.join(__dirname, '../fuentes', n)); return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
const twh = F('BlackOpsOne-Regular.ttf').getPath('TWH', 0, 0, 100), en = F('Yellowtail-Regular.ttf').getPath('Lifestyle', 0, 0, 104);
const a = twh.getBoundingBox(), b = en.getBoundingBox();
const SK = 0.2, alto = -a.y1, x2 = a.x2 + alto * SK + 4, fin = x2 + b.x2 - b.x1;
// tres franjas bajo "Lifestyle", como las del logo
const franjas = ['#E39B2D', '#E4572E', '#B3202A'].map((c, i) => `<path fill="${c}" d="M${x2 + 8 - i * 1.6} ${15 + i * 7}H${fin - i * 10}l-1 4.6H${x2 + 7 - i * 1.6}z"/>`).join('');
const x0 = a.x1 - 6, y0 = Math.min(a.y1, b.y1 - 4) - 3;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${[x0, y0, fin - x0 + 6, 38 - y0].map((n) => n.toFixed(1)).join(' ')}">` +
  `<path fill="#F2F0E8" transform="translate(0 33) scale(1 1.42) skewX(${(-Math.atan(SK) * 180 / Math.PI).toFixed(1)})" d="${twh.toPathData(1)}"/>` +
  // las letras van sobre las franjas con un borde del color del fondo, para que las colas (f, y) no se mezclen
  `${franjas}<path fill="#E39B2D" stroke="#1B1C1A" stroke-width="7" stroke-linejoin="round" paint-order="stroke" transform="translate(${(x2 - b.x1).toFixed(1)} 0)" d="${en.toPathData(1)}"/></svg>\n`;
fs.writeFileSync(path.join(__dirname, '../../web/assets/logos/twh-lifestyle.svg'), svg);
console.log('listo', svg.length, 'bytes', svg.slice(0, 110));
