// Títulos de la tienda: "TWH" del logo + palabra manuscrita (letras convertidas a trazo, sin cargar tipografías).
// Uso: node disenos/lifestyle/titulo.js  → web/assets/logos/twh-<nombre>.svg
const path = require('path'), fs = require('fs');
const opentype = require(require.resolve('opentype.js', { paths: [path.join(__dirname, '../logos'), path.join(__dirname, '../..'), path.join(__dirname, '../pedido')] }));
const F = (n) => { const b = fs.readFileSync(path.join(__dirname, '../fuentes', n)); return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
const bo = F('BlackOpsOne-Regular.ttf'), ye = F('Yellowtail-Regular.ttf');
const TITULOS = { lifestyle: 'Lifestyle', poleras: 'Poleras', neumaticos: 'Neumáticos', polerones: 'Polerones', jockeys: 'Jockeys', stickers: 'Stickers', nosotros: 'Nosotros' };
const twh = bo.getPath('TWH', 0, 0, 100), a = twh.getBoundingBox();
const SK = 0.2, x2 = a.x2 - a.y1 * SK + 4, x0 = a.x1 - 6, y0 = -83.2; // mismo alto en todos: quedan a la misma escala
Object.keys(TITULOS).forEach((id) => {
  const en = ye.getPath(TITULOS[id], 0, 0, 104), b = en.getBoundingBox(), fin = x2 + b.x2 - b.x1;
  // tres franjas bajo la palabra, como las del logo
  const franjas = ['#E39B2D', '#E4572E', '#B3202A'].map((c, i) => `<path fill="${c}" d="M${(x2 + 8 - i * 1.6).toFixed(1)} ${15 + i * 7}H${(fin - i * 10).toFixed(1)}l-1 4.6H${(x2 + 7 - i * 1.6).toFixed(1)}z"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${[x0, y0, fin - x0 + 6, 38 - y0].map((n) => n.toFixed(1)).join(' ')}">` +
    `<path fill="#F2F0E8" transform="translate(0 33) scale(1 1.42) skewX(${(-Math.atan(SK) * 180 / Math.PI).toFixed(1)})" d="${twh.toPathData(1)}"/>` +
    // las letras van sobre las franjas con un borde del color del fondo, para que las colas (f, y) no se mezclen
    `${franjas}<path fill="#E39B2D" stroke="#1B1C1A" stroke-width="7" stroke-linejoin="round" paint-order="stroke" transform="translate(${(x2 - b.x1).toFixed(1)} 0)" d="${en.toPathData(1)}"/></svg>\n`;
  fs.writeFileSync(path.join(__dirname, `../../web/assets/logos/twh-${id}.svg`), svg);
  console.log(id, svg.length, 'bytes', 'arriba', b.y1.toFixed(0));
});
