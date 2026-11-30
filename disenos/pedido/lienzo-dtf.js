// Lienzo DTF: acomoda todos los logos (y etiquetas de cuello) de un pedido en hojas de 58 x 100 cm para mandar a imprimir
// en DTF textil, gastando el mínimo de film. Usa los SVG en contornos que genera generar-pedido.js.
//   node disenos/pedido/lienzo-dtf.js [carpeta-del-pedido] [--sin-etiquetas] [--separacion=1]
// Sale en <pedido>/dtf/: hoja-N.pdf y hoja-N.png (300 dpi, sin fondo, tamaño real) para la imprenta,
// lienzo-completo.pdf (todas las hojas) y guia.html/guia.pdf (numerada, para cortar y planchar: NO se imprime en DTF).
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const ROOT = path.join(__dirname, '..', '..');
const args = process.argv.slice(2);
const dirArg = args.find((a) => !a.startsWith('--'));
const PED = dirArg ? path.resolve(dirArg) : (() => {
  const base = path.join(ROOT, 'pedido-proveedor');
  const d = fs.readdirSync(base).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort().pop();
  return path.join(base, d);
})();
const CON_ETIQ = !args.includes('--sin-etiquetas');
const GAP = Number((args.find((a) => a.startsWith('--separacion=')) || '=1').split('=')[1]); // cm entre piezas (se corta al medio)

// Hoja: 58 cm de ancho x 100 cm (lo que cobran por metro). Margen de 1 cm en los bordes.
const HOJA = { w: 58, h: 100, m: 1 };

// ---------- qué se imprime (pedido 2026-11-30: 96 poleras) ----------
// archivo de logos/ → cantidad y en qué poleras va (para la guía)
const LOGOS = [
  ['01-PECHO-checkered-shield-7cm-tinta-clara', 15, 'Pecho · Escudo (claro): 6 White Hilux Script + 9 Básica Escudo negra'],
  ['02-ESPALDA-script-checker-26cm-tinta-clara', 6, 'Espalda · White Hilux Script (negra)'],
  ['03-PECHO-stamp-checker-7cm-tinta-clara', 12, 'Pecho · Placa Race Supply: 6 Race Shop + 6 Sunset'],
  ['04-ESPALDA-mountain-patch-26cm-tinta-clara', 6, 'Espalda · Race Shop (negra)'],
  ['05-PECHO-mini-horizon-8cm-tinta-clara', 6, 'Pecho · Horizonte: 6 TWH Spec'],
  ['06-ESPALDA-twh-spec-22cm-tinta-clara', 6, 'Espalda · TWH Spec (negra)'],
  ['07-ESPALDA-sunset-22cm-tinta-clara', 6, 'Espalda · Sunset (negra)'],
  ['08-PECHO-race-dept-7cm-tinta-clara', 15, 'Pecho · 4WD Race Dept. (claro): 6 Altitude Topo + 9 Básica Race Dept. negra'],
  ['09-ESPALDA-mini-topo-22cm-tinta-clara', 6, 'Espalda · Altitude Topo (negra)'],
  ['10-PECHO-coordenadas-7cm-tinta-clara', 6, 'Pecho · Off Road Team: 6 Warp'],
  ['11-ESPALDA-warp-text-22cm-tinta-clara', 6, 'Espalda · Warp (negra)'],
  ['12-PECHO-stripe-wings-8cm-tinta-clara', 6, 'Pecho · TWH Motor Club: 6 TWH Motor Club'],
  ['13-ESPALDA-stripe-wings-26cm-tinta-clara', 6, 'Espalda · TWH Motor Club (negra)'],
  ['14-PECHO-script-checker-8cm-tinta-clara', 9, 'Pecho · White Hilux Script (claro): 9 Básica Script negra'],
  ['15-PECHO-script-checker-8cm-tinta-oscura', 9, 'Pecho · White Hilux Script (oscuro): 9 Básica Script BLANCA'],
  ['16-PECHO-checkered-shield-7cm-tinta-oscura', 9, 'Pecho · Escudo (oscuro): 9 Básica Escudo BLANCA'],
  ['17-PECHO-race-dept-7cm-tinta-oscura', 9, 'Pecho · 4WD Race Dept. (oscuro): 9 Básica Race Dept. BLANCA'],
];
// etiquetas de cuello: clara = polera negra, oscura = polera blanca
const ETIQ = { clara: { M: 3, L: 20, XL: 23, XXL: 23 }, oscura: { M: 3, L: 6, XL: 9, XXL: 9 } };
// repuestos: si queda espacio libre en las hojas, se rellena con 1 extra de estos (por si falla un planchado)
const REPUESTOS = ['01-PECHO-checkered-shield-7cm-tinta-clara', '08-PECHO-race-dept-7cm-tinta-clara', '03-PECHO-stamp-checker-7cm-tinta-clara',
  '14-PECHO-script-checker-8cm-tinta-clara', '15-PECHO-script-checker-8cm-tinta-oscura', '16-PECHO-checkered-shield-7cm-tinta-oscura',
  '17-PECHO-race-dept-7cm-tinta-oscura', '05-PECHO-mini-horizon-8cm-tinta-clara', '10-PECHO-coordenadas-7cm-tinta-clara', '12-PECHO-stripe-wings-8cm-tinta-clara'];

