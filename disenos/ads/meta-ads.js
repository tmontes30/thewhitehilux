// Imágenes para Meta Ads (Facebook e Instagram) con las fotos lifestyle reales.
// Uso: node disenos/ads/meta-ads.js [carpeta de salida]
//   por defecto: <TOM>/Meta Ads TWH/imagenes  (fuera del repo; en OneDrive para verlas en el celular)
// Sale: feed 1080x1350 (4:5), historias/reels 1080x1920 (9:16) y tarjetas de carrusel 1080x1080.
// Ojo marca (CLAUDE.md §9): en anuncios NO van fotos con el portalón TOYOTA a la vista.
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const puppeteer = require('puppeteer-core'); // disenos/node_modules
const OUT = process.argv[2] || path.join(ROOT, '..', 'Meta Ads TWH', 'imagenes');
const cat = require(path.join(ROOT, 'web', 'data', 'catalog.js'));
global.window = {}; require(path.join(ROOT, 'web', 'data', 'lifestyle.js'));
const LIFE = Object.fromEntries(window.TWH_LIFE.map((f) => [f.id, f]));
const prod = (id) => cat.products.find((p) => p.id === LIFE[id].p);
const precio = (n) => '$' + n.toLocaleString('es-CL').replace(/,/g, '.');
const url = (f) => 'file:///' + f.replace(/\\/g, '/');
const FUENTES = path.join(ROOT, 'disenos', 'fuentes');
const LOGO = url(path.join(ROOT, 'web', 'assets', 'logos', 'logo-oficial.svg'));
const foto = (id) => url(path.join(ROOT, 'web', 'assets', 'img', 'lifestyle', id + '.jpg'));

// Anuncios de una foto (feed + historia). pos = encuadre vertical de la foto (0 arriba, 100 abajo)
const SOLOS = [
  { id: 8163, pos: 35, t1: 'Poleras off road', t2: 'Tela gruesa · diseños TWH' },
  { id: 8192, pos: 30, t1: 'El diseño va atrás', t2: 'Logo chico adelante, diseño en la espalda' },
  { id: 8303, pos: 40, t1: 'Poleras off road', t2: 'Para el barro, la moto y la ciudad' },
  { id: 8356, pos: 25, t1: 'Poleras TWH', t2: 'Tela gruesa · negras y blancas' },
  { id: 8350, pos: 25, t1: 'Poleras off road', t2: 'Tela gruesa · diseños TWH' },
];
// Carrusel: una tarjeta por modelo (las básicas temprano: son las que tienen más stock)
const CARRUSEL = [8163, 8350, 8129, 8303, 8251, 8407];
// Regalo de Navidad (solo hasta el 24-12: retiro gratis al día siguiente)
const NAVIDAD = { id: 8129, pos: 30 };

const css = `
@font-face{font-family:Bebas;src:url('${url(path.join(FUENTES, 'BebasNeue-Regular.ttf'))}')}
@font-face{font-family:Kanit;src:url('${url(path.join(FUENTES, 'Kanit-BlackItalic.ttf'))}')}
*{box-sizing:border-box;margin:0}
body{width:var(--w);height:var(--h);overflow:hidden;font-family:'Segoe UI',Arial,sans-serif;color:#fff;background:#111}
.f{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.sombra{position:absolute;left:0;right:0;bottom:0;height:46%;background:linear-gradient(transparent,rgba(0,0,0,.82) 62%)}
.arriba{position:absolute;left:0;right:0;top:0;height:22%;background:linear-gradient(rgba(0,0,0,.45),transparent)}
.logo{position:absolute;left:56px;top:var(--top);width:210px}
.txt{position:absolute;left:56px;right:56px;bottom:var(--bot)}
h1{font-family:Bebas;font-weight:400;font-size:118px;line-height:.92;letter-spacing:1px;text-transform:uppercase}
.t2{font-size:36px;font-weight:600;margin-top:12px;opacity:.95}
.pills{display:flex;flex-wrap:wrap;gap:12px;margin-top:22px}
.pill{font-size:30px;font-weight:700;padding:10px 20px;border-radius:99px;background:rgba(255,255,255,.16);border:2px solid rgba(255,255,255,.35)}
.pill.precio{background:#E39B2D;border-color:#E39B2D;color:#111;font-size:38px}
.franjas{height:12px;width:220px;margin-top:20px;background:linear-gradient(#E39B2D 0 33%,#E4572E 33% 66%,#B3202A 66%)}
.card .txt{bottom:48px}.card h1{font-size:96px}.card .pill.precio{font-size:34px}
`;
function pagina(o) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head>
  <body style="--w:${o.w}px;--h:${o.h}px;--top:${o.top}px;--bot:${o.bot}px" class="${o.cls || ''}">
  <img class="f" src="${foto(o.id)}" style="object-position:50% ${o.pos}%"><div class="arriba"></div><div class="sombra"></div>
  <img class="logo" src="${LOGO}">
  <div class="txt"><h1>${o.t1}</h1>${o.t2 ? `<div class="t2">${o.t2}</div>` : ''}<div class="franjas"></div>
  <div class="pills">${o.pills.map((p, i) => `<span class="pill${i === 0 ? ' precio' : ''}">${p}</span>`).join('')}</div></div></body></html>`;
}
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  const b = await puppeteer.launch({ executablePath: edge, headless: true, args: ['--allow-file-access-from-files', '--edge-skip-compat-layer-relaunch'] });
  const p = await b.newPage();
  const tmp = path.join(OUT, '_tmp.html');
  const sacar = async (o, nombre) => {
    await p.setViewport({ width: o.w, height: o.h });
    fs.writeFileSync(tmp, pagina(o));
    await p.goto(url(tmp), { waitUntil: 'networkidle0' });
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: path.join(OUT, nombre), type: 'jpeg', quality: 90 });
    console.log('✓', nombre);
  };
  const base = ['Envío a todo Chile', 'Retiro gratis en Santiago'];
  for (const s of SOLOS) {
    const pr = precio(prod(s.id).price);
    // feed 4:5 · historia 9:16 (texto dentro de la zona segura: Instagram tapa arriba y abajo)
    await sacar({ ...s, w: 1080, h: 1350, top: 50, bot: 64, pills: [pr, ...base] }, `feed-${s.id}.jpg`);
    await sacar({ ...s, w: 1080, h: 1920, top: 250, bot: 360, pills: [pr, ...base] }, `historia-${s.id}.jpg`);
  }
  for (const [i, id] of CARRUSEL.entries()) {
    const pr0 = prod(id);
    await sacar({ id, pos: 30, w: 1080, h: 1080, top: 44, bot: 48, cls: 'card', t1: pr0.name.replace(/^Polera\s+/, ''), pills: [precio(pr0.price), 'Tela gruesa'] }, `carrusel-${i + 1}-${id}.jpg`);
  }
  const n = { ...NAVIDAD, t1: '¿Regalo de última hora?', t2: 'Compra hoy y retira gratis mañana en Las Condes o Lo Barnechea' };
  await sacar({ ...n, w: 1080, h: 1350, top: 50, bot: 64, pills: ['Poleras ' + precio(prod(n.id).price), 'Retiro gratis'] }, 'navidad-feed.jpg');
  await sacar({ ...n, w: 1080, h: 1920, top: 250, bot: 360, pills: ['Poleras ' + precio(prod(n.id).price), 'Retiro gratis'] }, 'navidad-historia.jpg');
  fs.rmSync(tmp, { force: true });
  await b.close();
  console.log('Listo:', OUT);
})().catch((e) => { console.error(e); process.exit(1); });
