// Fotos lifestyle: portada con la franja que se mueve en el inicio, galería de lifestyle.html y visor a pantalla completa.
// Las fotos vienen de data/lifestyle.js (lo genera disenos/lifestyle/preparar.py).
(function () {
  'use strict';
  var L = window.TWH_LIFE || [];
  var DIR = 'assets/img/lifestyle/';
  function esc(s) { return TWH.esc(s); }
  function corto(p) { return p.name.replace(/^Polera\s+/, ''); }
  // solo fotos de productos que están en la tienda (no ocultos)
  function conProducto(products) {
    var by = {};
    products.forEach(function (p) { by[p.id] = p; });
    return L.filter(function (f) { return by[f.p]; }).map(function (f) { return { f: f, p: by[f.p] }; });
  }
  function link(x) { return 'producto.html?id=' + encodeURIComponent(x.p.id) + (x.p.colors.length > 1 ? '&color=' + x.f.color : ''); }
  function alt(x) { return x.p.name + ' ' + (x.f.color === 'blanco' ? 'blanca' : 'negra') + ' en terreno'; }

  // ---------- Visor ----------
  function visor(lista, k) {
    var volver = document.activeElement;
    var d = document.createElement('div');
    d.className = 'lf-box';
    d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-label', 'Foto');
    d.innerHTML = '<button type="button" class="lf-x" aria-label="Cerrar">✕</button>' +
      '<button type="button" class="lf-nav lf-prev" aria-label="Foto anterior">‹</button><div class="lf-img"></div>' +
      '<button type="button" class="lf-nav lf-next" aria-label="Foto siguiente">›</button><div class="lf-bar"></div>';
    document.body.appendChild(d);
    document.documentElement.classList.add('lf-open');
    function ver(n) {
      k = (n + lista.length) % lista.length;
      var x = lista[k];
      d.querySelector('.lf-img').innerHTML = '<img src="' + DIR + x.f.id + '.jpg" alt="' + esc(alt(x)) + '" style="background-image:url(' + DIR + x.f.id + '-s.jpg)" width="' + x.f.w + '" height="' + x.f.h + '">';
      d.querySelector('.lf-bar').innerHTML = '<div><b>' + esc(x.p.name) + '</b>' + TWH.priceHtml(x.p) + (x.f.m ? '<small>' + esc(TWH.quien(x.f, x.p)) + '</small>' : '') + '</div><a class="btn accent" href="' + link(x) + '" data-track="Lifestyle · ver ' + esc(x.p.name) + '">Ver polera</a>';
      [k + 1, k - 1].forEach(function (j) { new Image().src = DIR + lista[(j + lista.length) % lista.length].f.id + '.jpg'; });
    }
    function cerrar() {
      document.removeEventListener('keydown', tecla);
      document.documentElement.classList.remove('lf-open');
      d.remove();
      if (volver && volver.focus) volver.focus({ preventScroll: true });
    }
    function tecla(e) {
      if (e.key === 'Escape') cerrar();
      if (e.key === 'ArrowRight') ver(k + 1);
      if (e.key === 'ArrowLeft') ver(k - 1);
      if (e.key === 'Tab') { // el foco no se sale del visor
        var fs = d.querySelectorAll('button, a'), i = Array.prototype.indexOf.call(fs, document.activeElement);
        e.preventDefault(); fs[(i + (e.shiftKey ? -1 : 1) + fs.length) % fs.length].focus();
      }
    }
    document.addEventListener('keydown', tecla);
    d.addEventListener('click', function (e) {
      if (e.target.closest('.lf-prev')) return ver(k - 1);
      if (e.target.closest('.lf-next')) return ver(k + 1);
      if (e.target.closest('.lf-x') || e.target === d || e.target.classList.contains('lf-img')) cerrar();
    });
    var x0 = null, y0 = 0;
    d.addEventListener('touchstart', function (e) { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; y0 = e.touches[0].clientY; }, { passive: true });
    d.addEventListener('touchend', function (e) {
      if (x0 == null) return;
      var dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) ver(k + (dx < 0 ? 1 : -1));
    }, { passive: true });
    ver(k);
    d.querySelector('.lf-x').focus({ preventScroll: true });
  }

  // ---------- Inicio: franja que avanza sola (se puede arrastrar con el dedo; se detiene al tocarla o con el mouse encima) ----------
  function franja(sec, products) {
    var lista = [], tira = sec.querySelector('.lf-tira'), ids = '';
    function poner(ps) {
      lista = conProducto(ps).filter(function (x) { return x.f.top; }).sort(function (a, b) { return a.f.top - b.f.top; });
      var k = lista.map(function (x) { return x.f.id; }).join();
      if (k !== ids) { ids = k; tira.innerHTML = set(false) + set(true); } // si solo cambió el precio, no se redibuja
    }
    function set(copia) {
      return lista.map(function (x, i) {
        return '<button type="button" class="lf-foto" data-i="' + i + '"' + (copia ? ' tabindex="-1" aria-hidden="true"' : '') + ' style="aspect-ratio:' + (x.f.w > x.f.h ? '3/2' : '2/3') + '" data-track="Lifestyle · foto ' + esc(corto(x.p)) + '">' +
          '<img src="' + DIR + x.f.id + '-s.jpg" alt="' + (copia ? '' : esc(alt(x))) + '" ' + (copia || i > 4 ? 'loading="lazy" ' : '') + 'draggable="false"><span>' + esc(corto(x.p)) + '</span></button>';
      }).join('');
    }
    poner(products);
    tira.addEventListener('click', function (e) {
      var b = e.target.closest('.lf-foto');
      if (b) visor(lista, +b.getAttribute('data-i'));
    });
    var pos = 0, antes = 0, quieto = 0, encima = false, visible = true;
    if (typeof IntersectionObserver === 'function') new IntersectionObserver(function (es) { visible = es[0].isIntersecting; }).observe(sec);
    tira.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') encima = true; });
    tira.addEventListener('pointerleave', function () { encima = false; });
    function pausa() { quieto = Date.now() + 2500; }
    ['touchstart', 'touchmove', 'touchend', 'wheel'].forEach(function (ev) { tira.addEventListener(ev, pausa, { passive: true }); });
    function paso(t) {
      var dt = Math.min(60, t - antes); antes = t;
      if (!lista.length) return requestAnimationFrame(paso);
      var fotos = tira.children, vuelta = fotos[lista.length].offsetLeft - fotos[0].offsetLeft;
      var parada = encima || Date.now() < quieto || document.hidden || !visible || document.documentElement.classList.contains('lf-open') || tira.contains(document.activeElement) && document.activeElement.matches(':focus-visible');
      if (Math.abs(tira.scrollLeft - pos) > 2) pos = tira.scrollLeft; // la movieron a mano
      if (!parada) {
        pos += dt * 0.045;
        if (vuelta > 0 && pos >= vuelta) pos -= vuelta;
        tira.scrollLeft = pos;
      }
      requestAnimationFrame(paso);
    }
    requestAnimationFrame(paso);
    return poner;
  }

  // ---------- Página Lifestyle ----------
  function galeria(box, products) {
    var todas = conProducto(products), modelos = [], porModelo = {};
    todas.forEach(function (x) { if (!porModelo[x.p.id]) { porModelo[x.p.id] = []; modelos.push(x.p); } porModelo[x.p.id].push(x); });
    // en "Todas" se intercalan los modelos
    var mezcla = [];
    for (var v = 0; mezcla.length < todas.length; v++) modelos.forEach(function (p) { if (porModelo[p.id][v]) mezcla.push(porModelo[p.id][v]); });
    var sel = new URLSearchParams(location.search).get('modelo') || '';
    if (!porModelo[sel]) sel = '';
    var chips = document.getElementById('lf-chips'), lista = [], cols = 0;
    function nCols() { return innerWidth < 700 ? 2 : innerWidth < 1100 ? 3 : 4; }
    function pintar() {
      lista = sel ? porModelo[sel] : mezcla;
      cols = nCols();
      var n = cols, hs = [], out = [];
      for (var i = 0; i < n; i++) { hs.push(0); out.push(''); }
      lista.forEach(function (x, i) {
        var c = hs.indexOf(Math.min.apply(null, hs));
        hs[c] += x.f.h / x.f.w;
        out[c] += '<button type="button" class="lf-foto" data-i="' + i + '" style="aspect-ratio:' + x.f.w + '/' + x.f.h + '" data-track="Lifestyle · foto ' + esc(corto(x.p)) + '"><img src="' + DIR + x.f.id + '-s.jpg" alt="' + esc(alt(x)) + '" loading="lazy"><span>' + esc(corto(x.p)) + '</span></button>';
      });
      box.innerHTML = out.map(function (h) { return '<div>' + h + '</div>'; }).join('');
      chips.innerHTML = [{ id: '', name: 'Todas' }].concat(modelos).map(function (p) {
        return '<button type="button" class="lf-chip" data-m="' + esc(p.id) + '" aria-pressed="' + (p.id === sel) + '">' + esc(corto(p)) + '</button>';
      }).join('');
      var ver = document.getElementById('lf-ver');
      ver.innerHTML = sel ? '<a class="btn accent" href="producto.html?id=' + encodeURIComponent(sel) + '">Ver ' + esc(porModelo[sel][0].p.name) + '</a>' : '';
    }
    chips.addEventListener('click', function (e) {
      var b = e.target.closest('.lf-chip'); if (!b) return;
      sel = b.getAttribute('data-m');
      try { history.replaceState(null, '', location.pathname + (sel ? '?modelo=' + encodeURIComponent(sel) : '')); } catch (e2) {}
      var x = chips.scrollLeft; pintar(); chips.scrollLeft = x;
    });
    box.addEventListener('click', function (e) {
      var b = e.target.closest('.lf-foto');
      if (b) visor(lista, +b.getAttribute('data-i'));
    });
    addEventListener('resize', function () { if (nCols() !== cols) pintar(); });
    pintar();
  }

  document.addEventListener('DOMContentLoaded', function () {
    var sec = document.getElementById('hero'), box = document.getElementById('lf-galeria');
    if (document.documentElement.classList.contains('filtered')) sec = null;
    if (!L.length || (!sec && !box)) return;
    // la portada se dibuja al tiro con el catálogo base; al llegar los datos del panel se ajustan precios y ocultos
    var poner = sec && franja(sec, TWH.core.mergeCatalog(window.TWH_DATA, null).products.filter(function (p) { return p.status !== 'oculto'; }));
    TWH.loadData().then(function (d) {
      if (poner) poner(d.products);
      if (box) galeria(box, d.products);
    });
  });
})();