// ---------- leer SVG ----------
const tipos = {};
function cargar(key, file, nota) {
  const src = fs.readFileSync(file, 'utf8');
  const tag = src.match(/<svg[^>]*>/)[0];
  const w = parseFloat(tag.match(/width="([\d.]+)cm"/)[1]), h = parseFloat(tag.match(/height="([\d.]+)cm"/)[1]);
  const vb = tag.match(/viewBox="([^"]+)"/)[1];
  const inner = src.slice(src.indexOf(tag) + tag.length, src.lastIndexOf('</svg>'));
  tipos[key] = { key, w, h, vb, inner, nota, n: 0 };
}
for (const [f, , nota] of LOGOS) cargar(f, path.join(PED, 'logos', f + '.svg'), nota);
if (CON_ETIQ) for (const k of Object.keys(ETIQ)) for (const t of Object.keys(ETIQ[k])) if (ETIQ[k][t])
  cargar(`etiqueta-${k}-${t}`, path.join(PED, 'etiquetas', `etiqueta-${k}-${t}.svg`), `Etiqueta de cuello ${t} · ${k === 'clara' ? 'polera negra' : 'polera BLANCA'}`);

const piezas = [];
for (const [f, q] of LOGOS) for (let i = 0; i < q; i++) piezas.push(f);
if (CON_ETIQ) for (const k of Object.keys(ETIQ)) for (const t of Object.keys(ETIQ[k])) for (let i = 0; i < ETIQ[k][t]; i++) piezas.push(`etiqueta-${k}-${t}`);

