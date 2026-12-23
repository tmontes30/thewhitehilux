// Catálogo, carrito (guardado en el navegador), encabezado y pie compartidos por todas las páginas.
// Los datos base vienen de data/catalog.js (las páginas funcionan abiertas con doble clic) y encima se aplica
// lo editado en el panel de admin (precio, descripción, estado, stock), leído de Firestore: documento tienda/catalogo.
(function () {
  var KEY = 'twh-cart';
  var D = window.TWH_DATA;

  function money(n) { return '$' + Math.round(Number(n) || 0).toLocaleString('es-CL'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // ---------- Datos en vivo (Firestore por REST, sin cargar el SDK) ----------
  function fsValue(v) {
    if (!v) return null;
    if ('stringValue' in v) return v.stringValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return Number(v.doubleValue);
    if ('booleanValue' in v) return v.booleanValue;
    if ('timestampValue' in v) return v.timestampValue;
    if ('mapValue' in v) return fsFields(v.mapValue.fields || {});
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(fsValue);
    return null;
  }
  function fsFields(f) { var o = {}; Object.keys(f).forEach(function (k) { o[k] = fsValue(f[k]); }); return o; }
  function fetchRemote() {
    var F = window.TWH_FIREBASE;
    if (!F || !F.projectId || !window.fetch) return Promise.resolve(null);
    var base = F.useEmulators ? 'http://127.0.0.1:8080' : 'https://firestore.googleapis.com';
    var url = base + '/v1/projects/' + F.projectId + '/databases/(default)/documents/tienda/catalogo' + (F.apiKey && !F.useEmulators ? '?key=' + F.apiKey : '');
    var timeout = new Promise(function (res) { setTimeout(function () { res(null); }, 4000); });
    var req = fetch(url, { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return j && j.fields ? fsFields(j.fields) : null; })
      .catch(function () { return null; });
    return Promise.race([req, timeout]);
  }
  var dataPromise = null;
  function loadData(opts) {
    if (!D) return Promise.reject(new Error('Falta data/catalog.js'));
    if (!dataPromise) {
      dataPromise = fetchRemote().then(function (remote) {
        var m = window.TWHCore.mergeCatalog(D, remote);
        m.live = !!remote;
        m.all = m.products;
        return m;
      });
    }
    return dataPromise.then(function (m) {
      return {
        products: m.all.filter(function (p) { return p.status !== 'oculto'; }),
        config: m.config,
        settings: m.settings,
        live: m.live
      };
    });
  }

  // Imagen de un producto: foto real si existe, si no la prenda dibujada con el logo
  function imagesFor(p, color) {
    return window.TWHCore.orderedImages(p, color); // poleras y polerones: frente primero
  }
  function usesImages(p, color) { return imagesFor(p, color).length > 0; }
  // Fotos lifestyle del producto en ese color (data/lifestyle.js): van después de las fotos de la prenda
  // Fotos reales extra que no salen de la sesión lifestyle (no aparecen en lifestyle.html)
  var EXTRA = { 'sticker-twh': [{ id: 'stickers-twh', w: 1448, h: 1086 }] };
  function lifeFor(p, color) {
    return (window.TWH_LIFE || []).filter(function (f) { return f.p === p.id && f.color === (color || p.colors[0]); }).concat(EXTRA[p.id] || []);
  }
  // Regalo: 2 stickers por pedido que lleve al menos una polera (solo se muestra; no cambia el precio)
  var REGALO = { texto: '2 stickers de regalo', foto: 'assets/img/lifestyle/stickers-twh-s.jpg' };
  function regalo(p) { return !!p && p.type === 'polera' && p.status !== 'proximamente'; }
  // Estatura y talla de quien modela, sobre cada foto lifestyle
  var MUJER = 'Mujer de 1,70 m usando talla M', HOMBRE = 'Hombre de 1,74 m usando talla XL';
  function quien(f) { return { hombre: HOMBRE, mujer: MUJER, ambos: HOMBRE + ' · ' + MUJER }[f.m] || ''; }
  function lifeHtml(f, p, big) {
    var b = 'assets/img/lifestyle/' + f.id, alt = esc(p.name + ' en terreno'), ancha = f.w > f.h;
    return '<span class="photo' + (ancha ? ' ancha' : '') + '">' + (big && ancha ? '<img class="fondo" src="' + b + '-s.jpg" alt="">' : '') +
      '<img src="' + b + (big ? '' : '-s') + '.jpg" alt="' + alt + '"' + (big ? '' : ' loading="lazy"') + '>' + (big && f.m ? '<span class="quien">' + esc(quien(f)) + '</span>' : '') + '</span>';
  }
  function picture(p, i, color, big) {
    var imgs = imagesFor(p, color);
    var base = imgs.length ? imgs.length : p.views.length;
    var lf = i >= base ? lifeFor(p, color)[i - base] : null;
    if (lf) return lifeHtml(lf, p, big);
    if (imgs.length) {
      var src = imgs[Math.min(i || 0, imgs.length - 1)];
      return '<img src="' + esc(src) + '" alt="' + esc(p.name) + '" loading="lazy">';
    }
    var v = p.views[Math.min(i || 0, p.views.length - 1)];
    return TWHMock.mock(v, color || p.colors[0] || 'negro', p.name);
  }
  function pictureCount(p, color) { return (usesImages(p, color) ? imagesFor(p, color).length : p.views.length) + lifeFor(p, color).length; }

  // Repara textos con tildes rotas ("Ãšnica" → "Única"): pasaba con el link del correo de carrito abandonado.
  function fixText(s) { s = String(s == null ? '' : s); if (!/[ÃÂ]/.test(s)) return s; var W = '\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178'; try { return decodeURIComponent(s.replace(/[\s\S]/g, function (c) { var n = c.charCodeAt(0); if (n > 255) { var i = W.indexOf(c); if (i < 0) throw 0; n = 128 + i; } return '%' + (n < 16 ? '0' : '') + n.toString(16); })); } catch (e) { return s; } }
  function read() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || '[]');
      if (!Array.isArray(v)) return [];
      v.forEach(function (x) { if (x && x.size) x.size = fixText(x.size); });
      return v;
    } catch (e) { return []; }
  }
  function write(items) {
    try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) {}
    updateBadge();
  }
  function sameLine(a, b) { return a.id === b.id && a.size === b.size && (a.color || '') === (b.color || '') && (a.design || '') === (b.design || ''); }
  var Cart = {
    items: read,
    add: function (line) {
      var items = read();
      var found = items.filter(function (x) { return sameLine(x, line); })[0];
      if (found) found.qty = Math.min(10, found.qty + line.qty);
      else items.push({ id: line.id, size: line.size, color: line.color || '', design: line.design || '', qty: line.qty });
      write(items);
    },
    setQty: function (i, q) { var items = read(); if (!items[i]) return; items[i].qty = Math.max(1, Math.min(10, q)); write(items); },
    remove: function (i) { var items = read(); items.splice(i, 1); write(items); },
    clear: function () { write([]); },
    count: function () { return read().reduce(function (s, x) { return s + (x.qty || 0); }, 0); }
  };
  function updateBadge() {
    var el = document.getElementById('cart-count');
    if (!el) return;
    var n = Cart.count();
    el.textContent = n; el.hidden = n === 0;
  }

  var ICON = {
    search: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
    ig: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor"/></svg>',
    cart: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 4h2l2.4 11h11.2L21 8H6.2"/><circle cx="9" cy="19" r="1.5"/><circle cx="18" cy="19" r="1.5"/></svg>'
  };

  function renderChrome() {
    var h = document.getElementById('site-header');
    var params = new URLSearchParams(location.search);
    if (h) {
      var cats = D ? D.config.categories : {};
      var free = D && D.config.freeShippingFrom;
      // menú en el que está el cliente (en una ficha, la categoría del producto)
      var ficha = /producto/.test(location.pathname) && D ? D.products.filter(function (p) { return p.id === params.get('id'); })[0] : null;
      var aqui = ficha ? ficha.type : params.get('cat');
      h.innerHTML =
        (D && D.config.dropNote ? '<div class="notice">' + esc(D.config.dropNote) + '</div>' : '') +
        '<header class="head"><div class="wrap head-row">' +
        '<a class="brand" href="index.html" aria-label="The White Hilux, inicio"><img src="assets/logos/logo-oficial.svg" alt="The White Hilux · 4WD Race Dept."></a>' +
        '<form class="search" action="index.html" role="search"><input name="q" id="q" placeholder="Buscar poleras, polerones, jockeys…" aria-label="Buscar productos" value="' + esc(params.get('q') || '') + '"><button aria-label="Buscar">' + ICON.search + '</button></form>' +
        '<div class="head-actions">' +
        '<a class="icon-link" href="https://www.instagram.com/the.whitehilux/" target="_blank" rel="noopener" aria-label="Instagram">' + ICON.ig + '<span class="label">Instagram</span></a>' +
        '<a class="icon-link" href="carrito.html" aria-label="Carrito">' + ICON.cart + '<span class="label">Carrito</span><span class="badge" id="cart-count" hidden>0</span></a>' +
        '</div></div><nav class="wrap cats" aria-label="Categorías"><a href="index.html"' + (document.getElementById('productos') && !params.get('cat') && !params.get('q') && !params.get('estado') ? ' aria-current="page"' : '') + '>Todo</a>' +
        Object.keys(cats).map(function (k) { return '<a href="index.html?cat=' + k + '"' + (aqui === k ? ' aria-current="page"' : '') + '>' + esc(cats[k]) + '</a>' +
          (k === 'neumaticos' ? '<a href="lifestyle.html"' + (/lifestyle/.test(location.pathname) ? ' aria-current="page"' : '') + '>Lifestyle</a>' : ''); }).join('') + // Lifestyle va después de Neumáticos
        '<a href="nosotros.html"' + (/nosotros/.test(location.pathname) ? ' aria-current="page"' : '') + '>Nosotros</a><a href="seguimiento.html"' + (/seguimiento/.test(location.pathname) ? ' aria-current="page"' : '') + '>Sigue tu pedido</a><span class="spacer"></span>' + (free ? '<span class="ship-note">Envío a todo Chile</span>' : '') +
        '</nav><div class="stripes"></div></header>';
    }
    var f = document.getElementById('site-footer');
    if (f) {
      var c2 = D ? D.config.categories : {};
      f.innerHTML = '<footer class="foot"><div class="wrap foot-in">' +
        '<div><img src="assets/logos/logo-oficial.svg" alt="The White Hilux · 4WD Race Dept."><p>Merch off road de @the.whitehilux.</p></div>' +
        '<div><h4>Tienda</h4>' + Object.keys(c2).map(function (k) { return '<a href="index.html?cat=' + k + '">' + esc(c2[k]) + '</a>'; }).join('') + '</div>' +
        '<div><h4>Ayuda</h4><a href="seguimiento.html"><b>Sigue tu pedido</b></a><a href="lifestyle.html">Lifestyle</a><a href="nosotros.html">Nosotros</a><a href="carrito.html">Mi carrito</a>' +
        (D && D.config.whatsapp ? '<a class="foot-wa" href="https://wa.me/' + D.config.whatsapp + '?text=' + encodeURIComponent('Hola! Vengo de la tienda The White Hilux y tengo una consulta') + '" target="_blank" rel="noopener">' + WA_ICON + 'WhatsApp</a>' : '') +
        (D && D.config.email ? '<a href="mailto:' + esc(D.config.email) + '">✉ ' + esc(D.config.email) + '</a>' : '') +
        '<a href="https://www.instagram.com/the.whitehilux/" target="_blank" rel="noopener">Instagram @the.whitehilux</a></div>' +
        '<div><h4>Legal</h4><a href="terminos.html">Términos y condiciones</a><a href="cambios.html">Cambios y devoluciones</a><a href="privacidad.html">Privacidad</a></div>' +
        '</div><div class="wrap foot-bottom"><span>© The White Hilux</span><span>Pagos procesados por Mercado Pago · Hilux es marca de Toyota; no estamos afiliados</span></div></footer>';
    }
    updateBadge();
    // en el celular el menú se desliza: deja a la vista el menú actual
    var nav = h && h.querySelector('.cats'), act = nav && nav.querySelector('[aria-current]');
    if (act && nav.scrollWidth > nav.clientWidth) nav.scrollLeft += act.getBoundingClientRect().left - nav.getBoundingClientRect().left - 60;
    renderWhatsApp();
  }

  // ---------- Botón flotante de WhatsApp ----------
  var WA_ICON = '<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="#fff" d="M16.04 3C9 3 3.3 8.68 3.3 15.7c0 2.24.59 4.43 1.71 6.36L3.2 28.8l6.92-1.8a12.8 12.8 0 0 0 5.92 1.48h.01c7.03 0 12.75-5.7 12.75-12.72C28.8 8.7 23.07 3 16.04 3Zm0 23.3h-.01c-1.9 0-3.77-.51-5.4-1.48l-.39-.23-4.1 1.07 1.1-3.99-.26-.41a10.5 10.5 0 0 1-1.62-5.6c0-5.84 4.77-10.6 10.67-10.6 2.85 0 5.53 1.1 7.54 3.11a10.5 10.5 0 0 1 3.12 7.5c0 5.84-4.78 10.6-10.65 10.6Zm5.84-7.94c-.32-.16-1.89-.93-2.18-1.03-.3-.11-.51-.16-.72.16-.22.32-.83 1.03-1.02 1.24-.19.21-.37.24-.69.08-.32-.16-1.35-.5-2.57-1.58a9.6 9.6 0 0 1-1.78-2.2c-.19-.32-.02-.49.14-.65.14-.14.32-.37.48-.56.16-.18.21-.31.32-.52.1-.21.05-.4-.03-.56-.08-.16-.72-1.72-.98-2.36-.26-.62-.53-.53-.72-.54h-.62c-.21 0-.56.08-.85.4-.29.31-1.12 1.09-1.12 2.66 0 1.57 1.15 3.08 1.31 3.3.16.2 2.25 3.43 5.46 4.81.76.33 1.36.52 1.82.67.77.24 1.46.2 2.01.12.61-.09 1.89-.77 2.15-1.51.27-.74.27-1.38.19-1.51-.08-.13-.29-.21-.61-.37Z"/></svg>';
  function renderWhatsApp() {
    var num = D && D.config.whatsapp;
    if (!num || document.querySelector('.wa-float')) return;
    var msg = 'Hola! Vengo de la tienda The White Hilux y tengo una consulta';
    if (/producto/.test(location.pathname)) {
      var t = document.title.split(' · ')[0];
      if (t && t !== 'Producto') msg = 'Hola! Vi la ' + t + ' en la tienda y tengo una consulta';
    } else if (/carrito/.test(location.pathname)) {
      msg = 'Hola! Tengo una consulta sobre mi compra en la tienda The White Hilux';
    }
    var a = document.createElement('a');
    a.className = 'wa-float';
    a.target = '_blank';
    a.rel = 'noopener';
    a.setAttribute('aria-label', 'Escríbenos por WhatsApp');
    a.title = 'Escríbenos por WhatsApp';
    a.innerHTML = WA_ICON;
    // el mensaje se arma al hacer clic (en la ficha el título del producto se carga después)
    a.addEventListener('click', function () {
      var m = msg;
      if (/producto/.test(location.pathname)) {
        var t2 = document.title.split(' · ')[0];
        if (t2 && t2 !== 'Producto') m = 'Hola! Vi la ' + t2 + ' en la tienda y tengo una consulta';
      }
      a.href = 'https://wa.me/' + num + '?text=' + encodeURIComponent(m);
    });
    a.href = 'https://wa.me/' + num + '?text=' + encodeURIComponent(msg);
    document.body.appendChild(a);
  }

  // Precio con oferta: tachado + porcentaje
  function priceHtml(p, cls) {
    // Productos a cotizar (neumáticos): "A cotizar", o "Desde $X" si en el panel se puso un precio de referencia
    if (p.cotizar) {
      if (!p.price) return '<span class="' + (cls || 'price') + ' cotizar">A cotizar</span>';
      return (p.compareAt ? '<span class="price-old">' + money(p.compareAt) + '</span>' : '') +
        '<span class="' + (cls || 'price') + '"><small class="desde">Desde</small> ' + money(p.price) + (p.compareAt ? ' <em class="off">' + p.offerPct + '% OFF</em>' : '') + '</span>';
    }
    if (!p.compareAt) return '<span class="' + (cls || 'price') + '">' + money(p.price) + '</span>';
    return '<span class="price-old">' + money(p.compareAt) + '</span><span class="' + (cls || 'price') + '">' + money(p.price) + ' <em class="off">' + p.offerPct + '% OFF</em></span>';
  }

  // ---------- Visitas (anónimas): qué se mira y qué se toca, sumado por día en el panel (pestaña Cliente) ----------
  // Se manda a la función "evento" en lotes. No se guarda nada de la persona. No cuenta: el navegador del admin
  // (marcado al entrar al panel), robots, navegadores automáticos ni la página abierta con doble clic.
  var Q = [];
  var flushT = null;
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function ss(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (e) { return null; } }
  var trackOff = location.protocol === 'file:' || ls('twh-admin') === '1' || navigator.webdriver || /bot|crawl|spider|slurp|lighthouse|headless/i.test(navigator.userAgent);
  function flush() {
    clearTimeout(flushT); flushT = null;
    if (!Q.length || !window.TWH_FIREBASE) return;
    var body = JSON.stringify({ e: Q.splice(0, 40) });
    var url = window.TWH_FIREBASE.apiBase + '/evento';
    try {
      if (!(navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: 'text/plain' })))) {
        fetch(url, { method: 'POST', body: body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(function () {});
      }
    } catch (e) { /* sin conexión: se pierde el conteo, no importa */ }
    if (Q.length) flush();
  }
  function track(g, k) {
    if (trackOff || !k) return;
    Q.push([g, String(k).slice(0, 60)]);
    if (!flushT) flushT = setTimeout(flush, 2500);
  }
  // paso del embudo: una vez por sesión (visita)
  function paso(p) { if (ss('twh-f-' + p)) return; ss('twh-f-' + p, '1'); track('embudo', p); }
  function pagina() {
    var n = (location.pathname.split('/').pop() || 'index.html').replace('.html', '') || 'index';
    var q = new URLSearchParams(location.search);
    if (n === 'index') return q.get('q') ? 'busqueda' : q.get('cat') ? 'categoria:' + q.get('cat') : q.get('estado') ? 'estado:' + q.get('estado') : 'inicio';
    return n;
  }
  function fuente() {
    var q = new URLSearchParams(location.search);
    var u = (q.get('utm_source') || '').toLowerCase();
    // anuncios pagados (Meta Ads: utm_source={{site_source_name}}&utm_medium=paid) se cuentan aparte de lo orgánico
    var pago = /^(paid|ads|cpc|pago)$/.test((q.get('utm_medium') || '').toLowerCase());
    var r = '';
    try { r = document.referrer ? new URL(document.referrer).hostname.toLowerCase() : ''; } catch (e) { r = ''; }
    if (r === location.hostname) return '';
    var s = u || r;
    if (!s) return 'Directo';
    if (/instagram|^ig$/.test(s)) return pago ? 'Meta Ads · Instagram' : 'Instagram';
    if (/facebook|fb\.|^fb$/.test(s)) return pago ? 'Meta Ads · Facebook' : 'Facebook';
    if (pago && /^(msg|an|meta)$/.test(s)) return 'Meta Ads · otros';
    if (/whatsapp|wa\.me|^wa$/.test(s)) return 'WhatsApp';
    if (/google/.test(s)) return 'Google';
    if (/tiktok/.test(s)) return 'TikTok';
    if (/mercadopago|mercadolibre/.test(s)) return 'Mercado Pago';
    return s.replace(/^www\./, '').slice(0, 40);
  }
  function rotulo(el) {
    var t = el.getAttribute('data-track') || el.getAttribute('aria-label') || el.title || el.textContent || '';
    t = t.replace(/\s+/g, ' ').trim();
    if (el.classList.contains('item')) t = 'Tarjeta de producto';
    else if (el.classList.contains('cat-tile')) t = 'Acceso ' + (el.querySelector('b') ? el.querySelector('b').textContent : '');
    else if (el.classList.contains('wa-float')) t = 'WhatsApp (botón flotante)';
    else if (el.closest('.thumbs')) t = 'Miniatura de foto';
    else if (el.classList.contains('qf-size')) t = 'Filtro de talla';
    else if (el.classList.contains('qf-color')) t = 'Filtro de color';
    var ZONAS = { inicio: 'Inicio', categoria: 'Categoría', busqueda: 'Búsqueda', estado: 'Próximamente', producto: 'Ficha', carrito: 'Carrito', gracias: 'Gracias', seguimiento: 'Seguimiento', nosotros: 'Nosotros', lifestyle: 'Lifestyle' };
    var pg = pagina().split(':')[0];
    var zona = el.closest('header') ? 'Menú' : el.closest('footer') ? 'Pie' : ZONAS[pg] || pg;
    return (zona + ' · ' + t).slice(0, 60);
  }
  function iniciarVisitas() {
    if (trackOff) return;
    var hoy = window.TWHCore ? window.TWHCore.todayCL() : new Date().toISOString().slice(0, 10);
    if (ls('twh-vd') !== hoy) { ls('twh-vd', hoy); track('embudo', 'visitantes'); }
    if (!ss('twh-s')) {
      ss('twh-s', '1');
      track('embudo', 'sesiones');
      var f = fuente();
      if (f) track('fuente', f);
      track('disp', /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || window.matchMedia('(max-width: 760px)').matches ? 'Celular' : 'Computador');
    }
    track('pv', pagina());
    document.addEventListener('click', function (e) {
      var v = e.target.closest && e.target.closest('[data-vacia]');
      if (v) track('vacia', v.getAttribute('data-vacia'));
      var el = e.target.closest && e.target.closest('a, button, [data-track], select, summary');
      if (el && el.tagName !== 'SELECT') track('click', rotulo(el));
    }, true);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(); });
  }
  // el carrito cuenta "agregado al carro" para el producto y el paso del embudo
  var cartAdd = Cart.add;
  Cart.add = function (line) { cartAdd(line); track('cart', line.id); paso('carrito'); };

  // ---------- Popup de bienvenida: 10% en la primera compra a cambio del correo ----------
  // Sale una vez por navegador (si lo cierran, vuelve a los 14 días; nunca si ya se suscribió o compró). Solo en inicio,
  // fichas y Nosotros, a los 5 s (o al querer salir con el mouse en el PC). ?popup=1 lo muestra al tiro (para probar).
  // El código lo entrega y lo valida la función "suscribir"; en el carrito se aplica solo con ese mismo correo.
  var POP = 'twh-pop', BIEN = 'twh-bienvenida';
  function popEstado() { try { return JSON.parse(ls(POP) || 'null'); } catch (e) { return null; } }
  function popDebeSalir() {
    if (/[?&]popup=1/.test(location.search)) return true;
    var f = location.pathname.split('/').pop();
    if (f && !/^(index|producto|nosotros|lifestyle)(\.html)?$/.test(f)) return false;
    if (navigator.webdriver || /bot|crawl|spider|slurp|lighthouse|headless/i.test(navigator.userAgent)) return false;
    var e = popEstado();
    if (!e) return true;
    if (e.st === 'cerrado') return Date.now() - (e.t || 0) > 14 * 864e5;
    return false;
  }
  function popup() {
    if (!popDebeSalir() || document.getElementById('twh-pop')) return;
    var shown = false;
    function show() {
      if (shown || document.getElementById('twh-pop')) return;
      if (document.querySelector('.lightbox:not([hidden]), dialog[open]')) return;
      shown = true;
      var d = document.createElement('div');
      d.id = 'twh-pop'; d.className = 'pop'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-labelledby', 'pop-t');
      d.innerHTML = '<div class="pop-in"><button type="button" class="pop-x" aria-label="Cerrar" data-track="Popup · cerrar">✕</button>' +
        '<div class="pop-top"><img src="assets/logos/logo-oficial.svg" alt="The White Hilux"><div class="pop-stripes"><i></i><i></i><i></i></div></div>' +
        '<div class="pop-body" id="pop-form-box"><p class="pop-kick">Bienvenido al club</p><h2 id="pop-t"><b>10% OFF</b><span>en tu primera compra</span></h2>' +
        '<p class="pop-txt">Déjanos tu correo y recibe tu código de descuento.</p>' +
        '<form class="pop-form" novalidate><input type="email" id="pop-mail" autocomplete="email" inputmode="email" placeholder="tu@correo.com" aria-label="Tu correo" required>' +
        '<button type="submit" class="btn" data-track="Popup · quiero mi 10%">Quiero mi 10%</button></form>' +
        '<p class="pop-err" id="pop-err" hidden></p>' +
        '<button type="button" class="pop-no" data-track="Popup · no gracias">No, gracias</button>' +
        '<p class="pop-legal">Válido para la primera compra con ese correo. Te podemos escribir con novedades de TWH; ver <a href="privacidad.html">privacidad</a>.</p></div></div>';
      document.body.appendChild(d);
      document.documentElement.classList.add('pop-open');
      setTimeout(function () { d.classList.add('on'); }, 10);
      var mail = d.querySelector('#pop-mail');
      if (!matchMedia('(max-width: 700px)').matches) mail.focus();
      function close(st) {
        if (st) ls(POP, JSON.stringify({ st: st, t: Date.now() }));
        d.classList.remove('on');
        document.documentElement.classList.remove('pop-open');
        document.removeEventListener('keydown', onKey);
        setTimeout(function () { d.remove(); }, 250);
      }
      function onKey(e) { if (e.key === 'Escape') close(popEstado() && popEstado().st === 'suscrito' ? '' : 'cerrado'); }
      document.addEventListener('keydown', onKey);
      d.addEventListener('click', function (e) {
        if (e.target === d || e.target.closest('.pop-x') || e.target.closest('.pop-no') || e.target.closest('.pop-go')) {
          var sus = popEstado() && popEstado().st === 'suscrito';
          close(sus ? '' : 'cerrado');
        }
        var cp = e.target.closest('.pop-copy');
        if (cp) {
          var code = cp.getAttribute('data-code');
          (navigator.clipboard ? navigator.clipboard.writeText(code) : Promise.reject()).then(function () { cp.textContent = '¡Copiado!'; }, function () { cp.textContent = code; });
        }
      });
      d.querySelector('form').addEventListener('submit', function (e) {
        e.preventDefault();
        var email = mail.value.trim().toLowerCase(), err = d.querySelector('#pop-err'), btn = d.querySelector('.pop-form .btn');
        err.hidden = true;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { err.textContent = 'Revisa tu correo: no parece válido.'; err.hidden = false; return; }
        if (location.protocol === 'file:') { err.textContent = 'Esto funciona en la tienda publicada.'; err.hidden = false; return; }
        btn.disabled = true; btn.textContent = 'Un momento…';
        fetch(window.TWH_FIREBASE.apiBase + '/suscribir', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email, fuente: 'popup' }) })
          .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, status: r.status, j: j }; }); })
          .then(function (res) {
            if (!res.ok) {
              if (res.status === 409) ls(POP, JSON.stringify({ st: 'cliente', t: Date.now() }));
              throw new Error(res.j.error || 'No pudimos guardar tu correo. Intenta de nuevo.');
            }
            ls(POP, JSON.stringify({ st: 'suscrito', t: Date.now() }));
            ls(BIEN, JSON.stringify({ email: email, code: res.j.code }));
            // deja el correo listo en el carrito
            try { var dr = JSON.parse(localStorage.getItem('twh-checkout') || '{}'); if (!dr.email) { dr.email = email; localStorage.setItem('twh-checkout', JSON.stringify(dr)); } } catch (e2) {}
            track('click', 'Popup · suscrito');
            d.querySelector('#pop-form-box').innerHTML = '<p class="pop-kick">¡Listo!</p><h2 id="pop-t"><b>' + esc(res.j.label || '10%') + ' OFF</b><span>tu código es</span></h2>' +
              '<p class="pop-code"><b>' + esc(res.j.code) + '</b><button type="button" class="pop-copy" data-code="' + esc(res.j.code) + '">Copiar</button></p>' +
              '<p class="pop-txt">Úsalo en el carrito con <b>' + esc(email) + '</b>. ' + (Cart.count() ? 'Ya lo dejamos listo para aplicarse.' : 'Te lo mandamos también a tu correo.') + '</p>' +
              '<button type="button" class="btn pop-go">Seguir comprando</button>';
          })
          .catch(function (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; btn.textContent = 'Quiero mi 10%'; });
      });
    }
    if (/[?&]popup=1/.test(location.search)) return show();
    setTimeout(show, 5000);
    document.addEventListener('mouseout', function (e) { if (!e.relatedTarget && e.clientY < 8 && Date.now() - t0 > 2500) show(); });
  }
  var t0 = Date.now();

  document.addEventListener('DOMContentLoaded', renderChrome);
  document.addEventListener('DOMContentLoaded', iniciarVisitas);
  document.addEventListener('DOMContentLoaded', popup);

  window.TWH = { core: window.TWHCore, loadData: loadData, Cart: Cart, money: money, esc: esc, picture: picture, pictureCount: pictureCount, lifeFor: lifeFor, REGALO: REGALO, regalo: regalo, quien: quien, MUJER: MUJER, updateBadge: updateBadge, ICON: ICON, WA_ICON: WA_ICON, priceHtml: priceHtml, track: track, paso: paso };
})();
