// Stickers troquelados para el proveedor: el logo (tinta clara) sobre fondo negro que sigue la forma del logo
// con un borde parejo, y la línea de corte (troquel) en magenta. Todo en contornos (sin tipografías ni bordes).
// Uso: node disenos/pedido/stickers.js <logo|número> [...] [--cm=10] [--borde=3]
//   ej: node disenos/pedido/stickers.js 5 12 40 21          (números de la hoja _todos.png)
//   --cm = lado más largo del sticker terminado (por defecto 10, igual al sticker de la tienda)
//   --borde = borde negro alrededor del logo, en mm (por defecto 3)
//   <número>:cuadrado = corte recto (rectángulo con puntas redondeadas) en vez de seguir la forma del logo
//   <número>:sinfondo = sin fondo negro (vinilo transparente: solo se ve el logo; se combina, ej. 12:cuadrado:sinfondo)
//   ej: node disenos/pedido/stickers.js 5 12:cuadrado:sinfondo 40 21:cuadrado:sinfondo
// Sale en pedido-proveedor/stickers/<fecha>/ (carpeta privada): un SVG y un PDF por sticker a tamaño real,
// una hoja con todos (vista previa), una guía para el proveedor y un ZIP con todo.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const puppeteer = require('puppeteer-core');
const { contornos } = require('./contornos');

const args = process.argv.slice(2);
const opt = (k, d) => { const a = args.find((x) => x.startsWith('--' + k + '=')); return a ? Number(a.split('=')[1]) : d; };
const CM = opt('cm', 10), BORDE = opt('borde', 3), RADIO = 2, CIERRE = 9; // RADIO: puntas del corte recto (mm); // mm: une islas cercanas y suaviza las entradas entre letras para que el sticker sea una sola pieza
const FONDO = '#000000', CORTE = '#EC008C';
const pedidos = args.filter((x) => !x.startsWith('--'));
if (!pedidos.length) { console.log('Uso: node disenos/pedido/stickers.js <logo|número> [...] [--cm=10] [--borde=3]'); process.exit(1); }

const ROOT = path.join(__dirname, '..', '..');
global.window = {};
require(path.join(ROOT, 'disenos', 'configurador', 'datos.js'));
const LOGOS = window.TWH_CFG.logos;
const C = require(path.join(ROOT, 'web', 'assets', 'js', 'core.js'));
const logos = pedidos.map((pedido) => {
  const [x, ...formas] = pedido.split(':');
  const tiene = (re) => formas.some((f) => re.test(f));
  const m = /^\d+$/.test(x) ? LOGOS.find((l) => l.num === Number(x)) : LOGOS.find((l) => l.id === x);
  if (!m) { console.log('No existe el logo "' + x + '" (ver disenos/configurador/datos.js)'); process.exit(1); }
  return Object.assign({}, m, { cuadrado: tiene(/^(c|cuadrado|recto)$/i), sinFondo: tiene(/^(sinfondo|sin-fondo|transparente)$/i) });
});

const OUT = path.join(ROOT, 'pedido-proveedor', 'stickers', C.todayCL());
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const limpio = (s) => s.replace(/\s*\(oficial\)/i, '');
const nombreArchivo = (m) => `sticker-${String(m.num).padStart(2, '0')}-${m.id}`;