// ---------- acomodo (MaxRects, varias hojas) ----------
// Cada pieza ocupa su tamaño + GAP; el área útil de la hoja también suma GAP (el último no necesita separación).
const W = HOJA.w - 2 * HOJA.m + GAP, H = HOJA.h - 2 * HOJA.m + GAP;
function nuevaHoja() { return { libres: [{ x: 0, y: 0, w: W, h: H }], usadas: [] }; }
function mejorLugar(hoja, w, h, giro) {
  let best = null;
  for (const r of hoja.libres) {
    for (const [ww, hh, rot] of giro ? [[w, h, false], [h, w, true]] : [[w, h, false]]) {
      if (ww <= r.w + 1e-9 && hh <= r.h + 1e-9) {
        // abajo-izquierda: menor y final, luego menor x (deja el rollo lo más corto posible)
        const score = [r.y + hh, r.x];
        if (!best || score[0] < best.score[0] - 1e-9 || (Math.abs(score[0] - best.score[0]) < 1e-9 && score[1] < best.score[1]))
          best = { x: r.x, y: r.y, w: ww, h: hh, rot, score };
      }
    }
  }
  return best;
}
function ocupar(hoja, p) {
  const out = [];
  for (const r of hoja.libres) {
    if (p.x >= r.x + r.w || p.x + p.w <= r.x || p.y >= r.y + r.h || p.y + p.h <= r.y) { out.push(r); continue; }
    if (p.x > r.x) out.push({ x: r.x, y: r.y, w: p.x - r.x, h: r.h });
    if (p.x + p.w < r.x + r.w) out.push({ x: p.x + p.w, y: r.y, w: r.x + r.w - p.x - p.w, h: r.h });
    if (p.y > r.y) out.push({ x: r.x, y: r.y, w: r.w, h: p.y - r.y });
    if (p.y + p.h < r.y + r.h) out.push({ x: r.x, y: p.y + p.h, w: r.w, h: r.y + r.h - p.y - p.h });
  }
  hoja.libres = out.filter((a, i) => !out.some((b, j) => j !== i && a.x >= b.x - 1e-9 && a.y >= b.y - 1e-9 &&
    a.x + a.w <= b.x + b.w + 1e-9 && a.y + a.h <= b.y + b.h + 1e-9 && (j < i || a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h)));
}
function acomodar(orden) {
  const hojas = [nuevaHoja()];
  for (const key of orden) {
    const t = tipos[key], w = t.w + GAP, h = t.h + GAP;
    let puesto = false;
    for (const hoja of hojas) {
      const p = mejorLugar(hoja, w, h, true);
      if (p) { ocupar(hoja, p); hoja.usadas.push({ key, x: p.x, y: p.y, rot: p.rot }); puesto = true; break; }
    }
    if (!puesto) {
      const hoja = nuevaHoja(), p = mejorLugar(hoja, w, h, true);
      if (!p) throw new Error('No cabe en una hoja: ' + key);
      ocupar(hoja, p); hoja.usadas.push({ key, x: p.x, y: p.y, rot: p.rot }); hojas.push(hoja);
    }
  }
  return hojas;
}
const altoUsado = (hoja) => Math.max(0, ...hoja.usadas.map((u) => u.y + (u.rot ? tipos[u.key].w : tipos[u.key].h)));
const area = (k) => tipos[k].w * tipos[k].h;
const ordenes = {
  'área': (a, b) => area(b) - area(a),
  'alto': (a, b) => Math.max(tipos[b].w, tipos[b].h) - Math.max(tipos[a].w, tipos[a].h),
  'ancho': (a, b) => tipos[b].w - tipos[a].w || tipos[b].h - tipos[a].h,
  'perímetro': (a, b) => (tipos[b].w + tipos[b].h) - (tipos[a].w + tipos[a].h),
};
let mejor = null;
for (const [nombre, cmp] of Object.entries(ordenes)) {
  const hojas = acomodar([...piezas].sort((a, b) => cmp(a, b) || a.localeCompare(b)));
  const largo = (hojas.length - 1) * HOJA.h + altoUsado(hojas[hojas.length - 1]) + 2 * HOJA.m;
  if (!mejor || largo < mejor.largo) mejor = { nombre, hojas, largo };
}
const hojas = mejor.hojas;
// la última hoja se corta al largo que realmente usa (redondeado a 25 cm, como venden)
const ultimaAlto = Math.min(HOJA.h, Math.ceil((altoUsado(hojas[hojas.length - 1]) + 2 * HOJA.m) / 25) * 25);
// repuestos en el espacio libre (sin agrandar ninguna hoja)
let extras = 0;
for (let ronda = 0; ronda < 3; ronda++) for (const key of REPUESTOS) {
  const t = tipos[key];
  for (let i = 0; i < hojas.length; i++) {
    const hoja = hojas[i], lim = (i === hojas.length - 1 ? ultimaAlto - 2 * HOJA.m : HOJA.h - 2 * HOJA.m) + GAP;
    const p = mejorLugar(hoja, t.w + GAP, t.h + GAP, true);
    if (p && p.y + p.h <= lim + 1e-9) { ocupar(hoja, p); hoja.usadas.push({ key, x: p.x, y: p.y, rot: p.rot, extra: true }); extras++; break; }
  }
}

// numerar
let num = 0;
const resumen = {};
hojas.forEach((hoja, i) => {
  hoja.alto = i === hojas.length - 1 ? ultimaAlto : HOJA.h;
  hoja.usadas.sort((a, b) => a.y - b.y || a.x - b.x).forEach((u) => {
    u.n = ++num;
    const r = resumen[u.key] || (resumen[u.key] = { cant: 0, extra: 0, hojas: new Set() });
    r[u.extra ? 'extra' : 'cant']++; r.hojas.add(i + 1);
  });
});

