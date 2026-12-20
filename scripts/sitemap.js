// Mapa del sitio para Google (sitemap.xml): inicio, categorías, productos y páginas de información.
// Lo corre GitHub Actions al publicar:  node scripts/sitemap.js <carpeta del sitio>
'use strict';
const fs = require('fs');
const path = require('path');
const SITE = 'https://thewhitehilux.cavedevz.com/';
const out = process.argv[2] || path.join(__dirname, '..', 'web');
const { products, config } = require(path.join(__dirname, '..', 'web', 'data', 'catalog.js'));
const hoy = new Date().toISOString().slice(0, 10);
const urls = [
  ['', '1.0', 'daily'],
  ...Object.keys(config.categories).map((c) => ['index.html?cat=' + c, '0.9', 'daily']),
  ...products.filter((p) => p.active !== false && p.status !== 'oculto').map((p) => ['producto.html?id=' + encodeURIComponent(p.id), '0.8', 'weekly']),
  ['lifestyle.html', '0.6', 'weekly'], ['nosotros.html', '0.5', 'monthly'], ['seguimiento.html', '0.3', 'monthly'],
  ['terminos.html', '0.2', 'yearly'], ['cambios.html', '0.3', 'yearly'], ['privacidad.html', '0.2', 'yearly'],
];
const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  urls.map(([u, pr, f]) => `  <url><loc>${(SITE + u).replace(/&/g, '&amp;')}</loc><lastmod>${hoy}</lastmod><changefreq>${f}</changefreq><priority>${pr}</priority></url>`).join('\n') +
  '\n</urlset>\n';
fs.writeFileSync(path.join(out, 'sitemap.xml'), xml);
console.log('sitemap.xml:', urls.length, 'direcciones');