(async () => {
  const browser = await puppeteer.launch({ executablePath: edge, headless: true, args: ['--allow-file-access-from-files', '--edge-skip-compat-layer-relaunch'] });
  const page = await browser.newPage();
  const hechos = [];
  for (const m of logos) {
    // logo recortado a lo dibujado (igual que logo-suelto.js)
    const src = fs.readFileSync(path.join(ROOT, 'web', 'assets', 'logos', m.id + '.svg'), 'utf8');
    const [vx, vy, vw, vh] = src.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);
    const x = vx + m.l * vw, y = vy + m.t * vh, w = (m.r - m.l) * vw, h = (m.b - m.t) * vh;
    // el logo mide (lado más largo) CM − 2 bordes; k = unidades del SVG por mm
    const k = Math.max(w, h) / (CM * 10 - 2 * BORDE);
    const svg0 = src.replace(/viewBox="[^"]+"/, `viewBox="${x} ${y} ${w} ${h}"`).replace(/width="[^"]+" height="[^"]+"/, `width="${(w / k / 10).toFixed(3)}cm" height="${(h / k / 10).toFixed(3)}cm"`);
    const r = await contornos(page, svg0);
    if (r.avisos.length) console.log('⚠', m.id, r.avisos.join('; '));

    // silueta del logo → contorno exterior + borde → fondo negro y línea de corte
    const res = await page.evaluate((o) => {
      paper.setup(new paper.Size(10, 10));
      const el = document.querySelector('svg').cloneNode(true);
      // sin width/height/viewBox: paper.js lee las figuras en las mismas unidades que el arte (si no, las escala y mueve)
      el.removeAttribute('width'); el.removeAttribute('height'); el.removeAttribute('viewBox');
      const item = paper.project.importSVG(el, { expandShapes: true, insert: true });
      const piezas = item.getItems({ match: (i) => (i instanceof paper.Path || i instanceof paper.CompoundPath) && i.fillColor && i.fillColor.alpha > 0 && i.area !== 0 });
      let u = null;
      piezas.forEach((p) => {
        const c = p.clone({ insert: false });
        c.transform(p.parent.globalMatrix);
        u = u ? u.unite(c, { insert: false }) : c;
      });
      // solo contornos exteriores (sin huecos): el sticker es una pieza llena
      const exteriores = (it) => {
        const kids = it.children ? it.children.slice() : [it];
        const mayor = kids.reduce((a, b) => (Math.abs(b.area) > Math.abs(a.area) ? b : a), kids[0]);
        let lleno = null;
        // (se descartan restos sin superficie que deja el cálculo del borde: menos de 1 mm²)
        kids.filter((c) => c.clockwise === mayor.clockwise && Math.abs(c.area) > o.k * o.k).forEach((c) => {
          const p = new paper.Path({ segments: c.segments, closed: true, insert: false });
          lleno = lleno ? lleno.unite(p, { insert: false }) : p;
        });
        return lleno;
      };
      if (o.cuadrado) {
        // corte recto: rectángulo alrededor del logo con el mismo borde y puntas redondeadas
        const r = new paper.Path.Rectangle({ rectangle: u.bounds.expand(2 * o.borde * o.k), radius: o.radio * o.k, insert: false });
        const b = r.bounds;
        return { d: r.pathData, islas: 1, bx: b.x, by: b.y, bw: b.width, bh: b.height, logo: document.querySelector('svg').innerHTML };
      }
      let s = exteriores(u);
      // cierre: agranda de más y vuelve a achicar (une piezas sueltas y suaviza entrantes), y luego queda el borde
      s = PaperOffset.offset(s, (o.borde + o.cierre) * o.k, { join: 'round', insert: false });
      s = exteriores(s);
      s = PaperOffset.offset(s, -o.cierre * o.k, { join: 'round', insert: false });
      s = exteriores(s);
      const islas = s.children ? s.children.length : 1;
      const b = s.bounds;
      return { d: s.pathData, islas, bx: b.x, by: b.y, bw: b.width, bh: b.height, logo: document.querySelector('svg').innerHTML };
    }, { k, borde: BORDE, cierre: CIERRE, radio: RADIO, cuadrado: m.cuadrado });
    if (res.islas > 1) console.log('⚠', m.id, 'quedó en', res.islas, 'piezas: revisar');

    const wmm = res.bw / k, hmm = res.bh / k;
    const vb = `${res.bx} ${res.by} ${res.bw} ${res.bh}`;
    const sw = 0.25 * k; // línea de corte de 0,25 mm
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${wmm.toFixed(2)}mm" height="${hmm.toFixed(2)}mm">
  <title>Sticker ${m.num} · ${limpio(m.name)} · ${(wmm / 10).toFixed(1)} × ${(hmm / 10).toFixed(1)} cm</title>
${m.sinFondo ? '' : `  <g id="Fondo"><path d="${res.d}" fill="${FONDO}"/></g>
`}  <g id="Arte">${res.logo}</g>
  <g id="CutContour"><path d="${res.d}" fill="none" stroke="${CORTE}" stroke-width="${sw}"/></g>
</svg>`;
    const base = nombreArchivo(m);
    fs.writeFileSync(path.join(OUT, base + '.svg'), svg);
    await page.setContent(`<!doctype html><html><head><style>@page{size:${wmm}mm ${hmm}mm;margin:0}html,body{margin:0;background:transparent}svg{display:block}</style></head><body>${svg}</body></html>`);
    await page.pdf({ path: path.join(OUT, base + '.pdf'), width: `${wmm}mm`, height: `${hmm}mm`, printBackground: false, margin: { top: 0, bottom: 0, left: 0, right: 0 }, pageRanges: '1' });
    hechos.push({ m, base, svg, wmm, hmm });
    console.log(`✓ ${base}  ${(wmm / 10).toFixed(1)} × ${(hmm / 10).toFixed(1)} cm · ${m.cuadrado ? "corte recto" : "corte al contorno"}${m.sinFondo ? " · sin fondo (vinilo transparente)" : ""}`);
  }

  // Hoja con todos (vista previa para el proveedor y para revisar) + guía
  const fila = hechos.map((s) => `<figure><div class="pz${s.m.sinFondo ? ' transp' : ''}" style="width:${s.wmm}mm;height:${s.hmm}mm">${s.svg}</div>
    <figcaption><b>${s.m.num} · ${limpio(s.m.name)}</b><br>${(s.wmm / 10).toFixed(1)} × ${(s.hmm / 10).toFixed(1)} cm · ${s.m.cuadrado ? 'corte recto' : 'corte al contorno'}${s.m.sinFondo ? ' · <b>sin fondo: vinilo transparente</b>' : ' · fondo negro'} · archivo ${s.base}.pdf / .svg</figcaption></figure>`).join('');
  const guia = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Stickers TWH</title><style>
    @page{size:A4;margin:12mm} body{font-family:Segoe UI,Arial,sans-serif;color:#1b1c1a;margin:0}
    h1{font-size:20px;margin:0 0 4px} p,li{font-size:12.5px;line-height:1.45;margin:4px 0}
    .grid{display:flex;flex-wrap:wrap;gap:10mm 12mm;margin-top:8mm} figure{margin:0} figcaption{font-size:11px;margin-top:2mm}
    .pz svg{width:100%;height:100%;display:block}
    /* sin fondo: en la hoja se muestra sobre cuadritos para que se vea el logo claro (el archivo no lleva fondo) */
    .pz.transp{background:repeating-conic-gradient(#c9c9c9 0% 25%,#8f8f8f 0% 50%) 0 0/6mm 6mm}
  </style></head><body>
    <h1>The White Hilux · stickers troquelados</h1>
    <p>${hechos.length} diseños · vinilo troquelado · <b>${CM} cm</b> el lado más largo (tamaño real en esta hoja).</p>
    <ul>
      <li>Cada sticker viene en su propio PDF y SVG a tamaño real, <b>todo en contornos</b> (sin tipografías).</li>
      <li>Capas del SVG: <b>Fondo</b> (negro ${FONDO}, con ${BORDE} mm de borde alrededor del logo: "corte al contorno" sigue la forma del logo; "corte recto" es un rectángulo con puntas redondeadas de ${RADIO} mm), <b>Arte</b> (el logo) y <b>CutContour</b>.</li>
      ${hechos.some((s) => s.m.sinFondo) ? `<li><b>Sin fondo</b> (los marcados así): imprimir en <b>vinilo transparente</b>, solo el logo, con <b>base de tinta blanca</b> bajo el arte para que los colores claros se vean (los cuadritos grises de esta hoja son solo para mostrar el logo; no se imprimen).</li>` : ''}
      <li><b>Línea de corte</b>: trazo magenta ${CORTE} de 0,25 mm, capa/trazo "CutContour". <b>No se imprime</b>: es solo el troquel.</li>
      <li>Cantidad: la que acordemos por diseño.</li>
    </ul>
    <div class="grid">${fila}</div>
  </body></html>`;
  fs.writeFileSync(path.join(OUT, 'guia-stickers.html'), guia);
  await page.setContent(guia, { waitUntil: 'load' });
  await page.pdf({ path: path.join(OUT, 'guia-stickers.pdf'), format: 'A4', printBackground: true, margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' } });
  await page.setViewport({ width: 900, height: 600, deviceScaleFactor: 2 });
  await page.setContent(guia.replace('<body>', '<body style="padding:24px;background:#fff">'), { waitUntil: 'load' });
  await page.screenshot({ path: path.join(OUT, 'vista-previa.png'), fullPage: true });
  await browser.close();

  // ZIP para mandar (sin la vista previa)
  const zip = path.join(OUT, `stickers-TWH-${C.todayCL()}.zip`);
  const archivos = fs.readdirSync(OUT).filter((f) => /\.(pdf|svg)$/.test(f)).map((f) => path.join(OUT, f));
  execFileSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Force -DestinationPath '${zip}' -Path ${archivos.map((f) => `'${f}'`).join(',')}`]);
  console.log('Listo: ' + path.relative(ROOT, OUT));
})().catch((e) => { console.error(e); process.exit(1); });