// ---------- dibujar ----------
const keysUsadas = [...new Set(hojas.flatMap((h) => h.usadas.map((u) => u.key)))];
const defs = keysUsadas.map((k) => {
  const t = tipos[k];
  let inner = t.inner;
  // ids únicos por símbolo
  inner = inner.replace(/id="([^"]+)"/g, (m, id) => `id="${k}-${id}"`).replace(/url\(#([^)]+)\)/g, (m, id) => `url(#${k}-${id})`)
    .replace(/href="#([^"]+)"/g, (m, id) => `href="#${k}-${id}"`);
  return `<symbol id="s-${k}" viewBox="${t.vb}" preserveAspectRatio="none">${inner}</symbol>`;
}).join('');
function svgHoja(hoja, guia) {
  const off = HOJA.m + 0; // las piezas parten en el margen; GAP/2 de aire alrededor de cada una al cortar
  let body = '';
  for (const u of hoja.usadas) {
    const t = tipos[u.key];
    const x = off + u.x, y = off + u.y, bw = u.rot ? t.h : t.w, bh = u.rot ? t.w : t.h;
    const tr = u.rot ? `translate(${x + bw} ${y}) rotate(90)` : `translate(${x} ${y})`;
    if (guia) {
      const oscura = /oscura/.test(u.key);
      body += `<rect x="${x - GAP / 2}" y="${y - GAP / 2}" width="${bw + GAP}" height="${bh + GAP}" fill="${oscura ? '#f4f2ec' : '#1b1c1a'}" stroke="#E39B2D" stroke-width="0.06" stroke-dasharray="0.4 0.25"/>`;
    }
    body += `<use href="#s-${u.key}" width="${t.w}" height="${t.h}" transform="${tr}"/>`;
    if (guia) body += `<g transform="translate(${x + 0.15} ${y + 0.15})"><rect width="${String(u.n).length * 0.62 + 0.4}" height="1.05" rx="0.2" fill="${u.extra ? '#2b8a3e' : '#c62828'}"/>` +
      `<text x="0.2" y="0.82" font-size="0.85" font-family="Arial" font-weight="700" fill="#fff">${u.n}</text></g>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${HOJA.w}cm" height="${hoja.alto}cm" viewBox="0 0 ${HOJA.w} ${hoja.alto}"><defs>${defs}</defs>` +
    (guia ? `<rect width="${HOJA.w}" height="${hoja.alto}" fill="#d9d6cc"/>` : '') + body + '</svg>';
}

(async () => {
  const OUT = path.join(PED, 'dtf');
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
  const browser = await puppeteer.launch({ executablePath: edge, headless: true, args: ['--allow-file-access-from-files', '--edge-skip-compat-layer-relaunch'] });
  const page = await browser.newPage();
  const css = '<style>@page{margin:0}html,body{margin:0;padding:0;background:transparent}svg{display:block}</style>';

  // hojas para la imprenta: PDF vectorial y PNG 300 dpi, sin fondo
  for (let i = 0; i < hojas.length; i++) {
    const h = hojas[i];
    await page.setContent(`<!doctype html><html><head>${css}</head><body>${svgHoja(h, false)}</body></html>`);
    await page.pdf({ path: path.join(OUT, `hoja-${i + 1}-58x${h.alto}cm.pdf`), width: `${HOJA.w}cm`, height: `${h.alto}cm`, printBackground: false, omitBackground: true, margin: { top: 0, bottom: 0, left: 0, right: 0 }, pageRanges: '1' });
    const pxW = Math.round(HOJA.w / 2.54 * 96), pxH = Math.round(h.alto / 2.54 * 96);
    await page.setViewport({ width: pxW, height: pxH, deviceScaleFactor: 300 / 96 });
    await page.screenshot({ path: path.join(OUT, `hoja-${i + 1}-58x${h.alto}cm.png`), omitBackground: true, clip: { x: 0, y: 0, width: pxW, height: pxH } });
  }
  // todo en un PDF (una hoja por página)
  const pags = hojas.map((h) => `<div style="width:${HOJA.w}cm;height:${h.alto}cm;page-break-after:always;overflow:hidden">${svgHoja(h, false)}</div>`).join('');
  await page.setViewport({ width: 1200, height: 800, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html><html><head>${css}<style>@page{size:${HOJA.w}cm ${HOJA.h}cm}</style></head><body>${pags}</body></html>`);
  await page.pdf({ path: path.join(OUT, 'lienzo-completo.pdf'), preferCSSPageSize: true, printBackground: false, omitBackground: true });

  // guía para cortar y planchar
  const filas = Object.keys(tipos).filter((k) => resumen[k]).map((k) => {
    const t = tipos[k], r = resumen[k];
    const nums = hojas.flatMap((h) => h.usadas.filter((u) => u.key === k).map((u) => u.extra ? `<i>${u.n}</i>` : u.n)).join(', ');
    return `<tr><td class="prev ${/oscura/.test(k) ? 'osc' : ''}"><svg viewBox="${t.vb}" style="width:${Math.min(70, t.w * 4)}px">${t.inner.replace(/id="[^"]+"/g, '')}</svg></td>` +
      `<td><b>${t.nota}</b><br><small>${k} · ${t.w} × ${t.h} cm</small></td><td class="c">${r.cant}${r.extra ? ` <span class="ex">+${r.extra}</span>` : ''}</td><td><small>${nums}</small></td></tr>`;
  }).join('');
  const totalPiezas = piezas.length;
  const metros = hojas.reduce((s, h) => s + h.alto, 0) / 100;
  const guiaHojas = hojas.map((h, i) => `<h2>Hoja ${i + 1} · 58 × ${h.alto} cm</h2><div class="hoja">${svgHoja(h, true)}</div>`).join('');
  const guia = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Guía DTF · corte y planchado</title><style>
    body{font:13px/1.45 Arial,sans-serif;color:#1b1c1a;margin:24px;max-width:900px}
    h1{margin:0 0 4px}h2{margin:26px 0 8px;font-size:16px}.k{display:flex;gap:10px;margin:12px 0}.k div{flex:1;border:1px solid #ddd;border-radius:8px;padding:8px 10px}.k b{display:block;font-size:20px}
    .note{background:#FFF2D9;border-left:4px solid #E39B2D;padding:8px 12px;border-radius:6px;margin:10px 0}
    table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:5px 7px;text-align:left;vertical-align:middle}.c{text-align:center;font-weight:700}
    .prev{background:#1b1c1a;text-align:center;width:80px}.prev.osc{background:#fff}.prev svg{display:inline-block}.ex{color:#2b8a3e}i{color:#2b8a3e}
    .hoja svg{width:100%;height:auto;border:1px solid #bbb;page-break-inside:avoid}
    @media print{.hoja{page-break-before:always}}
  </style></head><body>
  <h1>Lienzo DTF · guía para cortar y planchar</h1>
  <p>Esta guía <b>no se imprime en DTF</b>: a la imprenta se mandan los archivos <code>hoja-N-58x…cm.pdf</code> (o los PNG). Aquí cada pieza tiene un número para saber qué es y dónde va.</p>
  <div class="k"><div><b>${hojas.length} hoja${hojas.length > 1 ? 's' : ''}</b>de 58 cm de ancho</div><div><b>${metros.toFixed(2).replace('.', ',')} m</b>lineales en total</div>
  <div><b>${totalPiezas}</b>piezas del pedido</div><div><b>+${extras}</b>repuestos gratis (en espacios libres)</div></div>
  <div class="note"><b>Cortar:</b> entre pieza y pieza hay ${GAP} cm; corta por la mitad (línea punteada naranja) y te queda ~${GAP / 2} cm de borde alrededor de cada logo.<br>
  <b>Planchar:</b> pecho izquierdo (lado del corazón), centro del logo a ~9 cm de la costura del cuello y ~9 cm del centro de la polera. Espalda: centrado, borde de arriba a ~8 cm de la costura del cuello. Etiqueta: cuello interior, centrada, bajo la costura.<br>
  <b>Ojo con la tinta:</b> fondo negro en la guía = logo para polera <b>negra</b>; fondo claro = logo para polera <b>blanca</b>. Algunas piezas están giradas para ahorrar film.<br>
  Números <span style="color:#2b8a3e"><b>verdes</b></span> = repuestos (por si falla un planchado).</div>
  <h2>Qué es cada pieza</h2><table><tr><th></th><th>Pieza · dónde va</th><th>Cant.</th><th>N° en las hojas</th></tr>${filas}</table>
  ${guiaHojas}
  </body></html>`;
  fs.writeFileSync(path.join(OUT, 'guia.html'), guia);
  await page.setViewport({ width: 1000, height: 800, deviceScaleFactor: 1 });
  await page.goto('file:///' + path.join(OUT, 'guia.html').replace(/\\/g, '/'));
  await page.pdf({ path: path.join(OUT, 'guia.pdf'), format: 'A4', printBackground: true, margin: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' } });
  await browser.close();

  console.log(`Acomodo: ${mejor.nombre} · ${hojas.length} hojas (${hojas.map((h) => '58x' + h.alto).join(', ')}) = ${metros} m · ${totalPiezas} piezas + ${extras} repuestos`);
  hojas.forEach((h, i) => {
    const usado = h.usadas.reduce((s, u) => s + area(u.key), 0);
    console.log(`  hoja ${i + 1}: ${h.usadas.length} piezas, ocupa ${(100 * usado / (HOJA.w * h.alto)).toFixed(0)}% del film, alto usado ${altoUsado(h).toFixed(1)} cm`);
  });
  console.log('Listo en', OUT);
})().catch((e) => { console.error(e); process.exit(1); });
