// Panel de admin de The White Hilux: pedidos, alertas de entrega, productos (precio, descripción, estado) y stock.
// Datos en Firestore: tienda/catalogo (lo que se edita aquí, lo lee la tienda) y pedidos/* (los crean las funciones).
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js';
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithEmailAndPassword, signOut, onAuthStateChanged, connectAuthEmulator
} from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js';
import {
  getFirestore, connectFirestoreEmulator, doc, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot, collection, query, orderBy,
  limit, increment, FieldPath, serverTimestamp, deleteField, getDocs, writeBatch
} from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js';

const F = window.TWH_FIREBASE;
const C = window.TWHCore;
const BASE = window.TWH_DATA;
const CFG = BASE.config;

const app = initializeApp({ apiKey: F.apiKey || 'demo-key', authDomain: F.authDomain, projectId: F.projectId, appId: F.appId || undefined });
const auth = getAuth(app);
const db = getFirestore(app);
if (F.useEmulators) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}
const CATALOG = doc(db, 'tienda', 'catalogo');
const PAID = ['pagado', 'preparando', 'despachado', 'entregado'];
const COURIERS = ['Starken', 'Chilexpress', 'Blue Express', 'Correos de Chile', 'Despacho propio', 'Otro'];
const TABS = ['pedidos', 'ventas', 'utilidades', 'clientes', 'cliente', 'contactos', 'productos', 'compras', 'descuentos', 'configurador', 'ajustes'];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => { const v = Math.round(Number(n) || 0); return (v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('es-CL'); };
const fmtDate = (ymd) => (ymd ? ymd.split('-').reverse().join('-') : '—');
const plural = (n, a, b) => n + ' ' + (n === 1 ? a : b);

let raw = null; // documento tienda/catalogo tal cual
let data = C.mergeCatalog(BASE, null); // catálogo mezclado
let orders = [];
let coupons = [];
let compras = [];
let carts = [];
let subs = []; // suscritos al 10% de bienvenida (popup de la tienda)
let clientesDb = {}; // clientes/{id}: datos editados a mano (mandan sobre lo que viene en los pedidos)
let ctFilter = 'todos';
let orderFilter = 'abiertos';
let prodFilter = 'todos';
let prodCat = 'todas';
const dirty = new Set(); // productos con cambios sin guardar
const unsubs = [];

function toast(msg, err) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast' + (err ? ' err' : '');
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), err ? 6000 : 2600);
}
// Mientras Firebase confirma la sesión y llegan los datos se muestra un círculo de carga (no la pantalla de login)
function booted() {
  $('boot').hidden = true;
  $('main').classList.remove('booting');
}
function fail(err) {
  booted();
  console.error(err);
  toast(err && err.code === 'permission-denied' ? 'Sin permiso: entra con la cuenta de admin.' : 'No se pudo guardar: ' + (err.message || err), true);
}

// ---------- Login ----------
$('login-btn').addEventListener('click', async () => {
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (err) {
    if (err.code !== 'auth/popup-closed-by-user') toast('No se pudo entrar: ' + err.message, true);
  }
});
$('logout').addEventListener('click', () => signOut(auth));

// Solo en emuladores (localhost): entrar sin Google para probar
if (F.useEmulators && new URLSearchParams(location.search).has('emu-login')) {
  signInWithEmailAndPassword(auth, F.admins[0], 'emulador-twh').catch((e) => toast(e.message, true));
}

onAuthStateChanged(auth, async (user) => {
  unsubs.splice(0).forEach((u) => u());
  const isAdmin = user && user.emailVerified && F.admins.includes((user.email || '').toLowerCase());
  $('login').hidden = !!isAdmin;
  $('tabs').hidden = !isAdmin;
  $('mnav').hidden = !isAdmin;
  $('msheet-who').textContent = user ? user.email : '';
  $('who').hidden = !user;
  $('who-email').textContent = user ? user.email : '';
  TABS.forEach((t) => ($('tab-' + t).hidden = true));
  if (!isAdmin) booted();
  // este navegador es del admin: la tienda no cuenta sus visitas en la pestaña Cliente
  // (salvo que el admin haya pedido contarlo, para probar: interruptor en la pestaña Cliente)
  if (isAdmin) { try { if (localStorage.getItem('twh-contar') !== '1') localStorage.setItem('twh-admin', '1'); } catch (e) { /* sin almacenamiento */ } }
  if (user && !isAdmin) {
    $('login-msg').textContent = `La cuenta ${user.email} no tiene acceso al panel.`;
    $('login-btn').textContent = 'Entrar con otra cuenta';
    return;
  }
  if (!user) return;
  try {
    const snap = await getDoc(CATALOG);
    if (!snap.exists()) await setDoc(CATALOG, { products: {}, settings: { ...C.DEFAULT_SETTINGS } });
    // Migración (2026-11-18): entrega con rango de fechas, regiones 5 días y retiro con hora de corte
    else if (snap.data().settings && snap.data().settings.rangeDays == null) {
      await updateDoc(CATALOG, 'settings.deliveryDaysRegiones', 5, 'settings.rangeDays', 1, 'settings.pickupCutoff', '06:30');
    }
  } catch (err) {
    return fail(err);
  }
  unsubs.push(
    onSnapshot(CATALOG, (s) => {
      raw = s.data() || {};
      data = C.mergeCatalog(BASE, raw);
      booted();
      if (!visitas && !loadVisitas.started) { loadVisitas.started = true; loadVisitas(); }
      renderProducts();
      renderSettings();
      renderOrders();
      renderSales();
      renderDiscounts();
      renderBuys();
      renderProfit();
    }, fail),
    onSnapshot(doc(db, 'privado', 'utilidades'), (s) => {
      if (s.exists()) profitCfg = { ...profitCfg, ...s.data() };
      renderProfit();
    }, fail),
    onSnapshot(collection(db, 'compras'), (s) => {
      compras = s.docs.map((d) => ({ ...d.data(), key: d.id }));
      renderBuys();
      renderInvKpis();
      renderProfit();
    }, fail),
    onSnapshot(query(collection(db, 'pedidos'), orderBy('createdAt', 'desc'), limit(2000)), (s) => {
      orders = s.docs.map((d) => ({ ...d.data(), id: d.id }));
      renderOrders();
      renderAnalysis();
      renderContacts();
      renderClientes();
      renderSales();
      renderProfit();
    }, fail),
    onSnapshot(collection(db, 'clientes'), (s) => {
      clientesDb = {};
      s.docs.forEach((d) => { clientesDb[d.id] = d.data(); });
      renderClientes();
    }, fail),
    onSnapshot(collection(db, 'suscriptores'), (s) => {
      subs = s.docs.map((d) => ({ ...d.data(), id: d.id }));
      renderContacts();
    }, fail),
    onSnapshot(query(collection(db, 'carritos'), orderBy('updatedMs', 'desc'), limit(3000)), (s) => {
      carts = s.docs.map((d) => ({ ...d.data(), id: d.id }));
      renderContacts();
    }, fail),
    onSnapshot(collection(db, 'cupones'), (s) => {
      coupons = s.docs.map((d) => ({ ...d.data(), code: d.id }));
      // El código del popup de bienvenida (10% primera compra) existe siempre, para verlo y editarlo en Descuentos.
      // Igual que la función "suscribir": si no está, se crea con los mismos datos.
      if (!coupons.some((c) => c.code === 'BIENVENIDA10') && !renderDiscounts.creandoBienvenida) {
        renderDiscounts.creandoBienvenida = true;
        setDoc(doc(db, 'cupones', 'BIENVENIDA10'), {
          code: 'BIENVENIDA10', name: 'Bienvenida: 10% en la primera compra (popup)', kind: 'percent', value: 10, scope: 'all', targets: [],
          from: '', to: '', active: true, minSubtotal: 0, maxUses: 0, soloPrimeraCompra: true, createdAt: new Date().toISOString(),
        }, { merge: true }).catch(fail);
      }
      renderDiscounts();
    }, fail)
  );
  showTab(location.hash.slice(1) || 'pedidos');
});

// ---------- Pestañas ----------
function showTab(name) {
  if (!TABS.includes(name)) name = 'pedidos';
  document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tab === name ? 'true' : 'false'));
  TABS.forEach((t) => ($('tab-' + t).hidden = t !== name));
  if (location.hash.slice(1) !== name) history.replaceState(null, '', '#' + name);
  syncMobileNav(name);
  // el configurador (con sus fotos base) se carga solo la primera vez que se abre
  // ?v= evita que el navegador muestre una versión vieja guardada en caché
  if (name === 'configurador' && !$('cfg-frame').src) $('cfg-frame').src = 'configurador/configurador.html?v=' + Date.now();
  document.body.classList.toggle('wide', name === 'configurador');
  // visitas y "me gusta": se recargan si los datos tienen más de 1 minuto
  if (name === 'cliente' || name === 'productos') {
    if (!visitas || Date.now() - (loadVisitas.at || 0) > 60000) { loadVisitas.started = true; loadVisitas(); } else if (name === 'cliente') renderCliente();
  }
}
$('tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (b) showTab(b.dataset.tab);
});

// ---------- Celular / app del iPhone: barra inferior, botón "+" (venta manual) y panel "Más" ----------
const TAB_TITLES = { pedidos: 'Pedidos', ventas: 'Ventas', utilidades: 'Utilidades', clientes: 'Clientes', cliente: 'Conversión', contactos: 'Contactos', productos: 'Stock', compras: 'Compras', descuentos: 'Descuentos', configurador: 'Configurador', ajustes: 'Ajustes' };
function syncMobileNav(name) {
  const inNav = ['pedidos', 'ventas', 'productos'].includes(name);
  document.querySelectorAll('#mnav button[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  $('mnav-more').classList.toggle('on', !inNav);
  document.querySelectorAll('#msheet button[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  $('mtitle').textContent = TAB_TITLES[name] || '';
}
function sheet(open) {
  $('msheet').hidden = !open;
  document.body.classList.toggle('sheet-open', open || !$('manual-form').hidden && window.matchMedia('(max-width: 820px)').matches);
}
$('mnav').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id === 'mnav-more') return sheet($('msheet').hidden);
  sheet(false);
  if (b.id === 'mnav-new') { showTab('pedidos'); openManual(); return; }
  if (b.dataset.tab) { showTab(b.dataset.tab); window.scrollTo({ top: 0, behavior: 'smooth' }); }
});
$('msheet').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (b) { sheet(false); showTab(b.dataset.tab); window.scrollTo({ top: 0 }); return; }
  if (e.target.id === 'msheet-logout') { sheet(false); signOut(auth); return; }
  if (e.target === $('msheet')) sheet(false); // tocar fuera cierra
});

// ---------- Pedidos ----------
const ORDER_FILTERS = {
  abiertos: ['Por entregar', (o) => C.OPEN_STATUS.includes(o.status)],
  por_cobrar: ['💰 Por cobrar', (o) => porCobrar(o)],
  despachado: ['Despachados', (o) => o.status === 'despachado'],
  entregado: ['Entregados', (o) => o.status === 'entregado'],
  pendiente_pago: ['Pago pendiente', (o) => o.status === 'pendiente_pago'],
  cancelado: ['Cancelados', (o) => o.status === 'cancelado'],
  todos: ['Todos', () => true],
};

// Ventas manuales: ¿ya te pagó? (porCobrar: true = entregado/acordado pero todavía no te transfiere). Sin el campo = cobrado.
const porCobrar = (o) => o.source === 'manual' && !o.muestra && o.porCobrar === true && o.status !== 'cancelado';
function cobroHtml(o) {
  if (o.source !== 'manual' || o.muestra || o.status === 'cancelado') return '';
  const monto = money(o.paidAmount != null ? o.paidAmount : o.total);
  return porCobrar(o)
    ? `<div class="cobro due"><span class="pill red">💰 Por cobrar ${monto}</span><span class="hint">Todavía no te paga${o.porCobrarDesde ? ' · desde el ' + fmtDate(o.porCobrarDesde) : ''}</span><button type="button" class="btn primary small" data-act="cobrado">✓ Ya me pagó</button></div>`
    : `<div class="cobro"><span class="pill green">✓ Pagado${o.cobradoDate ? ' el ' + fmtDate(o.cobradoDate) : ''}</span><button type="button" class="link" data-act="porCobrar">Marcar como "por cobrar"</button></div>`;
}

function due(o) {
  if (!C.OPEN_STATUS.includes(o.status) || !o.promisedDate) return null;
  const d = C.daysUntil(o.promisedDate);
  const alertDays = data.settings.alertDays;
  if (d < 0) return { d, cls: 'red', text: `Atrasado ${plural(-d, 'día', 'días')}` };
  if (d === 0) return { d, cls: 'red', text: 'Vence hoy' };
  if (d <= alertDays) return { d, cls: 'amber', text: `Faltan ${plural(d, 'día', 'días')}` };
  return { d, cls: 'green', text: `Faltan ${plural(d, 'día', 'días')}` };
}

function waLink(phone) {
  let n = String(phone || '').replace(/\D/g, '');
  if (n.length === 9 && n[0] === '9') n = '56' + n;
  return n ? `https://wa.me/${n}` : '';
}

// Línea de un pedido con la foto de lo que compraron: miniatura siempre visible; al tocarla se despliegan las fotos
// de ese color (tocar una foto la abre grande) y un link a la ficha en la tienda.
function orderLineHtml(l, i, o) {
  const txt = `${l.qty} × <b>${esc(l.name)}</b> <small>${esc(lineText(l))}</small> ${l.sku ? '<span class="sku">' + esc(l.sku) + '</span>' : ''} — ${money(l.net != null ? l.net : l.total)}${l.offer ? ' <small>(oferta)</small>' : ''}`;
  const p = productById(l.id);
  if (!p) return `<li>${txt}</li>`;
  // cambio de talla o modelo (solo pedidos pagados)
  const canSwap = o && PAID.includes(o.status) && !p.cotizar;
  const swapHtml = !canSwap ? '' : swap && swap.id === o.id && swap.i === i ? swapFormHtml(o, l)
    : `<div class="ol-swaprow">${l.cambio ? `<span class="hint">🔄 Cambiado el ${fmtDate(l.cambio.date)} · antes: ${esc(l.cambio.from)}</span>` : ''}<button type="button" class="link ol-swap" data-swap="${i}">🔄 Cambiar talla o modelo</button></div>`;
  let imgs = l.design ? [`assets/logos/${l.design}-claro.svg`] : C.orderedImages(p, l.color);
  if (!imgs.length && p.images) imgs = p.images;
  const back = imgs.find((src) => /-espalda/.test(src));
  const thumb = '../' + (back || imgs[0] || 'assets/logos/cl-shop.svg');
  const ficha = `../producto.html?id=${encodeURIComponent(l.id)}${l.color ? '&color=' + encodeURIComponent(l.color) : ''}${l.design ? '&d=' + encodeURIComponent(l.design) : ''}${l.size && l.size !== 'Única' ? '&talla=' + encodeURIComponent(l.size) : ''}`;
  return `<li class="ol"><details><summary><img class="ol-thumb${l.design ? ' dz' : ''}" src="${esc(thumb)}" alt="" loading="lazy"><span class="ol-txt">${txt}</span><span class="ol-more">Fotos</span></summary>
    <div class="ol-pics">${imgs.map((src) => `<a href="../${esc(src)}" target="_blank" rel="noopener"><img src="../${esc(src)}" alt="" loading="lazy"></a>`).join('')}
      <a class="ol-ficha" href="${esc(ficha)}" target="_blank" rel="noopener">Ver ficha en la tienda ↗</a></div></details>${swapHtml}</li>`;
}

function lineText(l) {
  return [l.design_name, l.size && fixText(l.size) !== 'Única' ? 'Talla ' + fixText(l.size) : '', l.color_name].filter(Boolean).join(' · ');
}

// Avisos enviados por este pedido (correos al cliente, copia a la tienda, notificaciones push)
const fmtWhen = (iso) => {
  try {
    return new Date(iso).toLocaleString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch (e) { return iso; }
};
function notifsHtml(o) {
  const list = (o.notifs || []).slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  // pedidos antiguos: solo se sabía qué correos de estado salieron
  const old = !list.length && o.emails ? Object.keys(o.emails).map((k) => ({ at: '', kind: k, channel: 'correo', to: (o.customer || {}).email, ok: true, day: o.emails[k] })) : [];
  const rows = list.length ? list : old;
  if (!rows.length) return o.status === 'pendiente_pago' ? '' : '<details class="notifs"><summary>Avisos enviados (0)</summary><p class="hint">Este pedido es anterior al registro de avisos.</p></details>';
  const fails = rows.filter((n) => !n.ok).length;
  return `<details class="notifs"><summary>Avisos enviados (${rows.length})${fails ? ` · <span class="warn">${fails} sin enviar</span>` : ''}</summary><ul>${rows.map((n) =>
    `<li class="${n.ok ? 'ok' : 'bad'}"><span class="when">${n.at ? fmtWhen(n.at) : fmtDate(n.day)}</span>${n.channel === 'push' ? '📱' : '✉'} <b>${esc(n.kind)}</b> → ${esc(n.to || '')} ${n.ok ? '✓' : `✗ <small>${esc(n.note || 'no se envió')}</small>`}</li>`).join('')}</ul></details>`;
}

function orderCard(o) {
  const dd = due(o);
  const ship = o.shipping || {};
  const cust = o.customer || {};
  const wa = waLink(cust.phone);
  const paid = o.paidAmount != null ? o.paidAmount : o.total;
  const opts = Object.keys(C.ORDER_STATUS).map((k) => `<option value="${k}"${k === o.status ? ' selected' : ''}>${C.ORDER_STATUS[k]}</option>`).join('');
  const dest = ship.pickupPoint === 'Entrega en mano'
    ? '<p><b>Entrega en mano</b> (acordada)</p>'
    : ship.method === 'retiro'
    ? `<p><b>Retiro gratis${ship.pickupPoint ? ' en ' + esc(ship.pickupPoint) : ''}</b><br><span class="hint">Coordinar por WhatsApp</span></p>`
    : `<p>${esc(ship.address)}<br>${esc(ship.comuna)}, ${esc(ship.region)}</p>`;
  return `<article class="card order ${dd && dd.cls !== 'green' ? 'due-' + dd.cls : ''}" id="o-${esc(o.id)}" data-id="${esc(o.id)}">
    <div class="order-head">
      ${o.status === 'cancelado' ? `<label class="o-selwrap" title="Seleccionar para eliminar"><input type="checkbox" class="o-sel" data-sel="${esc(o.id)}"${selCancel.has(o.id) ? ' checked' : ''} aria-label="Seleccionar ${esc(o.id)}"></label>` : ''}
      <span class="id">${esc(o.id)}</span>
      ${o.muestra ? '<span class="pill gray">Muestra · a precio costo</span>' : o.source === 'manual' ? `<span class="pill gray">Venta manual · ${esc(PAY_METHODS[o.paymentMethod] || o.paymentMethod || '')}</span>` : ''}
      <span class="date">Creado ${fmtDate(o.createdDate)}${o.paidDate ? ' · pagado ' + fmtDate(o.paidDate) : ''}</span>
      <select data-act="status" aria-label="Estado del pedido">${opts}</select>
      ${dd ? `<span class="pill ${dd.cls}">${dd.text}</span>` : ''}
      <span class="total" title="Total pagado">${money(paid)}</span>
    </div>
    ${cobroHtml(o)}
    ${o.stockShortage && o.stockShortage.length ? `<p class="warn">⚠ Se vendió sin stock suficiente: ${esc(o.stockShortage.join(', '))}</p>` : ''}
    ${o.status === 'pendiente_pago' ? `<p class="hint">El cliente fue a Mercado Pago pero el pago no se ha confirmado${o.mpStatus ? ' (estado: ' + esc(o.mpStatus) + ')' : ''}. Si pagó por otro medio, cámbialo a "Pagado".</p>` : ''}
    <div class="order-body">
      <div>
        <h4>Cliente</h4>
        <p><b>${esc(cust.name)}</b><br>
        ${cust.phone ? `${wa ? `<a href="${wa}" target="_blank" rel="noopener">${esc(cust.phone)} · WhatsApp</a>` : esc(cust.phone)}<br>` : ''}
        ${cust.email ? `<a href="mailto:${esc(cust.email)}">${esc(cust.email)}</a>` : ''}</p>
      </div>
      <div>
        <h4>Entrega · ${esc(ship.zone_label || '')}</h4>
        ${dest}
        ${ship.notes ? `<p class="hint">Nota del cliente: ${esc(ship.notes)}</p>` : ''}
      </div>
      <div class="promise">
        <h4>Promesa de entrega</h4>
        ${o.promisedFrom && o.promisedFrom < o.promisedDate ? `<p class="hint">Rango: ${C.dayName(o.promisedFrom)} a ${C.dayName(o.promisedDate)} · fecha límite:</p>` : ''}
        ${o.promisedDate || o.status !== 'pendiente_pago' ? `<input type="date" data-act="promise" value="${esc(o.promisedDate || '')}" aria-label="Fecha prometida">` : '<p class="hint">Se fija al confirmarse el pago.</p>'}
        ${o.deliveredDate ? `<span class="pill gray">Entregado ${fmtDate(o.deliveredDate)}</span>` : ''}
        ${C.onTime(o) === true ? '<span class="pill green">A tiempo</span>' : C.onTime(o) === false ? '<span class="pill red">Entregado atrasado</span>' : ''}
      </div>
    </div>
    <div>
      <h4 class="hint" style="margin-bottom:4px">PRODUCTOS</h4>
      <ul class="order-lines">${(o.lines || []).map((l, i) => orderLineHtml(l, i, o)).join('')}
        <li><small>Subtotal ${money(o.subtotal)}${o.discount ? ' · Código ' + esc(o.discount.code) + ' -' + money(o.discount.amount) : ''} · Envío ${ship.cost ? money(ship.cost) : 'gratis'}${o.mpPaymentId ? ' · Pago MP #' + esc(o.mpPaymentId) : ''}</small></li>
      </ul>
    </div>
    ${o.status !== 'pendiente_pago' && o.status !== 'cancelado' && ship.method !== 'retiro' ? `<div class="ship-track">
      <h4>Despacho (lo ve el cliente en "Sigue tu pedido")</h4>
      <p class="hint" style="margin:-2px 0 6px">Elige el courier y pon el N° <b>antes</b> de pasar a "Despachado": así el correo "va en camino" le llega al cliente con el seguimiento.</p>
      <div class="ship-fields">
        <select data-act="courier" aria-label="Courier"><option value="">Courier…</option>${COURIERS.map((c) => `<option${c === o.courier ? ' selected' : ''}>${c}</option>`).join('')}</select>
        <input data-act="trackingCode" value="${esc(o.trackingCode || '')}" placeholder="N° de seguimiento" maxlength="60">
        <input data-act="trackingUrl" value="${esc(o.trackingUrl || '')}" placeholder="Link de seguimiento (opcional)" maxlength="300">
      </div>
    </div>` : ''}
    ${PAID.includes(o.status) && ship.method !== 'retiro' ? shipCostHtml(o) : ''}
    ${notifsHtml(o)}
    <div class="order-foot">
      <textarea data-act="note" rows="1" placeholder="Nota interna (solo tú la ves): cambios de talla, acuerdos con el cliente…">${esc(o.adminNote || '')}</textarea>
      <a class="btn ghost small" href="../seguimiento.html?pedido=${encodeURIComponent(o.id)}&correo=${encodeURIComponent((o.customer || {}).email || '')}" target="_blank" rel="noopener" title="Ver lo que ve el cliente">Ver seguimiento ↗</a>
      ${o.status === 'pendiente_pago' || o.status === 'cancelado' ? '<button type="button" class="btn ghost small" data-act="delete">Eliminar</button>' : ''}
    </div>
  </article>`;
}

// Costo real del envío (privado: solo para Utilidades; no sale en "Sigue tu pedido" ni en los correos)
function shipCostHtml(o) {
  const ship = o.shipping || {};
  const charged = Number(ship.cost) || 0;
  const has = o.shipCostReal != null && o.shipCostReal !== '';
  const real = has ? Number(o.shipCostReal) : null;
  const tarifa = (CFG.shipping[ship.zone] || {}).price || 0;
  const diff = has ? charged - real : null;
  const resumen = has
    ? `Cobrado al cliente ${charged ? money(charged) : '$0 (envío gratis)'} · te costó ${real ? money(real) : '$0 (lo entregaste tú)'} → <b class="${diff >= 0 ? 'ok' : 'bad'}">${diff >= 0 ? 'ganas' : 'pierdes'} ${money(Math.abs(diff))}</b> en el envío`
    : `Sin anotar: Utilidades asume ${money(tarifa)} (tarifa de la zona). Anótalo cuando sepas cuánto te costó.`;
  return `<div class="ship-cost">
      <h4>🔒 Costo real del envío <span>privado · solo para Utilidades, el cliente no lo ve</span></h4>
      <div class="ship-cost-row">
        <label>$ <input data-act="shipCostReal" type="number" min="0" step="1" inputmode="numeric" value="${has ? esc(real) : ''}" placeholder="Ej: 2000" aria-label="Costo real del envío"></label>
        <button type="button" class="btn ghost small" data-act="shipSelf">Lo entregué yo ($0)</button>
        ${has ? '<button type="button" class="link" data-act="shipClear">Borrar</button>' : ''}
      </div>
      <p class="hint">${resumen}</p>
    </div>`;
}

function renderOrders() {
  if ($('tab-pedidos') == null) return;
  const today = C.todayCL();
  const month = today.slice(0, 7);
  const open = orders.filter((o) => C.OPEN_STATUS.includes(o.status));
  const urgent = open.map((o) => ({ o, d: due(o) })).filter((x) => x.d && x.d.cls !== 'green').sort((a, b) => a.d.d - b.d.d);
  const paidMonth = orders.filter((o) => PAID.includes(o.status) && (o.paidDate || '').startsWith(month));
  const sold = paidMonth.reduce((s, o) => s + (Number(o.paidAmount != null ? o.paidAmount : o.total) || 0), 0);

  const otd30 = C.otd(orders.filter((o) => !o.muestra && C.fulfilledDate(o) >= addDays(today, -29)));
  $('stats').innerHTML = [
    [open.length, 'Por entregar'],
    [urgent.length, `Vencen en ≤ ${plural(data.settings.alertDays, 'día', 'días')} o atrasados`],
    [money(sold), 'Vendido este mes'],
    [paidMonth.length, 'Pedidos pagados este mes'],
    ...(orders.some(porCobrar) ? [[money(orders.filter(porCobrar).reduce((s, o) => s + (Number(o.paidAmount != null ? o.paidAmount : o.total) || 0), 0)), `💰 Por cobrar · ${plural(orders.filter(porCobrar).length, 'venta manual', 'ventas manuales')}`]] : []),
    [otd30.pct == null ? '—' : otd30.pct + '%', `OTD 30 días · ${otd30.onTime} de ${otd30.total} a tiempo`],
  ].map(([b, s]) => `<div class="stat"><b>${b}</b><span>${s}</span></div>`).join('');

  const cnt = $('count-alert');
  cnt.hidden = !urgent.length;
  cnt.textContent = urgent.length;
  $('mnav-alert').hidden = !urgent.length;
  $('mnav-alert').textContent = urgent.length;
  $('alert').hidden = !urgent.length;
  $('alert').innerHTML = urgent.length
    ? `<h3>⚠ ${plural(urgent.length, 'pedido necesita', 'pedidos necesitan')} entregarse pronto</h3><ul>${urgent
        .map(({ o, d }) => `<li><a href="#o-${esc(o.id)}" data-jump="${esc(o.id)}">${esc(o.id)}</a> · ${esc((o.customer || {}).name)} · ${esc(o.shipping && o.shipping.method === 'retiro' ? 'Retiro' : (o.shipping || {}).comuna)} — <b>${d.text}</b> (${fmtDate(o.promisedDate)})</li>`)
        .join('')}</ul>`
    : '';

  $('order-filters').innerHTML = Object.keys(ORDER_FILTERS)
    .map((k) => `<button type="button" class="chip" data-f="${k}" aria-pressed="${k === orderFilter}">${ORDER_FILTERS[k][0]}<span>${orders.filter(ORDER_FILTERS[k][1]).length}</span></button>`)
    .join('');

  const q = $('order-search').value.trim().toLowerCase();
  let list = orders.filter(ORDER_FILTERS[orderFilter][1]);
  if (q) list = list.filter((o) => [o.id, o.customer && o.customer.name, o.customer && o.customer.email, o.shipping && o.shipping.comuna, o.shipping && o.shipping.region].join(' ').toLowerCase().includes(q));
  // Por entregar: primero lo que vence antes
  if (orderFilter === 'abiertos') list.sort((a, b) => (a.promisedDate || '9999').localeCompare(b.promisedDate || '9999'));
  lastOrderList = list;
  renderBulk();
  const focused = document.activeElement && document.activeElement.closest && document.activeElement.closest('#orders textarea, #orders input:not(.o-sel)');
  if (focused) return; // no borrar lo que se está escribiendo
  $('orders').innerHTML = list.length ? list.map(orderCard).join('') : `<p class="empty">No hay pedidos ${orderFilter === 'todos' ? 'todavía' : 'en esta lista'}.</p>`;
}

// Pedidos cancelados: marcar de a uno o todos y eliminarlos (no cambia el stock: al cancelar ya se decidió si volvía)
const selCancel = new Set();
let lastOrderList = [];
function renderBulk() {
  const bar = $('orders-bulk');
  const canc = lastOrderList.filter((o) => o.status === 'cancelado');
  const vivos = new Set(orders.filter((o) => o.status === 'cancelado').map((o) => o.id));
  [...selCancel].forEach((id) => { if (!vivos.has(id)) selCancel.delete(id); });
  bar.hidden = !canc.length && !selCancel.size;
  if (bar.hidden) return;
  const all = canc.length && canc.every((o) => selCancel.has(o.id));
  bar.innerHTML = `<span>🗑 <b>${plural(canc.length, 'pedido cancelado', 'pedidos cancelados')}</b> en esta lista${selCancel.size ? ` · <b>${selCancel.size}</b> seleccionado${selCancel.size > 1 ? 's' : ''}` : ''}</span>
    ${canc.length ? `<button type="button" class="btn ghost small" data-bulk="${all ? 'none' : 'all'}">${all ? 'Quitar selección' : 'Seleccionar todos los cancelados'}</button>` : ''}
    <button type="button" class="btn danger small" data-bulk="delete"${selCancel.size ? '' : ' disabled'}>Eliminar seleccionados${selCancel.size ? ' (' + selCancel.size + ')' : ''}</button>`;
}
$('orders').addEventListener('change', (e) => {
  const c = e.target.closest('.o-sel');
  if (!c) return;
  if (c.checked) selCancel.add(c.dataset.sel); else selCancel.delete(c.dataset.sel);
  c.closest('.order').classList.toggle('sel', c.checked);
  renderBulk();
});
$('orders-bulk').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-bulk]');
  if (!b) return;
  const canc = lastOrderList.filter((o) => o.status === 'cancelado');
  if (b.dataset.bulk === 'all') { canc.forEach((o) => selCancel.add(o.id)); renderOrders(); return; }
  if (b.dataset.bulk === 'none') { canc.forEach((o) => selCancel.delete(o.id)); renderOrders(); return; }
  // solo se borran pedidos que siguen cancelados
  const ids = [...selCancel].filter((id) => (orders.find((o) => o.id === id) || {}).status === 'cancelado');
  if (!ids.length) return;
  if (!confirm(`¿Eliminar ${plural(ids.length, 'pedido cancelado', 'pedidos cancelados')}?\n\n${ids.slice(0, 12).join('\n')}${ids.length > 12 ? '\n…' : ''}\n\nNo se puede deshacer. El stock no cambia.`)) return;
  b.disabled = true;
  try {
    for (let k = 0; k < ids.length; k += 400) {
      const batch = writeBatch(db);
      ids.slice(k, k + 400).forEach((id) => batch.delete(doc(db, 'pedidos', id)));
      await batch.commit();
    }
    ids.forEach((id) => selCancel.delete(id));
    toast(`${plural(ids.length, 'pedido eliminado', 'pedidos eliminados')} ✓`);
  } catch (err) { b.disabled = false; fail(err); }
});

$('order-filters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-f]');
  if (!b) return;
  orderFilter = b.dataset.f;
  renderOrders();
});
$('order-search').addEventListener('input', renderOrders);
$('alert').addEventListener('click', (e) => {
  const a = e.target.closest('[data-jump]');
  if (!a) return;
  e.preventDefault();
  if (!ORDER_FILTERS[orderFilter][1](orders.find((o) => o.id === a.dataset.jump) || {})) { orderFilter = 'abiertos'; renderOrders(); }
  const el = $('o-' + a.dataset.jump);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
});

// Movimientos de stock de una lista de líneas, sumados por variante (producto + color/diseño + talla).
// Solo productos con control de stock. Devuelve { 'id|variante|talla': cantidad }.
function stockMoves(lines, sign, acc) {
  const m = acc || {};
  (lines || []).forEach((l) => {
    const p = data.products.find((x) => x.id === l.id);
    const q = Math.round(Number(l.qty) || 0);
    if (!p || !p.stock || !q) return;
    const k = [l.id, C.stockKey(l.design || l.color), l.size].join('|');
    m[k] = (m[k] || 0) + sign * q;
  });
  return m;
}
// Agrega al lote (writeBatch) la actualización del catálogo con esos movimientos; devuelve cuántas variantes cambian
function batchStock(batch, moves) {
  const args = [];
  Object.keys(moves).forEach((k) => {
    if (!moves[k]) return;
    const [id, key, size] = k.split('|');
    args.push(new FieldPath('products', id, 'stock', key, size), increment(moves[k]));
  });
  if (args.length) batch.update(CATALOG, args[0], args[1], ...args.slice(2));
  return args.length / 2;
}
// ¿Las unidades de este pedido están descontadas del stock?
// Pedidos nuevos lo guardan en o.stockOut. En los antiguos: pagados = sí (el webhook o la venta manual las descontó); otros = no se sabe (null).
function stockOutOf(o) {
  if (typeof o.stockOut === 'boolean') return o.stockOut;
  return PAID.includes(o.status) ? true : null;
}
// Variantes con menos stock del que se va a descontar (para avisar antes de dejarlo en negativo)
function faltantes(moves) {
  return Object.keys(moves).filter((k) => moves[k] < 0).map((k) => {
    const [id, key, size] = k.split('|');
    const p = productById(id);
    const hay = C.stockOf(p, key === 'unico' ? '' : key, size);
    if (hay >= -moves[k]) return '';
    const d = p.designs ? (p.designs.find((x) => x.id === key) || {}).name : '';
    return `• ${p.name}${d ? ' · ' + d : key !== 'unico' ? ' · ' + (CFG.colors[key] || key) : ''} · ${size}: quedan ${hay}, se descuentan ${-moves[k]}`;
  }).filter(Boolean);
}

// ---------- Cambio de talla o modelo dentro de un pedido ----------
// La prenda anterior vuelve al stock y se descuenta la nueva. Queda registrado en la línea (cambio), en o.cambios y en los avisos.
let swap = null; // { id, i, pid, color, design, size, n, diff, stock }
function swapDefaults(s, keepSize) {
  const p = productById(s.pid);
  if (!p) return s;
  const key = (c, d) => d || c;
  s.design = p.designs && p.designs.length ? (p.designs.some((d) => d.id === s.design) ? s.design : p.designs[0].id) : '';
  s.color = p.colors.length ? (p.colors.includes(s.color) ? s.color : (p.colors.find((c) => !p.stock || C.totalStock(p, c) > 0) || p.colors[0])) : '';
  const conStock = p.stock ? p.sizes.filter((z) => C.stockOf(p, key(s.color, s.design), z) > 0) : p.sizes;
  if (!(keepSize && p.sizes.includes(s.size))) s.size = conStock[0] || p.sizes[0] || '';
  s.stock = stockOutOf(orders.find((x) => x.id === s.id)) !== false; // solo si las unidades del pedido están descontadas
  return s;
}
function swapFormHtml(o, l) {
  const p = productById(swap.pid);
  const prods = data.products.filter((x) => !x.cotizar && (x.status !== 'oculto' || x.id === swap.pid));
  const left = (z) => (p && p.stock ? C.stockOf(p, swap.design || swap.color, z) : null);
  const unit = Math.round((l.net != null ? l.net : l.total) / l.qty);
  const same = l.id === swap.pid && (l.color || '') === swap.color && (l.design || '') === swap.design && l.size === swap.size;
  const nLeft = left(swap.size);
  return `<div class="swap-form" data-swapform>
    <p class="swap-title">🔄 Cambiar <b>${esc(l.name)}</b> <small>${esc(lineText(l))}</small> por:</p>
    <div class="swap-grid">
      <label>Producto<select data-sw="pid">${prods.map((x) => `<option value="${esc(x.id)}"${x.id === swap.pid ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      ${p && p.designs && p.designs.length ? `<label>Diseño<select data-sw="design">${p.designs.map((d) => `<option value="${esc(d.id)}"${d.id === swap.design ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>` : ''}
      ${p && p.colors.length ? `<label>Color<select data-sw="color">${p.colors.map((c) => `<option value="${c}"${c === swap.color ? ' selected' : ''}>${esc(CFG.colors[c])}${p.stock ? ` (${C.totalStock(p, c)})` : ''}</option>`).join('')}</select></label>` : ''}
      <label>Talla<select data-sw="size">${(p ? p.sizes : []).map((z) => { const n = left(z); return `<option value="${esc(z)}"${z === swap.size ? ' selected' : ''}>${esc(z)}${n == null ? '' : n > 0 ? ` · quedan ${n}` : ' · sin stock'}</option>`; }).join('')}</select></label>
      ${l.qty > 1 ? `<label>¿Cuántas cambia?<select data-sw="n">${Array.from({ length: l.qty }, (_, k) => k + 1).map((k) => `<option${k === swap.n ? ' selected' : ''}>${k}</option>`).join('')}</select></label>` : ''}
      <label>Diferencia de precio <small class="hint">(opcional)</small><input type="number" step="1" inputmode="numeric" data-sw="diff" value="${swap.diff || ''}" placeholder="0"></label>
    </div>
    <p class="hint">Pagó ${money(unit)} c/u${p && p.price !== unit ? ` · el nuevo vale ${money(p.price)} → si te paga la diferencia escribe ${money(Math.max(0, (p.price - unit) * swap.n))}` : ''}. Si devuelves plata, ponla en negativo.</p>
    ${nLeft === 0 ? '<p class="warn">⚠ No queda stock de esa talla: el stock quedaría en negativo.</p>' : ''}
    <p class="hint">${swap.stock ? '📦 Al guardar, la anterior vuelve al stock y se descuenta la nueva.' : '📦 Este pedido no descontó stock, así que el cambio tampoco lo mueve.'}</p>
    <div class="swap-actions"><button type="button" class="btn primary small" data-swap-save${same ? ' disabled' : ''}>Guardar cambio</button><button type="button" class="btn ghost small" data-swap-cancel>Cancelar</button>${same ? '<span class="hint">Elige otra talla, color o modelo.</span>' : ''}</div>
  </div>`;
}
let swapSaving = false;
async function saveSwap() {
  if (swapSaving) return; // evita guardar dos veces con doble clic
  const o = orders.find((x) => x.id === swap.id);
  const lines = (o.lines || []).map((x) => ({ ...x }));
  const old = lines[swap.i];
  const p = productById(swap.pid), pOld = productById(old.id);
  const n = Math.min(old.qty, Math.max(1, swap.n || 1));
  const diff = Math.round(Number(swap.diff) || 0);
  const keyNew = swap.design || swap.color;
  if (!old || old.qty < 1) return;
  const rest = old.qty - n;
  const part = (v) => Math.round((Number(v) || 0) * rest / old.qty); // lo que se queda en la línea original
  const d = p.designs ? p.designs.find((x) => x.id === swap.design) : null;
  const from = `${old.name}${lineText(old) ? ' · ' + lineText(old) : ''}`;
  const total = (Number(old.total) || 0) - part(old.total) + diff;
  const net = (old.net != null ? Number(old.net) : Number(old.total) || 0) - part(old.net != null ? old.net : old.total) + diff;
  const nl = {
    ...old, id: p.id, sku: C.variantSku(p, swap.color, swap.size, swap.design), name: p.name, type: p.type, size: swap.size,
    color: swap.color || '', color_name: swap.color ? CFG.colors[swap.color] || swap.color : '', design: swap.design || '', design_name: d ? d.name : '',
    qty: n, total, net, discount: (Number(old.discount) || 0) - part(old.discount), unit_price: Math.round(net / n),
    cambio: { from, date: C.todayCL() },
  };
  if (rest > 0) {
    Object.assign(old, { qty: rest, total: part(old.total), net: old.net != null ? part(old.net) : undefined, discount: part(old.discount) });
    if (old.net === undefined) delete old.net;
    lines.splice(swap.i + 1, 0, nl);
  } else lines[swap.i] = nl;
  const to = `${nl.name}${lineText(nl) ? ' · ' + lineText(nl) : ''}`;
  const patch = {
    lines,
    cambios: [...(o.cambios || []), { date: C.todayCL(), at: new Date().toISOString(), qty: n, from, to, fromSku: old.sku || '', toSku: nl.sku, diff, stock: !!swap.stock }],
    notifs: [...(o.notifs || []), { at: new Date().toISOString(), kind: `cambio: ${n} × ${from} → ${to}${diff ? ' (' + (diff > 0 ? '+' : '') + money(diff) + ')' : ''}`, channel: 'panel', to: auth.currentUser.email, ok: true, note: '' }],
  };
  if (diff) {
    patch.subtotal = (Number(o.subtotal) || 0) + diff;
    patch.total = (Number(o.total) || 0) + diff;
    patch.paidAmount = (o.paidAmount != null ? Number(o.paidAmount) : Number(o.total) || 0) + diff;
  }
  // pedido y stock se guardan juntos (o se guarda todo o nada)
  const moves = swap.stock ? stockMoves([{ ...old, qty: n }], +1, stockMoves([nl], -1)) : {};
  const falta = faltantes(moves);
  if (falta.length && !confirm('No queda stock suficiente:\n' + falta.join('\n') + '\n\n¿Guardar igual? (el stock queda en negativo)')) return;
  patch.cambios[patch.cambios.length - 1].stock = !!swap.stock;
  swapSaving = true;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'pedidos', o.id), patch);
    const moved = batchStock(batch, moves);
    await batch.commit();
    swap = null;
    toast(`Cambio guardado ✓${moved ? ' · stock actualizado' : ''}`);
    renderOrders();
  } finally { swapSaving = false; }
}
$('orders').addEventListener('click', async (e) => {
  const open = e.target.closest('[data-swap]');
  if (open) {
    const o = orders.find((x) => x.id === open.closest('[data-id]').dataset.id);
    const i = Number(open.dataset.swap), l = o.lines[i];
    swap = swapDefaults({ id: o.id, i, pid: l.id, color: l.color || '', design: l.design || '', size: l.size, n: 1, diff: 0 }, true);
    renderOrders();
    return;
  }
  if (e.target.closest('[data-swap-cancel]')) { swap = null; renderOrders(); return; }
  const sv = e.target.closest('[data-swap-save]');
  if (sv && swap) {
    sv.disabled = true;
    try { await saveSwap(); } catch (err) { sv.disabled = false; fail(err); }
  }
});
$('orders').addEventListener('change', (e) => {
  const f = e.target.dataset && e.target.dataset.sw;
  if (!f || !swap) return;
  if (f === 'diff') { swap.diff = e.target.value; return; }
  if (f === 'n') swap.n = Number(e.target.value) || 1;
  else swap[f] = e.target.value;
  if (f === 'pid' || f === 'color' || f === 'design') swapDefaults(swap, true);
  renderOrders();
});
$('orders').addEventListener('input', (e) => { if (swap && e.target.dataset && e.target.dataset.sw === 'diff') swap.diff = e.target.value; });

$('orders').addEventListener('change', async (e) => {
  const card = e.target.closest('[data-id]');
  if (!card) return;
  const o = orders.find((x) => x.id === card.dataset.id);
  const ref = doc(db, 'pedidos', o.id);
  const act = e.target.dataset.act;
  try {
    if (act === 'status') {
      const to = e.target.value;
      const patch = { status: to, [to + 'At']: serverTimestamp() };
      // fechas que ve el cliente en "Sigue tu pedido" (se completan las etapas saltadas)
      if (to === 'preparando') patch.preparingDate = o.preparingDate || C.todayCL();
      if (to === 'despachado' || to === 'entregado') {
        patch.preparingDate = o.preparingDate || C.todayCL();
        patch.shippedDate = o.shippedDate || C.todayCL();
      }
      if (to === 'entregado') patch.deliveredDate = C.todayCL();
      // Pago manual (transferencia, efectivo): fija la promesa y descuenta stock
      if (PAID.includes(to) && !PAID.includes(o.status)) {
        patch.paidDate = o.paidDate || C.todayCL();
        if (!o.promisedDate) {
          const r = C.promiseRange(patch.paidDate, (o.shipping || {}).zone, data.settings, { weekend: C.weekendPickup(CFG, (o.shipping || {}).pickupPoint) });
          patch.promisedFrom = r.from;
          patch.promisedDate = r.to;
        }
        if (o.paidAmount == null) patch.paidAmount = o.total;
      }
      // Stock: se descuenta al pasar a pagado y se devuelve al cancelar, una sola vez (o.stockOut lo recuerda)
      const out = stockOutOf(o);
      let moves = {};
      if (PAID.includes(to) && !PAID.includes(o.status)) {
        if (out === true) toast('Las unidades de este pedido ya estaban descontadas: el stock no cambia');
        else if (confirm('¿Descontar estas unidades del stock?')) { moves = stockMoves(o.lines, -1); patch.stockOut = true; }
        else patch.stockOut = false;
      }
      if (to === 'cancelado' && o.status !== 'cancelado') {
        if (out === false) { /* nunca se descontaron: no hay nada que devolver */ }
        else if (confirm('Pedido cancelado. ¿Devolver las unidades al stock?')) { moves = stockMoves(o.lines, +1); patch.stockOut = false; }
        else if (out === true) patch.stockOut = true;
      }
      const falta = faltantes(moves);
      if (falta.length && !confirm('No queda stock suficiente:\n' + falta.join('\n') + '\n\n¿Cambiar el estado igual? (el stock queda en negativo)')) { e.target.value = o.status; return; }
      const batch = writeBatch(db);
      batch.update(ref, patch);
      const n = batchStock(batch, moves);
      await batch.commit();
      toast('Estado: ' + C.ORDER_STATUS[to] + (n ? (Object.values(moves)[0] > 0 ? ' · stock devuelto' : ' · stock descontado') : ''));
    }
    if (act === 'promise' && e.target.value) {
      const patch = { promisedDate: e.target.value };
      if (o.promisedFrom && o.promisedFrom > e.target.value) patch.promisedFrom = e.target.value;
      await updateDoc(ref, patch);
      toast('Fecha de entrega actualizada');
    }
    if (act === 'note') {
      await updateDoc(ref, { adminNote: e.target.value.slice(0, 1000) });
      toast('Nota guardada');
    }
    if (act === 'shipCostReal') {
      const v = e.target.value === '' ? deleteField() : Math.max(0, Math.round(Number(e.target.value) || 0));
      await updateDoc(ref, { shipCostReal: v });
      toast('Costo de envío guardado');
    }
    if (act === 'courier' || act === 'trackingCode' || act === 'trackingUrl') {
      let v = e.target.value.trim().slice(0, 300);
      if (act === 'trackingUrl' && v && !/^https?:\/\//i.test(v)) v = 'https://' + v;
      await updateDoc(ref, { [act]: v });
      // "Despacho propio" = lo llevas tú: si no anotaste costo, queda en $0 para Utilidades
      if (act === 'courier' && v === 'Despacho propio' && (o.shipCostReal == null || o.shipCostReal === '')) await updateDoc(ref, { shipCostReal: 0 });
      toast('Despacho actualizado ✓');
    }
  } catch (err) {
    fail(err);
  }
});
$('orders').addEventListener('focusout', () => setTimeout(renderOrders, 0));
$('orders').addEventListener('click', async (e) => {
  // costo real del envío: "Lo entregué yo" ($0) o borrar
  const sc = e.target.closest('[data-act="shipSelf"], [data-act="shipClear"]');
  if (sc) {
    const self = sc.dataset.act === 'shipSelf';
    try {
      await updateDoc(doc(db, 'pedidos', sc.closest('[data-id]').dataset.id), { shipCostReal: self ? 0 : deleteField() });
      toast(self ? 'Envío propio: costo $0 ✓' : 'Costo de envío borrado');
    } catch (err) { fail(err); }
    return;
  }
  // venta manual: marcar pagada / por cobrar
  const cb = e.target.closest('[data-act="cobrado"], [data-act="porCobrar"]');
  if (cb) {
    const ok = cb.dataset.act === 'cobrado';
    try {
      await updateDoc(doc(db, 'pedidos', cb.closest('[data-id]').dataset.id), ok
        ? { porCobrar: false, cobradoDate: C.todayCL() }
        : { porCobrar: true, porCobrarDesde: C.todayCL(), cobradoDate: deleteField() });
      toast(ok ? 'Pago recibido ✓' : 'Marcado como por cobrar');
    } catch (err) { fail(err); }
    return;
  }
  const b = e.target.closest('[data-act="delete"]');
  if (!b) return;
  const id = b.closest('[data-id]').dataset.id;
  if (!confirm(`¿Eliminar el pedido ${id}? No se puede deshacer.`)) return;
  try {
    await deleteDoc(doc(db, 'pedidos', id));
    toast('Pedido eliminado');
  } catch (err) {
    fail(err);
  }
});

$('export').addEventListener('click', () => {
  const list = orders.filter(ORDER_FILTERS[orderFilter][1]);
  const head = ['N°', 'Creado', 'Pagado', 'Estado', 'Cliente', 'Email', 'Teléfono', 'Entrega', 'Región', 'Comuna', 'Dirección', 'Notas cliente', 'Productos', 'Subtotal', 'Envío', 'Total pagado', 'Promesa', 'Nota interna'];
  const rows = list.map((o) => {
    const s = o.shipping || {}, c = o.customer || {};
    return [o.id, o.createdDate, o.paidDate, C.ORDER_STATUS[o.status], c.name, c.email, c.phone, s.zone_label, s.region, s.comuna, s.address, s.notes,
      (o.lines || []).map((l) => `${l.qty}x ${l.name} ${lineText(l)}`).join(' | '), o.subtotal, s.cost, o.paidAmount != null ? o.paidAmount : o.total, o.promisedDate, o.adminNote];
  });
  const csv = [head, ...rows].map((r) => r.map((v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `pedidos-twh-${C.todayCL()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
});

// ---------- Stock (productos de la tienda) ----------
function thumbFor(p) {
  if (p.designs && p.designs.length) return `../assets/logos/${p.designs[0].id}-claro.svg`;
  const imgs = C.orderedImages(p);
  // en el panel, la espalda primero: es donde va el diseño grande y sirve para reconocerlas rápido
  const back = imgs.find((src) => /-espalda/.test(src));
  return back ? '../' + back : imgs.length ? '../' + imgs[0] : '../assets/logos/cl-shop.svg';
}
const colorName = (c, p) => (c === 'unico' ? 'Stock' : CFG.colors[c] || (p && p.designs ? (p.designs.find((d) => d.id === c) || {}).name || c : c));

function stockTable(p) {
  const colors = C.stockColors(p);
  return `<div class="stock-table-wrap"><table class="stock-table">
    <thead><tr><th></th>${p.sizes.map((s) => `<th>${esc(s)}</th>`).join('')}<th></th></tr></thead>
    <tbody>${colors.map((c) => `<tr><th>${p.designs ? `<img class="dz" src="../assets/logos/${esc(c)}.svg" alt=""> ` : ''}${esc(colorName(c, p))}</th>${p.sizes
      .map((s) => {
        const n = C.stockOf(p, c === 'unico' ? '' : c, s);
        return `<td><input type="number" min="0" max="9999" inputmode="numeric" data-c="${c}" data-s="${esc(s)}" value="${n}" class="${n === 0 ? 'zero' : ''}" aria-label="${esc(colorName(c, p))} ${esc(s)}"></td>`;
      })
      .join('')}<td class="total">${plural(C.totalStock(p, c === 'unico' ? undefined : c), 'unidad', 'unidades')}</td></tr>`).join('')}
    <tr><td colspan="${p.sizes.length + 2}" class="hint" style="padding-top:6px">Escribe cuántas unidades tienes de cada talla: se guarda sola al salir de la casilla.</td></tr>
    <tr class="arrivals" hidden><td colspan="${p.sizes.length + 2}" class="hint" style="padding-top:10px">Llegó mercadería: escribe cuántas unidades <b>llegaron</b> y aprieta "Sumar al stock" (se suman a lo que ya tienes).</td></tr>
    ${colors.map((c) => `<tr class="arrivals" hidden><th>+ ${esc(colorName(c, p))}</th>${p.sizes
      .map((s) => `<td><input type="number" min="0" max="9999" inputmode="numeric" class="add" data-add-c="${c}" data-add-s="${esc(s)}" placeholder="0" aria-label="Llegaron ${esc(colorName(c, p))} ${esc(s)}"></td>`)
      .join('')}<td></td></tr>`).join('')}
    </tbody></table></div>`;
}

function productCard(p) {
  const st = p.status;
  const total = C.totalStock(p);
  return `<article class="card product" data-id="${esc(p.id)}">
    <button type="button" class="thumb-btn${p.designs ? ' dz' : ''}" data-gal="${esc(p.id)}" title="Ver todas las fotos"><img class="thumb" src="${esc(thumbFor(p))}" alt="" loading="lazy"><span>${p.designs ? p.designs.length + ' diseños' : 'Ver fotos'}</span></button>
    <div class="product-main">
      <div class="row">
        <label>Nombre<input data-f="name" value="${esc(p.name)}" maxlength="120"></label>
        <label>SKU<input data-f="sku" class="sku-input" value="${esc(p.sku)}" maxlength="24" title="Código base; cada talla/color agrega su sufijo, ej. ${esc(C.variantSku(p, p.colors[0] || '', p.sizes[0]))}"></label>
        ${p.cotizar
          ? `<label>Precio desde (opcional)<input data-f="price" type="number" min="0" step="10" value="${p.listPrice || 0}" title="0 = se muestra 'A cotizar'. Con precio se muestra 'Desde $X' (y las ofertas de Descuentos le aplican)"></label>`
          : `<label>Precio normal (CLP)<input data-f="price" type="number" min="100" step="10" value="${p.listPrice}"></label>`}
      </div>
      <div class="actions">
        <div class="status-pick" role="group" aria-label="Estado en la tienda">${Object.keys(C.STATUS)
          .map((k) => `<button type="button" data-v="${k}" aria-pressed="${k === st}">${C.STATUS[k]}</button>`)
          .join('')}</div>
        ${st === 'proximamente' ? `<span class="likes-pill" title="Clientes que marcaron Me gusta en la ficha (desde que existe el botón)">❤ ${likesOf(p.id)} me gusta</span>` : ''}
        <span class="hint">${st === 'proximamente' ? 'Se ve con el tag PRÓXIMAMENTE y no se puede ' + (p.cotizar ? 'cotizar.' : 'comprar.') : st === 'oculto' ? 'No aparece en la tienda.' : p.cotizar ? 'Visible: se cotiza por WhatsApp.' : total === 0 ? 'Sin stock: se ve AGOTADO.' : 'A la venta.'}</span>
      </div>
      <label>Descripción<textarea data-f="desc" rows="3" maxlength="1200">${esc(p.desc)}</textarea></label>
      ${p.cotizar ? `<p class="hint">💬 Se cotiza por WhatsApp (sin carrito ni stock). Precio en 0 = "A cotizar"; con precio = "Desde $X".</p>` : ''}
      <div class="stock-box"${p.cotizar ? ' hidden' : ''}>
        <div class="head">
          <label><input type="checkbox" data-act="stock-on" ${p.stock ? 'checked' : ''}> Controlar stock por ${p.designs ? 'diseño' : 'talla'}</label>
          ${p.stock ? `<span class="hint"><b>${plural(total, 'unidad', 'unidades')}</b> en total</span><button type="button" class="btn small" data-act="arrivals">+ Registrar llegada</button>` : '<span class="hint">Sin control: siempre se puede comprar.</span>'}
        </div>
        ${p.stock ? stockTable(p) : ''}
        <div class="actions arrivals" hidden><button type="button" class="btn small primary" data-act="add-stock">Sumar al stock</button><button type="button" class="btn small ghost" data-act="arrivals">Cancelar</button></div>
      </div>
      <div class="actions">
        <button type="button" class="btn primary" data-act="save" disabled>Guardar cambios</button>
        <button type="button" class="btn ghost" data-act="discard" hidden>Descartar</button>
        <a href="../producto.html?id=${encodeURIComponent(p.id)}" target="_blank" rel="noopener">Ver en la tienda ↗</a>
      </div>
    </div>
  </article>`;
}

const PROD_FILTERS = { todos: 'Todos', disponible: 'Disponibles', proximamente: 'Próximamente', oculto: 'Ocultos', agotados: 'Agotados' };
function prodMatch(p, k) {
  if (k === 'todos') return true;
  if (k === 'agotados') return p.status === 'disponible' && C.isSoldOut(p);
  return p.status === k;
}

// Resumen arriba del inventario: unidades que quedan y su valor a costo (costo promedio de Compras) y a precio de venta
function invSummary(ci) {
  let units = 0, cost = 0, retail = 0, noCost = 0;
  const byType = {};
  data.products.forEach((p) => {
    if (!p.stock) return;
    C.stockColors(p).map((c) => (c === 'unico' ? '' : c)).forEach((c) => p.sizes.forEach((s) => {
      const q = C.stockOf(p, c, s) || 0;
      if (!q) return;
      const dz = p.designs ? c : '', col = p.designs ? '' : c;
      const u = ci.unit({ id: p.id, color: col, size: s, design: dz, sku: C.variantSku(p, col, s, dz) });
      units += q; cost += q * u.v; retail += q * p.price;
      if (u.src === 'sin') noCost += q;
      byType[p.type] = (byType[p.type] || 0) + q;
    }));
  });
  return { units, cost, retail, noCost, byType };
}
function renderInvKpis() {
  const box = $('inv-kpis');
  if (!box) return;
  const v = invSummary(costIndex());
  const cats = Object.keys(v.byType).map((t) => `${v.byType[t]} ${esc((CFG.categories || {})[t] || t).toLowerCase()}`).join(' · ');
  box.innerHTML = `<div class="stat"><b>${v.units.toLocaleString('es-CL')}</b><span>Unidades en stock${cats ? '<br>' + cats : ''}</span></div>
    <div class="stat"><b>${money(Math.round(v.cost))}</b><span>Valorizado a costo${v.noCost ? `<br>⚠ ${v.noCost} u. sin costo en Compras (cuentan $0)` : ''}</span></div>
    <div class="stat"><b>${money(Math.round(v.retail))}</b><span>A precio de venta actual</span></div>
    <div class="stat"><b>${money(Math.round(v.retail - v.cost))}</b><span>Margen bruto si se vende todo<br>(antes de comisión y envío)</span></div>`;
}

function renderProducts() {
  renderInvKpis();
  const list = data.products;
  // Filtros: categoría (Poleras, Stickers, Neumáticos...) y estado; se combinan
  const enCat = (p) => prodCat === 'todas' || p.type === prodCat;
  $('prod-cats').innerHTML = ['todas', ...Object.keys(CFG.categories)].filter((k) => k === 'todas' || list.some((p) => p.type === k))
    .map((k) => `<button type="button" class="chip" data-cat="${k}" aria-pressed="${k === prodCat}">${k === 'todas' ? 'Todas' : esc(CFG.categories[k])}<span>${list.filter((p) => (k === 'todas' || p.type === k) && prodMatch(p, prodFilter)).length}</span></button>`)
    .join('');
  $('prod-filters').innerHTML = Object.keys(PROD_FILTERS)
    .map((k) => `<button type="button" class="chip" data-f="${k}" aria-pressed="${k === prodFilter}">${PROD_FILTERS[k]}<span>${list.filter((p) => enCat(p) && prodMatch(p, k)).length}</span></button>`)
    .join('');
  const box = $('products');
  const cats = CFG.categories;
  // Re-dibuja solo las tarjetas sin cambios pendientes
  const keep = {};
  dirty.forEach((id) => {
    const el = box.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (el) keep[id] = el;
  });
  const editing = document.activeElement && document.activeElement.closest && document.activeElement.closest('.product');
  if (editing && editing.querySelector('tr.arrivals') && !keep[editing.dataset.id] && document.activeElement.matches('input[data-c], input.add')) keep[editing.dataset.id] = editing;
  // ...y las que tienen abierto "Registrar llegada" (se actualiza solo el stock mostrado)
  box.querySelectorAll('.product').forEach((el) => {
    const open = el.querySelector('tr.arrivals:not([hidden])');
    if (!open || keep[el.dataset.id]) return;
    const p = list.find((x) => x.id === el.dataset.id);
    if (!p || !p.stock) return;
    el.querySelectorAll('input[data-c]').forEach((i) => {
      if (i === document.activeElement) return;
      const n = C.stockOf(p, i.dataset.c === 'unico' ? '' : i.dataset.c, i.dataset.s);
      i.value = n;
      i.classList.toggle('zero', n === 0);
    });
    keep[el.dataset.id] = el;
  });
  box.innerHTML = Object.keys(cats)
    .map((t) => {
      const ps = list.filter((p) => p.type === t && enCat(p) && prodMatch(p, prodFilter));
      return ps.length ? `<h2 class="cat-title">${esc(cats[t])}</h2>` + ps.map(productCard).join('') : '';
    })
    .join('') || '<p class="empty">No hay productos en esta lista.</p>';
  Object.keys(keep).forEach((id) => {
    const el = box.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (el) el.replaceWith(keep[id]);
  });
  renderAnalysis();
}
$('prod-filters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-f]');
  if (!b) return;
  prodFilter = b.dataset.f;
  renderProducts();
});
$('prod-cats').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cat]');
  if (!b) return;
  prodCat = b.dataset.cat;
  renderProducts();
});

// ---------- Stock: vistas "Análisis de stock" y "Modelos vendidos" + visor de fotos ----------
// Análisis: una fila por modelo y color (o diseño del sticker) con lo que queda en cada talla, filtrable por
// categoría, talla y color. Vendidos: lo que se vendió (pedidos pagados, tienda y manuales; sin muestras) en el período.
const sizeRank = (z) => C_SIZE(z); // orden de tallas (SIZE_ORDER más abajo)
const an = { mode: 'tienda', cat: 'todas', size: '', color: '', show: 'todo', sort: 'menos', q: '', period: '30d' };
const AN_SHOW = { todo: 'Todo', con: 'Con stock', pocas: 'Quedan 1–2', agot: 'Agotado' };
const AN_PERIODS = ['7d', '30d', 'mes', 'mesant', 'ano', 'todo'];

function variantThumb(p, c) {
  if (p.designs) return `../assets/logos/${c}.svg`;
  let imgs = C.orderedImages(p, c === 'unico' ? '' : c);
  if (!imgs.length && p.images) imgs = p.images;
  const back = imgs.find((src) => /-espalda/.test(src));
  return '../' + (back || imgs[0] || 'assets/logos/cl-shop.svg');
}
// Vendidas por producto|variante|talla en el período (unidades, plata, última venta)
function soldIndex(from, to) {
  const m = {};
  orders.forEach((o) => {
    if (!PAID.includes(o.status) || o.muestra || !o.paidDate || (from && o.paidDate < from) || (to && o.paidDate > to)) return;
    (o.lines || []).forEach((l) => {
      const k = [l.id, l.design || l.color || 'unico', fixText(l.size)].join('|');
      const r = (m[k] = m[k] || { u: 0, rev: 0, last: '' });
      r.u += Number(l.qty) || 0;
      r.rev += Number(l.net != null ? l.net : l.total) || 0;
      if (o.paidDate > r.last) r.last = o.paidDate;
    });
  });
  return m;
}
function anRows(sold) {
  const rows = [];
  data.products.forEach((p) => {
    if (p.cotizar) return;
    if (an.cat !== 'todas' && p.type !== an.cat) return;
    const variants = p.designs && p.designs.length ? p.designs.map((d) => d.id) : p.colors.length ? p.colors : ['unico'];
    variants.forEach((c) => {
      if (an.color && c !== an.color) return;
      if (an.size && !p.sizes.includes(an.size)) return;
      const dz = p.designs ? p.designs.find((d) => d.id === c) : null;
      const label = dz ? dz.name : c === 'unico' ? '' : CFG.colors[c] || c;
      if (an.q && !(p.name + ' ' + label).toLowerCase().includes(an.q)) return;
      const sizes = p.sizes.map((z) => {
        const s = sold[[p.id, c, z].join('|')] || { u: 0, rev: 0, last: '' };
        return { z, n: p.stock ? C.stockOf(p, c === 'unico' ? '' : c, z) : null, sold: s.u, rev: s.rev, last: s.last };
      });
      const focus = an.size ? sizes.filter((s) => s.z === an.size) : sizes;
      const sum = (f) => focus.reduce((t, s) => t + (s[f] || 0), 0);
      rows.push({ p, c, label, sizes, ctrl: !!p.stock, n: p.stock ? sum('n') : null, sold: sum('sold'), rev: sum('rev'), last: focus.reduce((a, s) => (s.last > a ? s.last : a), '') });
    });
  });
  return rows;
}
function anChips(id, opts, val, attr) {
  $(id).innerHTML = opts.map(([k, l, n]) => `<button type="button" class="chip" data-${attr}="${esc(k)}" aria-pressed="${k === val}">${l}${n != null ? `<span>${n}</span>` : ''}</button>`).join('');
}
function renderAnalysis() {
  const box = $('stk-analisis');
  if (!box || box.hidden) return;
  if (!$('an-cat')) {
    $('an-filters').innerHTML = `<div class="an-row"><span class="an-l">Categoría</span><div class="filters" id="an-cat"></div></div>
      <div class="an-row"><span class="an-l">Talla</span><div class="filters" id="an-size"></div></div>
      <div class="an-row" id="an-color-row"><span class="an-l">Color</span><div class="filters" id="an-color"></div></div>
      <div class="an-row" id="an-show-row"><span class="an-l">Mostrar</span><div class="filters" id="an-show"></div></div>
      <div class="an-row"><span class="an-l" id="an-period-l">Vendidas en</span><div class="filters" id="an-period"></div></div>
      <div class="an-row an-tools"><input type="search" id="an-q" placeholder="Buscar modelo o diseño…" aria-label="Buscar modelo">
        <label>Ordenar <select id="an-sort"><option value="menos">Menos stock primero</option><option value="mas">Más stock primero</option><option value="vend">Más vendidos</option><option value="nombre">Nombre</option></select></label></div>`;
  }
  const vend = an.mode === 'vendidos';
  const [from, to] = an.period === 'todo' ? ['', ''] : periodRange(an.period);
  const sold = soldIndex(from, to);
  const inCat = data.products.filter((p) => !p.cotizar && (an.cat === 'todas' || p.type === an.cat));
  anChips('an-cat', [['todas', 'Todas'], ...Object.keys(CFG.categories).filter((k) => k !== 'neumaticos' && data.products.some((p) => p.type === k)).map((k) => [k, esc(CFG.categories[k])])], an.cat, 'acat');
  const sizes = [...new Set(inCat.flatMap((p) => p.sizes))].sort((a, b) => sizeRank(a) - sizeRank(b));
  if (an.size && !sizes.includes(an.size)) an.size = '';
  anChips('an-size', [['', 'Todas'], ...sizes.map((z) => [z, esc(z)])], an.size, 'asize');
  const colors = Object.keys(CFG.colors).filter((c) => inCat.some((p) => !p.designs && p.colors.includes(c)));
  if (an.color && !colors.includes(an.color)) an.color = '';
  $('an-color-row').hidden = !colors.length;
  anChips('an-color', [['', 'Todos'], ...colors.map((c) => [c, esc(CFG.colors[c])])], an.color, 'acolor');
  $('an-show-row').hidden = vend;
  anChips('an-show', Object.entries(AN_SHOW), an.show, 'ashow');
  $('an-period-l').textContent = vend ? 'Período' : 'Vendidas en';
  anChips('an-period', AN_PERIODS.map((k) => [k, PERIODS[k]]), an.period, 'aper');
  $('an-sort').value = vend && an.sort === 'menos' ? 'vend' : an.sort;

  let rows = anRows(sold);
  if (vend) rows = rows.filter((r) => r.sold > 0);
  else {
    rows = rows.filter((r) => r.ctrl);
    if (an.show === 'con') rows = rows.filter((r) => r.n > 0);
    if (an.show === 'pocas') rows = rows.filter((r) => (an.size ? r.n >= 1 && r.n <= 2 : r.sizes.some((s) => s.n >= 1 && s.n <= 2)));
    if (an.show === 'agot') rows = rows.filter((r) => (an.size ? r.n === 0 : r.sizes.some((s) => s.n === 0)));
  }
  const sort = $('an-sort').value;
  const byName = (a, b) => (a.p.name + a.label).localeCompare(b.p.name + b.label, 'es');
  rows.sort(sort === 'mas' ? (a, b) => b.n - a.n || byName(a, b) : sort === 'vend' ? (a, b) => b.sold - a.sold || b.rev - a.rev || byName(a, b) : sort === 'nombre' ? byName : (a, b) => a.n - b.n || b.sold - a.sold || byName(a, b));

  // KPIs
  const per = an.period === 'todo' ? 'desde el inicio' : PERIODS[an.period].toLowerCase();
  if (vend) {
    const u = rows.reduce((t, r) => t + r.sold, 0), rev = rows.reduce((t, r) => t + r.rev, 0);
    const bySize = {};
    rows.forEach((r) => r.sizes.forEach((s) => { if (!an.size || s.z === an.size) bySize[s.z] = (bySize[s.z] || 0) + s.sold; }));
    const tallas = Object.keys(bySize).filter((z) => bySize[z]).sort((a, b) => sizeRank(a) - sizeRank(b)).map((z) => `${esc(z)} ${bySize[z]}`).join(' · ');
    $('an-kpis').innerHTML = `<div class="stat"><b>${u}</b><span>Unidades vendidas (${esc(per)})</span></div>
      <div class="stat"><b>${money(rev)}</b><span>Vendido en esos modelos</span></div>
      <div class="stat"><b>${rows.length}</b><span>Modelos/colores con ventas</span></div>
      <div class="stat"><b class="an-sm">${tallas || '—'}</b><span>Unidades por talla</span></div>`;
  } else {
    const cells = rows.flatMap((r) => r.sizes.filter((s) => !an.size || s.z === an.size));
    $('an-kpis').innerHTML = `<div class="stat"><b>${cells.reduce((t, s) => t + (s.n || 0), 0)}</b><span>Unidades${an.size ? ' talla ' + esc(an.size) : ''}${an.color ? ' en ' + esc(CFG.colors[an.color]).toLowerCase() : ''}</span></div>
      <div class="stat"><b>${rows.length}</b><span>Modelos/colores en la lista</span></div>
      <div class="stat"><b style="color:var(--amber,#c77700)">${cells.filter((s) => s.n >= 1 && s.n <= 2).length}</b><span>Tallas con 1–2 unidades</span></div>
      <div class="stat"><b style="color:var(--red)">${cells.filter((s) => s.n === 0).length}</b><span>Tallas agotadas</span></div>`;
  }

  $('an-list').innerHTML = rows.length ? `<div class="an-list">${rows.map((r) => {
    const cells = r.sizes.map((s) => {
      const cls = vend ? (s.sold ? ' hit' : ' none') : s.n == null ? '' : s.n === 0 ? ' zero' : s.n <= 2 ? ' low' : '';
      return `<div class="an-cell${cls}${an.size === s.z ? ' focus' : ''}${an.size && an.size !== s.z ? ' dim' : ''}"><span class="an-z">${esc(s.z)}</span>${vend
        ? `<b>${s.sold || '·'}</b><small${s.n === 0 ? ' class="bad"' : ''}>${s.n == null ? 'sin control' : 'quedan ' + s.n}</small>`
        : `<b>${s.n}</b><small>${s.sold ? 'vend. ' + s.sold : '&nbsp;'}</small>`}</div>`;
    }).join('');
    const tot = vend ? `<b>${r.sold}</b><small>vendidas${r.rev ? '<br>' + money(r.rev) : ''}${r.last ? '<br>última ' + fmtDate(r.last).slice(0, 5) : ''}</small>`
      : `<b>${r.n}</b><small>${an.size ? 'en ' + esc(an.size) : 'en total'}${r.sold ? '<br>vend. ' + r.sold : ''}</small>`;
    return `<div class="an-item">
      <button type="button" class="an-pic${r.p.designs ? ' dz' : ''}" data-gal="${esc(r.p.id)}" data-gc="${esc(r.c)}" title="Ver fotos"><img src="${esc(variantThumb(r.p, r.c))}" alt="" loading="lazy"></button>
      <div class="an-name"><b>${esc(r.p.name)}</b>${r.label ? `<span class="hint">${esc(r.label)}</span>` : ''}</div>
      <div class="an-cells">${cells}</div>
      <div class="an-tot">${tot}</div>
    </div>`;
  }).join('')}</div>
  <p class="hint" style="margin-top:8px">${vend ? 'Cuenta pedidos pagados de la tienda y ventas manuales (sin muestras). Con un cambio de talla cuenta lo que se llevó.' : `Rojo = agotado · naranjo = quedan 1 o 2 · "vend." = vendidas ${esc(per)}. Toca la foto para ver todas las fotos del modelo.`}</p>`
    : `<p class="empty">${vend ? 'No hay ventas con estos filtros en este período.' : 'No hay modelos con estos filtros.'}</p>`;
}
$('stk-mode').addEventListener('click', (e) => {
  const b = e.target.closest('[data-m]');
  if (!b) return;
  an.mode = b.dataset.m;
  if (an.mode === 'vendidos' && an.sort === 'menos') an.sort = 'vend';
  if (an.mode === 'analisis' && an.sort === 'vend') an.sort = 'menos';
  $('stk-mode').querySelectorAll('[data-m]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  $('stk-tienda').hidden = an.mode !== 'tienda';
  $('stk-analisis').hidden = an.mode === 'tienda';
  renderAnalysis();
});
$('an-filters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-acat], [data-asize], [data-acolor], [data-ashow], [data-aper]');
  if (!b) return;
  const d = b.dataset;
  if (d.acat != null) an.cat = d.acat;
  if (d.asize != null) an.size = d.asize;
  if (d.acolor != null) an.color = d.acolor;
  if (d.ashow != null) an.show = d.ashow;
  if (d.aper != null) an.period = d.aper;
  renderAnalysis();
});
$('an-filters').addEventListener('input', (e) => { if (e.target.id === 'an-q') { an.q = e.target.value.trim().toLowerCase(); renderAnalysis(); } });
$('an-filters').addEventListener('change', (e) => { if (e.target.id === 'an-sort') { an.sort = e.target.value; renderAnalysis(); } });

// Visor de fotos: todas las fotos del modelo, por color; en el sticker el diseño elegido
const lb = { p: null, c: '', i: 0, imgs: [] };
function galImgs(p, c) {
  if (p.designs) return [`assets/logos/${c}.svg`];
  let imgs = C.orderedImages(p, c === 'unico' ? '' : c);
  if (!imgs.length && p.images) imgs = p.images;
  return imgs;
}
function openGallery(id, c) {
  const p = productById(id);
  if (!p) return;
  lb.p = p;
  lb.c = c || (p.designs ? p.designs[0].id : p.colors[0] || 'unico');
  lb.i = 0;
  drawGallery();
  $('lightbox').hidden = false;
  document.body.classList.add('lb-open');
}
function drawGallery() {
  const p = lb.p;
  lb.imgs = galImgs(p, lb.c);
  if (lb.i >= lb.imgs.length) lb.i = 0;
  const dz = p.designs ? p.designs.find((d) => d.id === lb.c) : null;
  $('lb-title').textContent = p.name + (dz ? ' · ' + dz.name : lb.c !== 'unico' && CFG.colors[lb.c] ? ' · ' + CFG.colors[lb.c] : '');
  $('lb-img').src = '../' + (lb.imgs[lb.i] || 'assets/logos/cl-shop.svg');
  $('lb-img').classList.toggle('dz', !!p.designs);
  $('lightbox').querySelectorAll('.lb-nav').forEach((b) => (b.hidden = lb.imgs.length < 2));
  $('lb-colors').innerHTML = !p.designs && p.colors.length > 1 ? p.colors.map((c) => `<button type="button" class="chip" data-lbc="${c}" aria-pressed="${c === lb.c}">${esc(CFG.colors[c])}</button>`).join('') : '';
  $('lb-thumbs').innerHTML = lb.imgs.length > 1 ? lb.imgs.map((src, i) => `<button type="button" data-lbi="${i}" aria-pressed="${i === lb.i}"><img src="../${esc(src)}" alt="" loading="lazy"></button>`).join('') : '';
  $('lb-ficha').href = `../producto.html?id=${encodeURIComponent(p.id)}${p.designs ? '&d=' + encodeURIComponent(lb.c) : lb.c !== 'unico' ? '&color=' + encodeURIComponent(lb.c) : ''}`;
}
function closeGallery() { $('lightbox').hidden = true; document.body.classList.remove('lb-open'); }
$('lightbox').addEventListener('click', (e) => {
  if (e.target.id === 'lightbox' || e.target.closest('#lb-x')) return closeGallery();
  const nav = e.target.closest('[data-lb]');
  if (nav) { lb.i = (lb.i + Number(nav.dataset.lb) + lb.imgs.length) % lb.imgs.length; return drawGallery(); }
  const t = e.target.closest('[data-lbi]');
  if (t) { lb.i = Number(t.dataset.lbi); return drawGallery(); }
  const c = e.target.closest('[data-lbc]');
  if (c) { lb.c = c.dataset.lbc; lb.i = 0; return drawGallery(); }
});
document.addEventListener('keydown', (e) => {
  if ($('lightbox').hidden) return;
  if (e.key === 'Escape') closeGallery();
  if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && lb.imgs.length > 1) { lb.i = (lb.i + (e.key === 'ArrowRight' ? 1 : -1) + lb.imgs.length) % lb.imgs.length; drawGallery(); }
});
// deslizar con el dedo en el celular
(() => {
  let x0 = null;
  $('lb-img').addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  $('lb-img').addEventListener('touchend', (e) => {
    if (x0 == null || lb.imgs.length < 2) return;
    const dx = e.changedTouches[0].clientX - x0;
    x0 = null;
    if (Math.abs(dx) > 40) { lb.i = (lb.i + (dx < 0 ? 1 : -1) + lb.imgs.length) % lb.imgs.length; drawGallery(); }
  });
})();
document.addEventListener('click', (e) => {
  const g = e.target.closest('[data-gal]');
  if (!g) return;
  e.preventDefault();
  openGallery(g.dataset.gal, g.dataset.gc);
});

function markDirty(card, on) {
  const id = card.dataset.id;
  if (on) dirty.add(id);
  else dirty.delete(id);
  card.classList.toggle('dirty', on);
  card.querySelector('[data-act="save"]').disabled = !on;
  card.querySelector('[data-act="discard"]').hidden = !on;
}

const fp = (...parts) => new FieldPath('products', ...parts);

$('products').addEventListener('input', (e) => {
  const card = e.target.closest('.product');
  if (!card || e.target.classList.contains('add')) return;
  if (e.target.matches('[data-f]')) markDirty(card, true);
});

// Stock: cada casilla se guarda sola al cambiarla (al salir de la casilla o con Enter)
$('products').addEventListener('change', async (e) => {
  const i = e.target;
  if (!i.matches('input[data-c]')) return;
  const card = i.closest('.product');
  const id = card.dataset.id;
  const p = data.products.find((x) => x.id === id);
  const n = Math.max(0, Math.floor(Number(i.value) || 0));
  i.value = n;
  if (n === C.stockOf(p, i.dataset.c === 'unico' ? '' : i.dataset.c, i.dataset.s)) return;
  try {
    await updateDoc(CATALOG, fp(id, 'stock', i.dataset.c, i.dataset.s), n);
    toast(`Stock ${i.dataset.s !== 'Única' ? 'talla ' + i.dataset.s : ''} ${i.dataset.c === 'unico' ? '' : colorName(i.dataset.c).toLowerCase()}: ${plural(n, 'unidad', 'unidades')} ✓`.replace(/\s+/g, ' '));
  } catch (err) {
    fail(err);
  }
});
$('products').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('input[data-c], input.add')) {
    e.preventDefault();
    if (e.target.matches('input[data-c]')) e.target.blur();
    else e.target.closest('.product').querySelector('[data-act="add-stock"]').click();
  }
});

$('products').addEventListener('click', async (e) => {
  const card = e.target.closest('.product');
  if (!card) return;
  const id = card.dataset.id;
  const p = data.products.find((x) => x.id === id);
  const b = e.target.closest('button, input[type="checkbox"]');
  if (!b) return;
  try {
    // Estado: se guarda al tiro
    if (b.dataset.v) {
      if (b.dataset.v === p.status) return;
      await updateDoc(CATALOG, fp(id, 'status'), b.dataset.v);
      toast(`${p.name}: ${C.STATUS[b.dataset.v]}`);
      return;
    }
    const act = b.dataset.act;
    if (act === 'stock-on') {
      if (b.checked) {
        const zeros = {};
        C.stockColors(p).forEach((c) => { zeros[c] = {}; p.sizes.forEach((s) => (zeros[c][s] = 0)); });
        await updateDoc(CATALOG, fp(id, 'stock'), zeros);
        toast('Stock activado: registra la llegada de unidades');
      } else {
        if (!confirm('¿Dejar de controlar el stock de este producto? Se podrá comprar sin límite.')) { b.checked = true; return; }
        await updateDoc(CATALOG, fp(id, 'stock'), null);
        toast('Control de stock desactivado');
      }
      return;
    }
    if (act === 'arrivals') {
      const show = card.querySelector('tr.arrivals').hidden;
      card.querySelectorAll('.arrivals').forEach((r) => (r.hidden = !show));
      if (show) { const first = card.querySelector('input.add'); if (first) first.focus(); }
      else card.querySelectorAll('input.add').forEach((i) => (i.value = ''));
      return;
    }
    if (act === 'add-stock') {
      const args = [];
      let units = 0;
      card.querySelectorAll('input.add').forEach((i) => {
        const n = Math.floor(Number(i.value));
        if (n > 0) { args.push(fp(id, 'stock', i.dataset.addC, i.dataset.addS), increment(n)); units += n; }
      });
      if (!args.length) return toast('Escribe cuántas unidades llegaron', true);
      await updateDoc(CATALOG, ...args);
      card.querySelectorAll('.arrivals').forEach((r) => (r.hidden = true));
      renderProducts();
      toast(`+${plural(units, 'unidad sumada', 'unidades sumadas')} al stock`);
      return;
    }
    if (act === 'discard') {
      markDirty(card, false);
      card.replaceWith(Object.assign(document.createElement('div'), { innerHTML: productCard(p) }).firstElementChild);
      return;
    }
    if (act === 'save') {
      const args = [];
      const name = card.querySelector('[data-f="name"]').value.trim();
      const price = Math.round(Number(card.querySelector('[data-f="price"]').value));
      const desc = card.querySelector('[data-f="desc"]').value.trim();
      if (name.length < 3) return toast('El nombre es muy corto', true);
      if (!Number.isInteger(price) || (p.cotizar ? price < 0 : price < 100)) return toast('Revisa el precio', true);
      if (name !== p.name) args.push(fp(id, 'name'), name);
      if (price !== p.listPrice) args.push(fp(id, 'price'), price);
      const sku = C.cleanSku(card.querySelector('[data-f="sku"]').value);
      if (!sku) return toast('Escribe un SKU (letras, números y guiones)', true);
      const taken = data.products.find((x) => x.id !== id && x.sku === sku);
      if (taken) return toast('Ese SKU ya lo usa ' + taken.name, true);
      if (sku !== p.sku) args.push(fp(id, 'sku'), sku);
      if (desc !== p.desc) args.push(fp(id, 'desc'), desc);
      markDirty(card, false);
      if (!args.length) return renderProducts();
      await updateDoc(CATALOG, ...args);
      toast('Guardado ✓');
    }
  } catch (err) {
    fail(err);
  }
});

// ---------- Ajustes ----------
function renderSettings() {
  if ($('settings').contains(document.activeElement)) return;
  const s = data.settings;
  $('s-rm').value = s.deliveryDaysRM;
  $('s-reg').value = s.deliveryDaysRegiones;
  $('s-range').value = s.rangeDays;
  $('s-cutoff').value = s.pickupCutoff;
  $('s-alert').value = s.alertDays;
  $('s-holidays').value = s.holidays.join('\n');
  $('s-aviso').value = s.aviso;
  if (!pz.dirty) { pz.despacho = new Set(s.pausaDespacho); pz.retiro = new Set(s.pausaRetiro); }
  renderPausa();
}
// Días sin entregas: calendario donde se tocan los días (envío a domicilio, retiro o los dos).
// Se guardan con "Guardar ajustes" en settings.pausaDespacho / pausaRetiro (core.js los usa en la promesa).
const pz = { despacho: new Set(), retiro: new Set(), modo: 'despacho', mes: 0, dirty: false };
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DSEM = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const ymdOf = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
function pzSettings() { return { ...data.settings, pausaDespacho: [...pz.despacho].sort(), pausaRetiro: [...pz.retiro].sort() }; }
// "del lunes 21 al domingo 27 de diciembre · el jueves 31 de diciembre"
function pzTramos(set) {
  const hoy = C.todayCL();
  const days = [...set].filter((d) => d >= hoy).sort();
  const out = [];
  days.forEach((d) => {
    const last = out[out.length - 1];
    if (last && addDays(last.to, 1) === d) last.to = d; else out.push({ from: d, to: d });
  });
  const txt = (d) => { const [y, m, dd] = d.split('-').map(Number); return `${DSEM[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]} ${dd} de ${MESES[m - 1]}`; };
  return out.map((t) => t.from === t.to ? 'el ' + txt(t.from) : `del ${txt(t.from).replace(/ de \S+$/, t.from.slice(0, 7) === t.to.slice(0, 7) ? '' : '$&')} al ${txt(t.to)}`);
}
function renderPausa() {
  const hoy = C.todayCL();
  const [hy, hm] = hoy.split('-').map(Number);
  const hol = new Set(data.settings.holidays);
  let html = '';
  for (let k = 0; k < 2; k++) {
    const y = hy + Math.floor((hm - 1 + pz.mes + k) / 12), m = (hm - 1 + pz.mes + k + 1200) % 12;
    const first = new Date(Date.UTC(y, m, 1)).getUTCDay(), n = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    let cells = '';
    for (let i = 0; i < (first + 6) % 7; i++) cells += '<span></span>';
    for (let d = 1; d <= n; d++) {
      const ymd = ymdOf(y, m, d), dow = new Date(Date.UTC(y, m, d)).getUTCDay();
      const nd = pz.despacho.has(ymd), nr = pz.retiro.has(ymd);
      const cls = ['d', ymd < hoy ? 'past' : '', ymd === hoy ? 'hoy' : '', hol.has(ymd) ? 'fer' : '', dow === 0 || dow === 6 ? 'fds' : '', nd ? 'nd' : '', nr ? 'nr' : ''].filter(Boolean).join(' ');
      cells += `<button type="button" class="${cls}" data-pz-dia="${ymd}"${ymd < hoy ? ' disabled' : ''} title="${hol.has(ymd) ? 'Feriado' : ''}"><b>${d}</b><i>${nd ? '🚚' : ''}${nr ? '📍' : ''}</i></button>`;
    }
    html += `<div class="pz-mes"><h3>${MESES[m]} ${y}</h3><div class="pz-grid"><em>lu</em><em>ma</em><em>mi</em><em>ju</em><em>vi</em><em>sá</em><em>do</em>${cells}</div></div>`;
  }
  $('pz-cal').innerHTML = html;
  document.querySelectorAll('[data-pz]').forEach((b) => b.classList.toggle('on', b.dataset.pz === pz.modo));
  // Resumen en palabras + lo que verá quien compre hoy
  const st = pzSettings(), now = new Date();
  const fila = (ico, nombre, set, hoyTxt) => {
    const t = pzTramos(set);
    return `<p><b>${ico} ${nombre}:</b> ${t.length ? 'sin entregas ' + t.join(', ') + '.' : 'todos los días normales.'}<br><small>${hoyTxt}</small></p>`;
  };
  const rm = C.promiseRange(now, 'rm', st), reg = C.promiseRange(now, 'regiones', st), ret = C.bestPickup(now, st, CFG).date;
  $('pz-resumen').innerHTML =
    fila('🚚', 'Envío a domicilio', pz.despacho, `Quien compre hoy: RM llega ${C.rangeText(rm)} · regiones ${C.rangeText(reg)}.`) +
    fila('📍', 'Retiro', pz.retiro, `Quien compre hoy retira ${C.dayWord(ret)}.`) +
    (pz.dirty ? '<p class="pz-sin">Cambios sin guardar: toca <b>Guardar ajustes</b>.</p>' : '') +
    (pz.despacho.size || pz.retiro.size ? '<button type="button" class="link" id="pz-limpiar">Quitar todos los días marcados</button>' : '');
}
let pzPaint = null; // en el PC se puede arrastrar el mouse para marcar varios días
function pzToggle(ymd, on) {
  const sets = pz.modo === 'ambos' ? [pz.despacho, pz.retiro] : [pz[pz.modo]];
  if (on == null) on = !sets.every((s) => s.has(ymd));
  sets.forEach((s) => (on ? s.add(ymd) : s.delete(ymd)));
  pz.dirty = true;
  return on;
}
$('settings').addEventListener('click', (e) => {
  const m = e.target.closest('[data-pz]');
  if (m) { pz.modo = m.dataset.pz; renderPausa(); return; }
  const nav = e.target.closest('[data-pz-mes]');
  if (nav) { pz.mes = Math.max(0, Math.min(10, pz.mes + Number(nav.dataset.pzMes))); renderPausa(); return; }
  if (e.target.closest('#pz-limpiar')) { pz.despacho.clear(); pz.retiro.clear(); pz.dirty = true; renderPausa(); return; }
  const d = e.target.closest('[data-pz-dia]');
  if (d && !pz.mouse) { pzToggle(d.dataset.pzDia); renderPausa(); } // celular y teclado (con mouse se marca al apretar)
});
$('settings').addEventListener('pointerdown', (e) => {
  pz.mouse = e.pointerType === 'mouse';
  const d = e.target.closest('[data-pz-dia]');
  if (!pz.mouse || !d || d.disabled) return;
  e.preventDefault();
  pzPaint = pzToggle(d.dataset.pzDia);
  renderPausa();
});
$('settings').addEventListener('pointerover', (e) => {
  if (pzPaint == null || e.pointerType !== 'mouse') return;
  const d = e.target.closest('[data-pz-dia]');
  if (d && !d.disabled) { pzToggle(d.dataset.pzDia, pzPaint); renderPausa(); }
});
window.addEventListener('pointerup', () => (pzPaint = null));
$('settings').addEventListener('keydown', () => (pz.mouse = false));
$('settings').addEventListener('submit', async (e) => {
  e.preventDefault();
  const holidays = $('s-holidays').value.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
  const bad = holidays.filter((h) => !/^\d{4}-\d{2}-\d{2}$/.test(h));
  if (bad.length) return toast('Fechas con formato incorrecto: ' + bad.join(', '), true);
  try {
    await updateDoc(CATALOG, 'settings', {
      deliveryDaysRM: Math.max(0, Math.floor(Number($('s-rm').value) || 0)),
      deliveryDaysRegiones: Math.max(0, Math.floor(Number($('s-reg').value) || 0)),
      alertDays: Math.max(0, Math.floor(Number($('s-alert').value) || 0)),
      rangeDays: Math.max(0, Math.floor(Number($('s-range').value) || 0)),
      pickupCutoff: /^\d{2}:\d{2}$/.test($('s-cutoff').value) ? $('s-cutoff').value : C.DEFAULT_SETTINGS.pickupCutoff,
      holidays: [...new Set(holidays)].sort(),
      // días sin entregas: solo los que vienen (los pasados ya no sirven)
      pausaDespacho: [...pz.despacho].filter((d) => d >= C.todayCL()).sort(),
      pausaRetiro: [...pz.retiro].filter((d) => d >= C.todayCL()).sort(),
      aviso: $('s-aviso').value.trim().slice(0, 200),
    });
    pz.dirty = false;
    renderPausa();
    $('s-saved').hidden = false;
    setTimeout(() => ($('s-saved').hidden = true), 2500);
    document.activeElement.blur();
  } catch (err) {
    fail(err);
  }
});

// ---------- Notificaciones push (panel instalado en el inicio del celular) ----------
// El dispositivo se suscribe con la clave pública VAPID y queda guardado en pushSubs/{id};
// las funciones (pedido pagado, alerta diaria) mandan la notificación a todos los dispositivos guardados.
const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const swReady = pushSupported ? navigator.serviceWorker.register('sw.js').catch((e) => { console.warn(e); return null; }) : Promise.resolve(null);
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function b64ToBytes(b64) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
async function subId(endpoint) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return Array.from(new Uint8Array(h)).slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function currentSub() {
  const reg = await swReady;
  return reg ? reg.pushManager.getSubscription() : null;
}
async function renderPush() {
  const st = $('push-status');
  const on = $('push-on'), off = $('push-off'), test = $('push-test');
  if (!pushSupported) {
    st.innerHTML = isIOS && !standalone
      ? '📱 En iPhone las notificaciones funcionan solo con el panel <b>agregado al inicio</b> y abierto desde ese ícono. Sigue los pasos de abajo.'
      : 'Este navegador no permite notificaciones push.';
    on.hidden = off.hidden = test.hidden = true;
    $('push-card').querySelector('details').open = isIOS;
    return;
  }
  const sub = await currentSub().catch(() => null);
  const denied = Notification.permission === 'denied';
  st.innerHTML = sub ? '✅ <b>Activadas en este dispositivo.</b>' : denied
    ? '⛔ Bloqueaste las notificaciones. En iPhone: Ajustes → Notificaciones → Panel TWH → Permitir.'
    : 'Desactivadas en este dispositivo.';
  on.hidden = !!sub || denied;
  off.hidden = test.hidden = !sub;
}
$('push-on').addEventListener('click', async () => {
  try {
    if (!F.vapidPublicKey) throw new Error('Falta la clave pública');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { renderPush(); return toast('No diste permiso para notificaciones', true); }
    const reg = await swReady;
    if (!reg) throw new Error('No se pudo registrar el service worker');
    await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(F.vapidPublicKey) });
    const j = sub.toJSON();
    await setDoc(doc(db, 'pushSubs', await subId(j.endpoint)), {
      endpoint: j.endpoint, keys: j.keys, device: navigator.userAgent.slice(0, 200), createdAt: serverTimestamp(), email: auth.currentUser.email,
    });
    toast('Notificaciones activadas ✓');
    renderPush();
    $('push-test').click();
  } catch (err) {
    fail(err);
  }
});
$('push-off').addEventListener('click', async () => {
  try {
    const sub = await currentSub();
    if (sub) {
      await deleteDoc(doc(db, 'pushSubs', await subId(sub.endpoint))).catch(() => {});
      await sub.unsubscribe();
    }
    toast('Notificaciones desactivadas en este dispositivo');
    renderPush();
  } catch (err) {
    fail(err);
  }
});
$('push-test').addEventListener('click', async () => {
  try {
    const r = await fetch(F.apiBase + '/probarPush', { method: 'POST', headers: { Authorization: 'Bearer ' + (await auth.currentUser.getIdToken()) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'No se pudo mandar la prueba');
    toast(j.sent ? 'Prueba enviada: debería llegarte en unos segundos' : 'No hay dispositivos activados', !j.sent);
  } catch (err) {
    fail(err);
  }
});
renderPush();

window.addEventListener('beforeunload', (e) => {
  if (dirty.size) { e.preventDefault(); e.returnValue = ''; }
});

// ---------- Utilidades compartidas por Inventario, Ventas y Descuentos ----------
function downloadCsv(name, head, rows) {
  const csv = [head, ...rows].map((r) => r.map((v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
// tildes rotas de carritos guardados antes del arreglo ("Ãšnica" → "Única")
const fixText = (s) => { s = String(s == null ? '' : s); if (!/[ÃÂ]/.test(s)) return s; var W = '\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178'; try { return decodeURIComponent(s.replace(/[\s\S]/g, function (c) { var n = c.charCodeAt(0); if (n > 255) { var i = W.indexOf(c); if (i < 0) throw 0; n = 128 + i; } return '%' + (n < 16 ? '0' : '') + n.toString(16); })); } catch (e) { return s; } };
const productById = (id) => data.products.find((p) => p.id === id);
function skuOfLine(l) {
  const p = productById(l.id);
  if (l.sku && !/[ÃÂ]/.test(l.sku)) return l.sku;
  return p ? C.variantSku(p, l.color, fixText(l.size), l.design) : l.sku || l.id;
}
const lineNet = (l) => (l.net != null ? l.net : l.total) || 0;
const orderPaid = (o) => Number(o.paidAmount != null ? o.paidAmount : o.total) || 0;
function addDays(ymd, n) {
  const d = new Date(ymd + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

// ---------- Inventario por SKU (CSV) ----------
$('export-stock').addEventListener('click', () => {
  const since = addDays(C.todayCL(), -30);
  const sold30 = {};
  orders.filter((o) => PAID.includes(o.status) && (o.paidDate || '') >= since).forEach((o) => (o.lines || []).forEach((l) => {
    const k = skuOfLine(l);
    sold30[k] = (sold30[k] || 0) + l.qty;
  }));
  const rows = [];
  data.products.forEach((p) => {
    // una fila por variante: color (ropa) o diseño (sticker)
    C.stockColors(p).map((c) => (c === 'unico' ? '' : c)).forEach((c) => p.sizes.forEach((s) => {
      const dz = p.designs ? c : '', col = p.designs ? '' : c;
      const sku = C.variantSku(p, col, s, dz);
      const st = C.stockOf(p, c, s);
      rows.push([sku, p.name, CFG.categories[p.type] || p.type, dz ? colorName(dz, p) : col ? CFG.colors[col] : '', s, st == null ? 'sin control' : st,
        p.listPrice, p.price, st == null ? '' : st * p.price, C.STATUS[p.status], sold30[sku] || 0]);
    }));
  });
  downloadCsv(`inventario-twh-${C.todayCL()}.csv`,
    ['SKU', 'Producto', 'Categoría', 'Color', 'Talla', 'Stock', 'Precio normal', 'Precio actual', 'Valor inventario', 'Estado', 'Vendidas últimos 30 días'], rows);
  toast('Inventario descargado');
});

// ---------- OTD (On Time Delivery): % de pedidos entregados a más tardar el último día prometido ----------
function renderOtd(list) {
  list = list.filter((o) => !o.muestra); // las muestras (me las quedo yo) no son entregas a clientes
  const r = C.otd(list);
  const groups = [['rm', 'RM'], ['regiones', 'Regiones'], ['retiro', 'Retiro']].map(([z, label]) => {
    const g = C.otd(list.filter((o) => ((o.shipping || {}).zone || 'rm') === z));
    return `<tr><td>${label}</td><td class="n">${g.total}</td><td class="n">${g.onTime}</td><td class="n">${g.late}</td><td class="n"><b>${g.pct == null ? '—' : g.pct + '%'}</b></td></tr>`;
  }).join('');
  const lateList = list.filter((o) => C.onTime(o) === false).map((o) => {
    const days = C.daysUntil(o.promisedDate, C.fulfilledDate(o)) * -1;
    return `<li>${esc(o.id)} · ${esc((o.customer || {}).name)} · prometido ${fmtDate(o.promisedDate)}, entregado ${fmtDate(C.fulfilledDate(o))} (<b>${plural(days, 'día', 'días')} tarde</b>)</li>`;
  });
  const color = r.pct == null ? '' : r.pct >= 95 ? 'var(--green)' : r.pct >= 85 ? '#B7791F' : 'var(--red)';
  $('otd').innerHTML = `<div class="otd-row">
      <div class="otd-big" style="color:${color || 'inherit'}">${r.pct == null ? '—' : r.pct + '%'}<span>${r.total ? `${r.onTime} de ${r.total} a tiempo` : 'Aún no hay entregas en este período'}</span></div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Entrega</th><th class="n">Entregados</th><th class="n">A tiempo</th><th class="n">Atrasados</th><th class="n">OTD</th></tr></thead><tbody>${groups}</tbody></table></div>
    </div>
    ${r.openLate ? `<p class="warn">⚠ ${plural(r.openLate, 'pedido', 'pedidos')} de este período ya pasó la fecha límite y aún no se entrega: contará como atrasado.</p>` : ''}
    ${lateList.length ? `<details><summary>Ver entregas atrasadas (${lateList.length})</summary><ul class="otd-late">${lateList.join('')}</ul></details>` : ''}
    <p class="hint">A tiempo = entregado (despacho) o listo para retiro a más tardar el último día del rango prometido. Meta sugerida: 95% o más.</p>`;
}

// ---------- Ventas ----------
const PERIODS = { hoy: 'Hoy', '7d': '7 días', mes: 'Este mes', mesant: 'Mes pasado', '30d': '30 días', ano: 'Este año', todo: 'Todo', rango: 'Elegir fechas' };
let period = 'mes';

function periodRange(k) {
  const t = C.todayCL();
  const first = t.slice(0, 8) + '01';
  if (k === 'hoy') return [t, t];
  if (k === '7d') return [addDays(t, -6), t];
  if (k === '30d') return [addDays(t, -29), t];
  if (k === 'mes') return [first, t];
  if (k === 'mesant') { const end = addDays(first, -1); return [end.slice(0, 8) + '01', end]; }
  if (k === 'ano') return [t.slice(0, 4) + '-01-01', t];
  if (k === 'rango') return [$('sales-from').value || first, $('sales-to').value || t];
  const firstPaid = orders.filter((o) => o.paidDate).map((o) => o.paidDate).sort()[0];
  return [firstPaid || t, t];
}

function renderSales() {
  if (!$('tab-ventas')) return;
  $('sales-period').innerHTML = Object.keys(PERIODS).map((k) => `<button type="button" class="chip" data-p="${k}" aria-pressed="${k === period}">${PERIODS[k]}</button>`).join('');
  $('sales-range').hidden = period !== 'rango';
  $('sales-df').innerHTML = dfBarHtml();
  const [from, to] = DF.range || periodRange(period);
  const inRange = (o) => PAID.includes(o.status) && o.paidDate && o.paidDate >= from && o.paidDate <= to;
  const list = applyDF(orders.filter(inRange));

  // Período anterior del mismo largo, para comparar
  const days = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1);
  const pFrom = addDays(from, -days), pTo = addDays(from, -1);
  const prev = applyDF(orders.filter((o) => PAID.includes(o.status) && o.paidDate && o.paidDate >= pFrom && o.paidDate <= pTo));

  const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
  const revenue = sum(list, orderPaid);
  const prevRevenue = sum(prev, orderPaid);
  const units = sum(list, (o) => sum(o.lines || [], (l) => l.qty));
  const shipping = sum(list, (o) => (o.shipping && o.shipping.cost) || 0);
  const coupons = sum(list, (o) => (o.discount && o.discount.amount) || 0);
  const offersSaved = sum(list, (o) => sum(o.lines || [], (l) => Math.max(0, ((l.list_price || l.unit_price) - l.unit_price) * l.qty)));
  const open = orders.filter((o) => C.OPEN_STATUS.includes(o.status)).length;
  const trend = (a, b) => {
    if (!b) return '';
    const d = Math.round(((a - b) / b) * 100);
    return ` <small style="color:${d >= 0 ? 'var(--green)' : 'var(--red)'}">${d >= 0 ? '▲' : '▼'} ${Math.abs(d)}%</small>`;
  };
  $('sales-kpis').innerHTML = [
    [money(revenue) + trend(revenue, prevRevenue), 'Ventas (total pagado)'],
    [list.length + trend(list.length, prev.length), 'Pedidos pagados'],
    [units, 'Unidades vendidas'],
    [money(list.length ? revenue / list.length : 0), 'Ticket promedio'],
    [money(coupons + offersSaved), `Descuentos dados (${money(coupons)} códigos · ${money(offersSaved)} ofertas)`],
    [money(shipping), 'Envíos cobrados'],
    [open, 'Pedidos por entregar (hoy)'],
  ].map(([b, s]) => `<div class="stat"><b>${b}</b><span>${s}</span></div>`).join('');

  renderOtd(list);

  // Gráfico por día (máx. 120 días; si es más largo, por mes)
  const byDay = {};
  list.forEach((o) => (byDay[o.paidDate] = (byDay[o.paidDate] || 0) + orderPaid(o)));
  let buckets = [];
  if (days <= 120) {
    for (let d = from; d <= to; d = addDays(d, 1)) buckets.push([d, byDay[d] || 0, fmtDate(d)]);
  } else {
    const byMonth = {};
    Object.keys(byDay).forEach((d) => (byMonth[d.slice(0, 7)] = (byMonth[d.slice(0, 7)] || 0) + byDay[d]));
    for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addDays(m + '-28', 5).slice(0, 7)) buckets.push([m, byMonth[m] || 0, m.split('-').reverse().join('-')]);
  }
  const max = Math.max(1, ...buckets.map((b) => b[1]));
  $('sales-chart').innerHTML = list.length
    ? `<div class="bars">${buckets.map((b) => `<div class="bar${b[1] ? '' : ' zero'}" ${b[1] ? dfAttr('range', b[0].length === 7 ? b[0] + '-01|' + b[0] + '-31' : b[0] + '|' + b[0], (b[0].length === 7 ? 'Mes ' : 'Día ') + b[2]) : ''}style="height:${b[1] ? Math.max(3, (b[1] / max) * 100) : 1}%" title="${b[2]}: ${money(b[1])}"></div>`).join('')}</div>
       <div class="bars-axis"><span>${buckets[0][2]}</span><span>Máximo: ${money(max)}</span><span>${buckets[buckets.length - 1][2]}</span></div>`
    : '<p class="empty" style="padding:20px 0">No hay ventas pagadas en este período.</p>';

  // Por SKU
  const bySku = {};
  list.forEach((o) => (o.lines || []).forEach((l) => {
    const k = skuOfLine(l);
    const r = bySku[k] || (bySku[k] = { sku: k, id: l.id, name: l.name, variant: lineText(l), type: l.type || (productById(l.id) || {}).type, color: l.color, design: l.design || '', size: l.size, units: 0, revenue: 0, orders: new Set() });
    r.units += l.qty;
    r.revenue += lineNet(l);
    r.orders.add(o.id);
  }));
  const skus = Object.values(bySku).sort((a, b) => b.revenue - a.revenue);
  const lineRevenue = sum(skus, (r) => r.revenue);
  const stockFor = (r) => { const p = productById(r.id); return p ? C.stockOf(p, r.design || r.color, r.size) : null; };

  // Más vendidos (por producto)
  const byProduct = {};
  skus.forEach((r) => {
    const x = byProduct[r.id] || (byProduct[r.id] = { id: r.id, name: r.name, units: 0, revenue: 0 });
    x.units += r.units;
    x.revenue += r.revenue;
  });
  const top = Object.values(byProduct).sort((a, b) => b.revenue - a.revenue).slice(0, 6);
  const topMax = top.length ? top[0].revenue : 1;
  $('sales-top').innerHTML = top.length
    ? top.map((t, i) => `<div class="top-item" ${dfAttr('product', t.id, t.name)}><span class="rank">${i + 1}</span><span>${esc(t.name)} <small class="hint">· ${plural(t.units, 'unidad', 'unidades')}</small></span><b>${money(t.revenue)}</b><span class="meter"><i style="width:${pct(t.revenue, topMax)}%"></i></span></div>`).join('')
    : '<p class="hint">Sin ventas en este período.</p>';

  // Stock bajo de lo que se vende
  const low = skus.map((r) => ({ ...r, stock: stockFor(r) })).filter((r) => r.stock != null && r.stock <= 2).sort((a, b) => a.stock - b.stock);
  $('sales-low').innerHTML = low.length
    ? `<table class="data"><thead><tr><th>SKU</th><th>Producto</th><th class="n">Vendidas</th><th class="n">Quedan</th></tr></thead><tbody>${low.map((r) => `<tr><td><span class="sku">${esc(r.sku)}</span></td><td>${esc(r.name)} <small class="hint">${esc(r.variant)}</small></td><td class="n">${r.units}</td><td class="n"><b style="color:${r.stock ? 'var(--amber)' : 'var(--red)'}">${r.stock}</b></td></tr>`).join('')}</tbody></table>`
    : '<p class="hint">Todo bien: nada de lo que se vende está por agotarse (o no tiene control de stock).</p>';

  // Tabla por SKU
  const q = $('sku-search').value.trim().toLowerCase();
  const shown = q ? skus.filter((r) => (r.sku + ' ' + r.name + ' ' + r.variant).toLowerCase().includes(q)) : skus;
  $('sales-sku').innerHTML = shown.length
    ? `<thead><tr><th>SKU</th><th>Producto</th><th>Variante</th><th class="n">Unidades</th><th class="n">Pedidos</th><th class="n">Ventas</th><th class="n">% del total</th><th class="n">Stock</th></tr></thead>
      <tbody>${shown.map((r) => { const st = stockFor(r); return `<tr ${dfAttr('sku', r.sku, r.sku)}><td><span class="sku">${esc(r.sku)}</span></td><td>${esc(r.name)}</td><td>${esc(r.variant)}</td><td class="n">${r.units}</td><td class="n">${r.orders.size}</td><td class="n">${money(r.revenue)}</td><td class="n">${pct(r.revenue, lineRevenue)}%</td><td class="n">${st == null ? '—' : st}</td></tr>`; }).join('')}</tbody>
      <tfoot><tr><td colspan="3">Total</td><td class="n">${sum(shown, (r) => r.units)}</td><td></td><td class="n">${money(sum(shown, (r) => r.revenue))}</td><td></td><td></td></tr></tfoot>`
    : '<tbody><tr><td class="hint">Sin ventas en este período.</td></tr></tbody>';

  // Por categoría
  const byCat = {};
  skus.forEach((r) => { const c = byCat[r.type] || (byCat[r.type] = { units: 0, revenue: 0 }); c.units += r.units; c.revenue += r.revenue; });
  const cats = Object.keys(byCat).sort((a, b) => byCat[b].revenue - byCat[a].revenue);
  $('sales-cat').innerHTML = cats.length
    ? `<thead><tr><th>Categoría</th><th class="n">Unidades</th><th class="n">Ventas</th><th class="n">%</th></tr></thead><tbody>${cats.map((c) => `<tr ${dfAttr('category', c, CFG.categories[c] || c)}><td>${esc(CFG.categories[c] || c)}</td><td class="n">${byCat[c].units}</td><td class="n">${money(byCat[c].revenue)}</td><td class="n">${pct(byCat[c].revenue, lineRevenue)}%</td></tr>`).join('')}</tbody>`
    : '<tbody><tr><td class="hint">Sin ventas.</td></tr></tbody>';

  // Por región
  const byReg = {};
  list.forEach((o) => {
    const s = o.shipping || {};
    const k = regionKey(o);
    const r = byReg[k] || (byReg[k] = { orders: 0, revenue: 0 });
    r.orders++;
    r.revenue += orderPaid(o);
  });
  const regs = Object.keys(byReg).sort((a, b) => byReg[b].revenue - byReg[a].revenue);
  $('sales-region').innerHTML = regs.length
    ? `<thead><tr><th>Región</th><th class="n">Pedidos</th><th class="n">Ventas</th></tr></thead><tbody>${regs.map((k) => `<tr ${dfAttr('region', k, k)}><td>${esc(k)}</td><td class="n">${byReg[k].orders}</td><td class="n">${money(byReg[k].revenue)}</td></tr>`).join('')}</tbody>`
    : '<tbody><tr><td class="hint">Sin ventas.</td></tr></tbody>';

  // Descuentos usados
  const disc = {};
  list.forEach((o) => {
    if (o.discount && o.discount.code) {
      const d = disc['Código ' + o.discount.code] || (disc['Código ' + o.discount.code] = { orders: 0, amount: 0, revenue: 0 });
      d.orders++; d.amount += o.discount.amount; d.revenue += orderPaid(o);
    }
    const seen = new Set();
    (o.lines || []).forEach((l) => {
      const saved = Math.max(0, ((l.list_price || l.unit_price) - l.unit_price) * l.qty);
      if (!saved) return;
      const k = 'Oferta ' + (l.offer || '');
      const d = disc[k] || (disc[k] = { orders: 0, amount: 0, revenue: 0 });
      if (!seen.has(k)) { d.orders++; seen.add(k); }
      d.amount += saved; d.revenue += lineNet(l);
    });
  });
  const dk = Object.keys(disc).sort((a, b) => disc[b].amount - disc[a].amount);
  $('sales-disc').innerHTML = dk.length
    ? `<thead><tr><th>Descuento</th><th class="n">Pedidos</th><th class="n">Descontado</th><th class="n">Ventas con descuento</th></tr></thead><tbody>${dk.map((k) => `<tr><td>${esc(k)}</td><td class="n">${disc[k].orders}</td><td class="n">${money(disc[k].amount)}</td><td class="n">${money(disc[k].revenue)}</td></tr>`).join('')}</tbody>`
    : '<tbody><tr><td class="hint">No se usaron descuentos en este período.</td></tr></tbody>';

  renderSales.last = { from, to, skus, stockFor };
}

$('sales-period').addEventListener('click', (e) => {
  const b = e.target.closest('[data-p]');
  if (!b) return;
  period = b.dataset.p;
  delete DF.range; delete DF._range;
  if (period === 'rango' && !$('sales-from').value) {
    const [f, t] = periodRange('30d');
    $('sales-from').value = f;
    $('sales-to').value = t;
  }
  renderSales();
});
$('sales-from').addEventListener('change', renderSales);
$('sales-to').addEventListener('change', renderSales);
$('sku-search').addEventListener('input', renderSales);
$('export-sales').addEventListener('click', () => {
  const L = renderSales.last;
  if (!L || !L.skus.length) return toast('No hay ventas en este período', true);
  downloadCsv(`ventas-por-sku-twh-${L.from}-a-${L.to}.csv`, ['SKU', 'Producto', 'Variante', 'Categoría', 'Unidades', 'Pedidos', 'Ventas', 'Stock actual'],
    L.skus.map((r) => { const st = L.stockFor(r); return [r.sku, r.name, r.variant, CFG.categories[r.type] || r.type, r.units, r.orders.size, r.revenue, st == null ? 'sin control' : st]; }));
});

// ---------- Descuentos ----------
let form = null; // lo que se está creando o editando

function discStatus(d) {
  const t = C.todayCL();
  if (d.active === false) return ['Pausado', 'gray'];
  if (d.to && d.to < t) return ['Vencido', 'gray'];
  if (d.from && d.from > t) return [`Parte el ${fmtDate(d.from)}`, 'amber'];
  if (d.maxUses && (d.uses || 0) >= d.maxUses) return ['Agotado', 'gray'];
  return ['Activo ahora', 'green'];
}
const discBig = (d) => (d.kind === 'amount' ? '-' + money(d.value) : d.value + '% OFF');
function discScope(d) {
  if (d.scope === 'category') return 'en ' + (d.targets || []).map((t) => CFG.categories[t] || t).join(', ');
  if (d.scope === 'products') {
    const names = (d.targets || []).map((id) => (productById(id) || {}).name).filter(Boolean);
    return names.length <= 2 ? 'en ' + names.join(' y ') : `en ${names.length} productos`;
  }
  return 'en toda la tienda';
}
function discDates(d) {
  if (d.from && d.to) return `del ${fmtDate(d.from)} al ${fmtDate(d.to)}`;
  if (d.from) return `desde el ${fmtDate(d.from)}`;
  if (d.to) return `hasta el ${fmtDate(d.to)}`;
  return 'sin fecha de término';
}

function renderDiscounts() {
  if (!$('tab-descuentos')) return;
  const offers = (raw && raw.offers) || {};
  const ids = Object.keys(offers).sort((a, b) => (offers[b].createdAt || '').localeCompare(offers[a].createdAt || ''));
  $('offers-list').innerHTML = ids.length
    ? ids.map((id) => {
        const o = offers[id];
        const [st, cls] = discStatus(o);
        const affected = data.products.filter((p) => C.offerApplies({ ...o, active: true, from: '', to: '' }, p, C.todayCL())).length;
        return `<article class="card disc-row${cls === 'gray' ? ' off' : ''}" data-offer="${esc(id)}">
          <div class="big">${discBig(o)}</div>
          <div><b>${esc(o.name || 'Oferta')}</b> <span class="pill ${cls}">${st}</span>
            <div class="meta">${discBig(o)} ${discScope(o)} · ${discDates(o)} · ${plural(affected, 'producto', 'productos')}</div></div>
          <div class="acts">
            <label class="switch"><input type="checkbox" data-act="toggle" ${o.active === false ? '' : 'checked'}> Activa</label>
            <button type="button" class="btn small" data-act="edit">Editar</button>
            <button type="button" class="btn small ghost" data-act="del">Eliminar</button>
          </div></article>`;
      }).join('')
    : '<p class="hint">Todavía no hay ofertas. Crea una con "+ Nueva oferta".</p>';

  const cs = coupons.slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  $('coupons-list').innerHTML = cs.length
    ? cs.map((c) => {
        const [st, cls] = discStatus(c);
        return `<article class="card disc-row${cls === 'gray' ? ' off' : ''}" data-coupon="${esc(c.code)}">
          <div class="big">${discBig(c)}</div>
          <div><span class="code">${esc(c.code)}</span> <span class="pill ${cls}">${st}</span>
            <div class="meta">${discBig(c)} ${discScope(c)}${c.minSubtotal ? ' · compra mínima ' + money(c.minSubtotal) : ''} · ${discDates(c)}</div>
            <div class="meta">Usado <b>${plural(c.uses || 0, 'vez', 'veces')}</b>${c.maxUses ? ' de ' + c.maxUses : ''}${c.name ? ' · ' + esc(c.name) : ''}${c.soloRecordatorio ? ' · <b>solo para quienes recibieron el recordatorio de carrito (1 vez por correo)</b>' : ''}${c.soloPrimeraCompra ? ' · <b>popup de bienvenida: solo el correo que lo pidió y en su primera compra</b>' : ''}</div></div>
          <div class="acts">
            <label class="switch"><input type="checkbox" data-act="toggle" ${c.active === false ? '' : 'checked'}> Activo</label>
            <button type="button" class="btn small" data-act="copy">Copiar código</button>
            <button type="button" class="btn small" data-act="edit">Editar</button>
            <button type="button" class="btn small ghost" data-act="del">Eliminar</button>
          </div></article>`;
      }).join('')
    : '<p class="hint">Todavía no hay códigos. Crea uno con "+ Nuevo código".</p>';
}

function openForm(type, existing, key) {
  form = existing
    ? { type, key, ...JSON.parse(JSON.stringify(existing)) }
    : { type, key: null, name: '', code: '', kind: 'percent', value: type === 'coupon' ? 10 : 20, scope: 'all', targets: [], from: '', to: '', minSubtotal: '', maxUses: '', active: true };
  renderForm();
  $('disc-form').hidden = false;
  $('disc-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function formPreview() {
  const f = form;
  const v = Number(f.value) || 0;
  if (!v) return 'Escribe cuánto descuento quieres dar.';
  const what = f.kind === 'amount' ? `<b>${money(v)} de descuento</b>` : `<b>${v}% de descuento</b>`;
  const scope = discScope(f);
  const dates = discDates(f);
  let text = f.type === 'coupon'
    ? `Quien escriba <b>${esc(f.code || 'EL CÓDIGO')}</b> en el carrito tiene ${what} ${scope}${f.minSubtotal ? `, comprando desde ${money(f.minSubtotal)}` : ''}, ${dates}${f.maxUses ? `, hasta ${plural(Number(f.maxUses), 'uso', 'usos')}` : ''}.`
    : `Los clientes ven ${what} ${scope}, ${dates}, con el precio normal tachado.`;
  const ex = data.products.find((p) => C.offerApplies({ ...f, active: true, from: '', to: '' }, p, C.todayCL()));
  if (ex && f.type === 'offer') text += `<span class="ex">Ejemplo: ${esc(ex.name)} <s>${money(ex.listPrice)}</s> → <b>${money(C.offerPrice(f, ex.listPrice))}</b></span>`;
  if (ex && f.type === 'coupon') {
    const off = f.kind === 'amount' ? Math.min(v, ex.price) : Math.round((ex.price * v) / 100);
    text += `<span class="ex">Ejemplo: una ${esc(ex.name)} a ${money(ex.price)} queda en <b>${money(ex.price - off)}</b></span>`;
  }
  return text;
}

function renderForm() {
  const f = form;
  const isC = f.type === 'coupon';
  const cats = CFG.categories;
  const seg = (name, opts, cur) => `<div class="seg" data-seg="${name}">${Object.keys(opts).map((k) => `<button type="button" data-v="${k}" aria-pressed="${k === cur}">${opts[k]}</button>`).join('')}</div>`;
  const quick = f.kind === 'amount' ? [2000, 3000, 5000, 10000] : [10, 15, 20, 30, 50];
  $('disc-form').innerHTML = `
    <h2>${f.key ? 'Editar' : 'Nuevo'} ${isC ? 'código de descuento' : 'oferta'}</h2>
    <div class="step"><b>1. ${isC ? 'El código que escribirá el cliente' : 'Nombre de la oferta (lo ve el cliente en la ficha)'}</b>
      ${isC ? `<input id="f-code" class="sku-input" value="${esc(f.code)}" placeholder="Ej: TWH10, VERANO, SORTEO" maxlength="20" ${f.key ? 'disabled' : ''} style="max-width:280px">
        <input id="f-name" value="${esc(f.name)}" placeholder="Nota para ti (opcional): ej. sorteo Instagram noviembre" maxlength="80">`
      : `<input id="f-name" value="${esc(f.name)}" placeholder="Ej: Black Friday, Liquidación de invierno" maxlength="60">`}
    </div>
    <div class="step"><b>2. ¿Cuánto descuento?</b>
      ${seg('kind', { percent: '% Porcentaje', amount: '$ Monto fijo' }, f.kind)}
      <div class="inline">
        <input id="f-value" type="number" min="1" ${f.kind === 'percent' ? 'max="90"' : 'step="500"'} value="${esc(f.value)}" aria-label="Valor del descuento"> ${f.kind === 'percent' ? '%' : 'pesos'}
        ${quick.map((q) => `<button type="button" class="chip" data-quick="${q}">${f.kind === 'percent' ? q + '%' : money(q)}</button>`).join('')}
      </div>
    </div>
    <div class="step"><b>3. ¿En qué productos?</b>
      ${seg('scope', { all: 'Toda la tienda', category: 'Una o más categorías', products: 'Productos específicos' }, f.scope)}
      ${f.scope === 'category' ? `<div class="picks">${Object.keys(cats).map((k) => `<label class="pick"><input type="checkbox" data-target="${k}" ${f.targets.includes(k) ? 'checked' : ''}> ${esc(cats[k])}</label>`).join('')}</div>` : ''}
      ${f.scope === 'products' ? `<div class="picks">${data.products.filter((p) => p.status !== 'oculto').map((p) => `<label class="pick"><input type="checkbox" data-target="${esc(p.id)}" ${f.targets.includes(p.id) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('')}</div>` : ''}
    </div>
    <div class="step"><b>4. ¿Cuándo? <span class="hint">(déjalo vacío para que empiece ya y no termine)</span></b>
      <div class="inline"><label>Desde <input type="date" id="f-from" value="${esc(f.from)}"></label><label>Hasta <input type="date" id="f-to" value="${esc(f.to)}"></label></div>
    </div>
    ${isC ? `<div class="step"><b>5. Condiciones <span class="hint">(opcionales)</span></b>
      <div class="inline"><label>Compra mínima $ <input type="number" id="f-min" min="0" step="1000" value="${esc(f.minSubtotal)}" placeholder="0"></label>
      <label>Máximo de usos <input type="number" id="f-max" min="0" step="1" value="${esc(f.maxUses)}" placeholder="sin límite"></label></div>
    </div>` : ''}
    <div class="preview" id="f-preview">${formPreview()}</div>
    <div class="actions"><button type="submit" class="btn primary">${f.key ? 'Guardar cambios' : isC ? 'Crear código' : 'Crear oferta'}</button><button type="button" class="btn ghost" data-act="cancel">Cancelar</button></div>`;
}

function readForm() {
  const f = form;
  const val = (id) => ($(id) ? $(id).value : '');
  if (f.type === 'coupon' && !f.key) f.code = val('f-code').toUpperCase().replace(/[^A-Z0-9]/g, '');
  f.name = val('f-name').trim();
  f.value = val('f-value');
  f.from = val('f-from');
  f.to = val('f-to');
  if (f.type === 'coupon') { f.minSubtotal = val('f-min'); f.maxUses = val('f-max'); }
  f.targets = [...document.querySelectorAll('#disc-form [data-target]:checked')].map((i) => i.dataset.target);
}

$('tab-descuentos').addEventListener('click', (e) => {
  const n = e.target.closest('[data-new]');
  if (n) return openForm(n.dataset.new);
  if (!form || !e.target.closest('#disc-form')) return;
  const segBtn = e.target.closest('[data-seg] button');
  if (segBtn) {
    readForm();
    const name = segBtn.parentElement.dataset.seg;
    form[name] = segBtn.dataset.v;
    if (name === 'scope') form.targets = [];
    if (name === 'kind') form.value = segBtn.dataset.v === 'amount' ? 5000 : 10;
    return renderForm();
  }
  const q = e.target.closest('[data-quick]');
  if (q) { readForm(); form.value = q.dataset.quick; return renderForm(); }
  if (e.target.closest('[data-act="cancel"]')) { form = null; $('disc-form').hidden = true; }
});
$('disc-form').addEventListener('input', () => { readForm(); $('f-preview').innerHTML = formPreview(); });
$('disc-form').addEventListener('change', () => { readForm(); $('f-preview').innerHTML = formPreview(); });

$('disc-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  readForm();
  const f = form;
  const v = Number(f.value);
  if (f.type === 'coupon' && !/^[A-Z0-9]{3,20}$/.test(f.code)) return toast('El código debe tener entre 3 y 20 letras o números (sin espacios)', true);
  if (f.type === 'coupon' && !f.key && coupons.some((c) => c.code === f.code)) return toast('Ese código ya existe', true);
  if (!(v > 0)) return toast('Escribe cuánto descuento quieres dar', true);
  if (f.kind === 'percent' && v > 90) return toast('El máximo es 90%', true);
  if (f.scope !== 'all' && !f.targets.length) return toast('Elige al menos una categoría o producto', true);
  if (f.from && f.to && f.from > f.to) return toast('La fecha "hasta" es antes que "desde"', true);
  const out = {
    name: f.name, kind: f.kind, value: Math.round(v), scope: f.scope, targets: f.scope === 'all' ? [] : f.targets,
    from: f.from || '', to: f.to || '', active: f.active !== false, createdAt: f.createdAt || new Date().toISOString(),
  };
  try {
    if (f.type === 'offer') {
      const key = f.key || 'of' + Date.now().toString(36);
      await updateDoc(CATALOG, new FieldPath('offers', key), out);
    } else {
      out.minSubtotal = Math.max(0, Math.round(Number(f.minSubtotal) || 0));
      out.maxUses = Math.max(0, Math.round(Number(f.maxUses) || 0));
      await setDoc(doc(db, 'cupones', f.code), { ...out, code: f.code }, { merge: true });
    }
    toast(f.key ? 'Cambios guardados ✓' : f.type === 'offer' ? 'Oferta creada ✓' : `Código ${f.code} creado ✓`);
    form = null;
    $('disc-form').hidden = true;
  } catch (err) {
    fail(err);
  }
});

async function discAction(e) {
  const row = e.target.closest('[data-offer], [data-coupon]');
  const act = e.target.closest('[data-act]');
  if (!row || !act) return;
  const isOffer = row.dataset.offer != null;
  const key = isOffer ? row.dataset.offer : row.dataset.coupon;
  const item = isOffer ? ((raw && raw.offers) || {})[key] : coupons.find((c) => c.code === key);
  if (!item) return;
  try {
    switch (act.dataset.act) {
      case 'toggle':
        if (e.type !== 'change') return;
        if (isOffer) await updateDoc(CATALOG, new FieldPath('offers', key, 'active'), act.checked);
        else await updateDoc(doc(db, 'cupones', key), { active: act.checked });
        toast(act.checked ? 'Activado ✓' : 'Pausado');
        break;
      case 'edit':
        if (e.type !== 'click') return;
        openForm(isOffer ? 'offer' : 'coupon', item, key);
        break;
      case 'copy':
        if (e.type !== 'click') return;
        await navigator.clipboard.writeText(key);
        toast(`Código ${key} copiado`);
        break;
      case 'del':
        if (e.type !== 'click') return;
        if (!confirm(`¿Eliminar ${isOffer ? 'la oferta "' + (item.name || 'Oferta') + '"' : 'el código ' + key}? No se puede deshacer.`)) return;
        if (isOffer) await updateDoc(CATALOG, new FieldPath('offers', key), deleteField());
        else await deleteDoc(doc(db, 'cupones', key));
        toast('Eliminado');
        break;
    }
  } catch (err) {
    fail(err);
  }
}
['offers-list', 'coupons-list'].forEach((id) => {
  $(id).addEventListener('click', discAction);
  $(id).addEventListener('change', discAction);
});

// ---------- Compras (registro de compras a proveedores, costo unitario por SKU y ETA) ----------
// compras/{id} = { date, supplier, eta, costTotal (IVA incl.), note, status: 'en_camino'|'recibida', receivedDate,
//                  stockAdded, lines: [{ id, name, color, size, qty, sku, unitCost? }] }
let buyEdit = null; // { key, data } compra que se está editando en el formulario

const buyUnits = (b) => (b.lines || []).reduce((s, l) => s + (Number(l.qty) || 0), 0);
// Costo unitario de una línea: el propio, o el total de la compra repartido parejo entre las unidades sin costo propio
function lineCost(b, l) {
  if (Number(l.unitCost) > 0) return Number(l.unitCost);
  const own = (b.lines || []).filter((x) => Number(x.unitCost) > 0);
  const ownTotal = own.reduce((s, x) => s + x.unitCost * x.qty, 0);
  const rest = buyUnits(b) - own.reduce((s, x) => s + x.qty, 0);
  return rest > 0 ? Math.max(0, (Number(b.costTotal) || 0) - ownTotal) / rest : 0;
}
const money1 = (n) => '$' + (Math.round((Number(n) || 0) * 10) / 10).toLocaleString('es-CL', { maximumFractionDigits: 1 });

function buyEta(b) {
  if (b.status === 'recibida') return { cls: 'gray', text: 'Recibida ' + fmtDate(b.receivedDate) };
  if (!b.eta) return { cls: 'amber', text: 'En camino · sin ETA' };
  const d = C.daysUntil(b.eta);
  if (d < 0) return { cls: 'red', text: `Atrasada ${plural(-d, 'día', 'días')} (ETA ${fmtDate(b.eta)})` };
  if (d === 0) return { cls: 'amber', text: 'Llega hoy' };
  return { cls: 'green', text: `Llega en ${plural(d, 'día', 'días')} · ${C.dayName(b.eta)}` };
}

function renderBuys() {
  if (!$('tab-compras')) return;
  const all = compras.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const units = all.reduce((s, b) => s + buyUnits(b), 0);
  const cost = all.reduce((s, b) => s + (Number(b.costTotal) || 0), 0);
  const coming = all.filter((b) => b.status !== 'recibida');
  const nextEta = coming.map((b) => b.eta).filter(Boolean).sort()[0];
  $('buy-kpis').innerHTML = [
    [money(cost), 'Total invertido (IVA incl.)'],
    [units, 'Unidades compradas'],
    [money(units ? cost / units : 0), 'Costo unitario promedio'],
    [coming.reduce((s, b) => s + buyUnits(b), 0), `Unidades en camino${nextEta ? ' · próxima ETA ' + fmtDate(nextEta) : ''}`],
  ].map(([b, s]) => `<div class="stat"><b>${b}</b><span>${s}</span></div>`).join('');

  $('buy-list').innerHTML = all.length ? all.map((b) => {
    const e = buyEta(b);
    const u = buyUnits(b);
    const byColor = {};
    (b.lines || []).forEach((l) => { const k = l.color ? CFG.colors[l.color] || l.color : 'Único'; byColor[k] = (byColor[k] || 0) + l.qty; });
    return `<article class="card buy" data-buy="${esc(b.key)}">
      <div class="buy-head">
        <b>${fmtDate(b.date)}</b>${b.supplier ? ` · ${esc(b.supplier)}` : ''}
        <span class="pill ${e.cls}">${e.text}</span>
        <span class="buy-total">${money(b.costTotal)}</span>
      </div>
      ${b.note ? `<p class="hint">${esc(b.note)}</p>` : ''}
      <p>${plural(u, 'unidad', 'unidades')} (${Object.keys(byColor).map((k) => `${byColor[k]} ${k.toLowerCase()}`).join(' · ')}) · costo unitario promedio <b>${money1(u ? b.costTotal / u : 0)}</b></p>
      <div class="buy-actions">
        ${b.status !== 'recibida'
          ? (b.stockAdded
            ? '<span class="hint">✓ Ya cargada al stock</span><button type="button" class="btn primary small" data-buy-act="receive">Llegó</button>'
            : '<button type="button" class="btn primary small" data-buy-act="receive">Llegó: sumar al stock</button><button type="button" class="btn ghost small" data-buy-act="preload">Cargar al stock antes de que llegue</button>')
          : (b.stockAdded ? '<span class="hint">✓ Sumada al stock</span>' : '')}
        <button type="button" class="btn ghost small" data-buy-act="edit">Ver / editar</button>
        <button type="button" class="btn ghost small" data-buy-act="delete">Eliminar</button>
      </div>
    </article>`;
  }).join('') : '<p class="empty">Todavía no hay compras. Usa "Importar pedido a proveedor" o "+ Nueva compra".</p>';

  // Resumen por SKU y talla (todas las compras)
  const rows = {};
  all.forEach((b) => (b.lines || []).forEach((l) => {
    const p = productById(l.id);
    const sku = p ? C.variantSku(p, l.color, l.size) : l.sku || l.id;
    const r = rows[sku] || (rows[sku] = { sku, name: p ? p.name : l.name, color: l.color, size: l.size, qty: 0, cost: 0, price: p ? p.listPrice : 0 });
    r.qty += l.qty;
    r.cost += lineCost(b, l) * l.qty;
  }));
  const q = ($('buy-search').value || '').trim().toLowerCase();
  const list = Object.values(rows).filter((r) => !q || (r.sku + ' ' + r.name).toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.color || '').localeCompare(b.color || '') || C_SIZE(a.size) - C_SIZE(b.size));
  buyRows = list;
  $('buy-sku').innerHTML = list.length
    ? `<thead><tr><th>SKU</th><th>Producto</th><th>Color</th><th>Talla</th><th class="n">Unidades</th><th class="n">Costo unit.</th><th class="n">Costo total</th><th class="n">Precio venta</th><th class="n">Margen bruto</th></tr></thead><tbody>${list.map((r) => {
      const unit = r.qty ? r.cost / r.qty : 0;
      const mg = r.price ? Math.round(((r.price - unit) / r.price) * 100) : null;
      return `<tr><td><span class="sku">${esc(r.sku)}</span></td><td>${esc(r.name)}</td><td>${r.color ? esc(CFG.colors[r.color] || r.color) : '—'}</td><td>${esc(r.size)}</td><td class="n">${r.qty}</td><td class="n">${money1(unit)}</td><td class="n">${money(r.cost)}</td><td class="n">${r.price ? money(r.price) : '—'}</td><td class="n">${mg == null ? '—' : mg + '%'}</td></tr>`;
    }).join('')}</tbody>`
    : '<tbody><tr><td class="empty">Sin compras registradas.</td></tr></tbody>';
}
let buyRows = [];
const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'Única'];
function C_SIZE(s) { const i = SIZE_ORDER.indexOf(s); return i < 0 ? 99 : i; }

// ----- Formulario -----
function buyLineHtml(l, i) {
  const p = productById(l.id);
  const prodOpts = data.products.filter((x) => x.type !== 'stickers' || x.id === l.id)
    .map((x) => `<option value="${esc(x.id)}"${x.id === l.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
  const colors = p && p.colors.length ? p.colors : [];
  const sizes = p ? p.sizes : [];
  return `<tr data-i="${i}">
    <td><select data-f="id" aria-label="Producto"><option value="">Producto…</option>${prodOpts}${!p && l.id ? `<option value="${esc(l.id)}" selected>${esc(l.name || l.id)} (ya no existe)</option>` : ''}</select></td>
    <td>${colors.length ? `<select data-f="color" aria-label="Color">${colors.map((c) => `<option value="${c}"${c === l.color ? ' selected' : ''}>${esc(CFG.colors[c])}</option>`).join('')}</select>` : '—'}</td>
    <td><select data-f="size" aria-label="Talla">${sizes.map((s) => `<option${s === l.size ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></td>
    <td><input type="number" data-f="qty" min="1" value="${esc(l.qty)}" aria-label="Cantidad" class="qty-in"></td>
    <td><input type="number" data-f="unitCost" min="0" value="${l.unitCost ? esc(l.unitCost) : ''}" placeholder="auto" aria-label="Costo unitario propio" class="qty-in"></td>
    <td><button type="button" class="link" data-f="del" aria-label="Quitar línea">✕</button></td>
  </tr>`;
}
function buyFormSummary() {
  const b = buyEdit.data;
  const u = buyUnits(b);
  $('bf-sum').innerHTML = `${plural(u, 'unidad', 'unidades')} · costo unitario promedio <b>${money1(u ? (Number(b.costTotal) || 0) / u : 0)}</b>`;
}
function openBuyForm(key, d) {
  buyEdit = { key, data: JSON.parse(JSON.stringify(d)) };
  const b = buyEdit.data;
  const f = $('buy-form');
  f.hidden = false;
  f.innerHTML = `<h2>${key ? 'Editar compra' : 'Nueva compra'}</h2>
    <div class="grid3">
      <label>Fecha de compra<input type="date" id="bf-date" value="${esc(b.date || C.todayCL())}" required></label>
      <label>Proveedor<input id="bf-supplier" value="${esc(b.supplier || '')}" maxlength="80" placeholder="Ej: Taller X"></label>
      <label>ETA (cuándo llega)<input type="date" id="bf-eta" value="${esc(b.eta || '')}"></label>
    </div>
    <div class="grid3">
      <label>Costo total (IVA incluido)<input type="number" id="bf-cost" min="0" value="${esc(b.costTotal || '')}" required></label>
      <label style="grid-column:span 2">Nota<input id="bf-note" value="${esc(b.note || '')}" maxlength="200" placeholder="Ej: incluye estampado y etiquetas"></label>
    </div>
    <div class="table-wrap"><table class="data buy-lines"><thead><tr><th>Producto</th><th>Color</th><th>Talla</th><th>Cant.</th><th>Costo unit. propio</th><th></th></tr></thead>
      <tbody id="bf-lines">${(b.lines || []).map(buyLineHtml).join('')}</tbody></table></div>
    <p><button type="button" class="btn ghost small" id="bf-add">+ Agregar línea</button></p>
    <p id="bf-sum"></p>
    <p class="hint">Deja "costo unit. propio" vacío para repartir el costo total parejo entre todas las unidades.</p>
    <div class="actions"><button class="btn primary" type="submit">Guardar compra</button><button type="button" class="btn ghost" id="bf-cancel">Cancelar</button></div>`;
  buyFormSummary();
  f.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function readBuyForm() {
  const b = buyEdit.data;
  b.date = $('bf-date').value || C.todayCL();
  b.supplier = $('bf-supplier').value.trim().slice(0, 80);
  b.eta = $('bf-eta').value || '';
  b.costTotal = Math.max(0, Math.round(Number($('bf-cost').value) || 0));
  b.note = $('bf-note').value.trim().slice(0, 200);
}
$('buy-new').addEventListener('click', () => openBuyForm(null, { status: 'en_camino', lines: [{ id: '', color: '', size: '', qty: 1 }] }));
$('buy-form').addEventListener('input', (e) => {
  if (!buyEdit) return;
  const tr = e.target.closest('tr[data-i]');
  if (tr && (e.target.dataset.f === 'qty' || e.target.dataset.f === 'unitCost')) {
    const l = buyEdit.data.lines[Number(tr.dataset.i)];
    l[e.target.dataset.f] = Math.max(0, Math.round(Number(e.target.value) || 0));
  }
  readBuyForm();
  buyFormSummary();
});
$('buy-form').addEventListener('change', (e) => {
  const tr = e.target.closest('tr[data-i]');
  if (!tr || !buyEdit) return;
  const i = Number(tr.dataset.i);
  const l = buyEdit.data.lines[i];
  const f = e.target.dataset.f;
  if (f === 'id') {
    const p = productById(e.target.value);
    l.id = e.target.value;
    l.name = p ? p.name : '';
    l.color = p && p.colors.length ? p.colors[0] : '';
    l.size = p ? p.sizes[0] : '';
    tr.outerHTML = buyLineHtml(l, i);
  }
  if (f === 'color' || f === 'size') l[f] = e.target.value;
});
$('buy-form').addEventListener('click', (e) => {
  if (!buyEdit) return;
  if (e.target.id === 'bf-add') {
    const last = buyEdit.data.lines[buyEdit.data.lines.length - 1];
    buyEdit.data.lines.push(last ? { ...last, qty: 1, unitCost: 0 } : { id: '', color: '', size: '', qty: 1 });
    $('bf-lines').innerHTML = buyEdit.data.lines.map(buyLineHtml).join('');
    buyFormSummary();
  }
  if (e.target.dataset.f === 'del') {
    buyEdit.data.lines.splice(Number(e.target.closest('tr').dataset.i), 1);
    $('bf-lines').innerHTML = buyEdit.data.lines.map(buyLineHtml).join('');
    buyFormSummary();
  }
  if (e.target.id === 'bf-cancel') { buyEdit = null; $('buy-form').hidden = true; }
});
$('buy-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  readBuyForm();
  const b = buyEdit.data;
  b.lines = (b.lines || []).filter((l) => l.id && l.qty > 0).map((l) => {
    const p = productById(l.id);
    const out = { id: l.id, name: p ? p.name : l.name || l.id, color: l.color || '', size: l.size || 'Única', qty: Math.round(l.qty) };
    out.sku = p ? C.variantSku(p, out.color, out.size) : l.sku || '';
    if (Number(l.unitCost) > 0) out.unitCost = Math.round(l.unitCost);
    return out;
  });
  if (!b.lines.length) return toast('Agrega al menos un producto', true);
  if (!b.costTotal) return toast('Escribe el costo total de la compra', true);
  try {
    const ref = buyEdit.key ? doc(db, 'compras', buyEdit.key) : doc(collection(db, 'compras'));
    const { key, ...clean } = b;
    await setDoc(ref, { ...clean, status: b.status || 'en_camino', updatedAt: serverTimestamp() });
    toast('Compra guardada ✓');
    buyEdit = null;
    $('buy-form').hidden = true;
  } catch (err) {
    fail(err);
  }
});

// Importar compra.json (lo genera node disenos/pedido/generar-pedido.js --costo=...)
$('buy-import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const j = JSON.parse(await file.text());
    if (j.tipo !== 'twh-compra' || !Array.isArray(j.lineas)) throw new Error('Este archivo no es un compra.json del pedido a proveedor');
    const missing = j.lineas.filter((l) => !productById(l.id));
    openBuyForm(null, {
      date: j.fecha || C.todayCL(), supplier: j.proveedor || '', eta: j.eta || '', costTotal: Number(j.costoTotal) || 0, note: j.nota || '', status: 'en_camino',
      lines: j.lineas.map((l) => ({ id: l.id, name: l.nombre, color: l.color || '', size: l.talla, qty: Number(l.cantidad) || 0 })),
    });
    toast(missing.length ? `Revisa: ${missing.length} línea(s) de productos que ya no existen` : 'Pedido cargado: revisa, pon la ETA y guarda', !!missing.length);
  } catch (err) {
    toast('No se pudo leer el archivo: ' + err.message, true);
  }
});

$('buy-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-buy-act]');
  if (!btn) return;
  const key = btn.closest('[data-buy]').dataset.buy;
  const b = compras.find((x) => x.key === key);
  const act = btn.dataset.buyAct;
  if (act === 'edit') return openBuyForm(key, b);
  try {
    if (act === 'delete') {
      if (!confirm('¿Eliminar esta compra del registro? (no cambia el stock)')) return;
      await deleteDoc(doc(db, 'compras', key));
      return toast('Compra eliminada');
    }
    if (act === 'preload') {
      // Para mostrar en la tienda las tallas que vienen (dejando el producto en Próximamente mientras): suma ahora y "Llegó" ya no vuelve a sumar
      if (!confirm(`¿Sumar ya las ${buyUnits(b)} unidades al stock aunque no hayan llegado?

Ojo: si el producto está "Disponible" se podrán comprar al tiro. Déjalo en "Próximamente" hasta que lleguen.`)) return;
      await addBuyToStock(b);
      await updateDoc(doc(db, 'compras', key), { stockAdded: true, stockAddedDate: C.todayCL() });
      return toast('Cargada al stock ✓ (cuando llegue, aprieta "Llegó")');
    }
    if (act === 'receive' && b.stockAdded) {
      await updateDoc(doc(db, 'compras', key), { status: 'recibida', receivedDate: C.todayCL() });
      return toast('Marcada como recibida ✓');
    }
    if (act === 'receive') {
      const add = confirm(`¿Sumar las ${buyUnits(b)} unidades al stock de la tienda?\n\nAceptar = sumar al stock · Cancelar = solo marcarla como recibida`);
      if (add) await addBuyToStock(b);
      await updateDoc(doc(db, 'compras', key), { status: 'recibida', receivedDate: C.todayCL(), stockAdded: add || !!b.stockAdded });
      toast(add ? 'Recibida y sumada al stock ✓' : 'Marcada como recibida');
    }
  } catch (err) {
    fail(err);
  }
});

// Suma las unidades al stock por talla (si el producto no controlaba stock, empieza a controlarlo con lo recibido)
async function addBuyToStock(b) {
  const rawProducts = (raw && raw.products) || {};
  const args = [];
  const fresh = {};
  (b.lines || []).forEach((l) => {
    if (!productById(l.id)) return;
    const key = C.stockKey(l.design || l.color);
    const st = rawProducts[l.id] && rawProducts[l.id].stock;
    if (st && typeof st === 'object') args.push(new FieldPath('products', l.id, 'stock', key, l.size), increment(l.qty));
    else {
      fresh[l.id] = fresh[l.id] || {};
      fresh[l.id][key] = fresh[l.id][key] || {};
      fresh[l.id][key][l.size] = (fresh[l.id][key][l.size] || 0) + l.qty;
    }
  });
  Object.keys(fresh).forEach((id) => args.push(new FieldPath('products', id, 'stock'), fresh[id]));
  if (args.length) await updateDoc(CATALOG, ...args);
}

$('buy-search').addEventListener('input', renderBuys);
$('buy-export').addEventListener('click', () => {
  renderBuys();
  downloadCsv(`costos-por-sku-twh-${C.todayCL()}.csv`,
    ['SKU', 'Producto', 'Color', 'Talla', 'Unidades compradas', 'Costo unitario', 'Costo total', 'Precio venta', 'Margen bruto %'],
    buyRows.map((r) => {
      const unit = r.qty ? r.cost / r.qty : 0;
      return [r.sku, r.name, r.color ? CFG.colors[r.color] || r.color : '', r.size, r.qty, Math.round(unit), Math.round(r.cost), r.price,
        r.price ? Math.round(((r.price - unit) / r.price) * 100) : ''];
    }));
  toast('Costos descargados');
});

// ---------- Utilidades (ventas − costo de lo vendido − envíos − comisión Mercado Pago − empaque − otros gastos) ----------
// Costo de cada unidad vendida = costo promedio ponderado de ese SKU en Compras (o del producto, o el promedio general).
// Supuestos editables en privado/utilidades: { feePct, packCost, otherMonthly }.
const PRIV = doc(db, 'privado', 'utilidades');
let profitCfg = { feePct: 3.81, packCost: 0, otherMonthly: 0 }; // real 2026-11-19: dinero en cuenta MP 3,81% (3,19% + IVA); crédito 2,69% + IVA, débito 2,19% + IVA
let pfPeriod = 'mes';
let pfRows = [];

function costIndex() {
  const bySku = {}, byProd = {}, byType = {};
  compras.forEach((b) => (b.lines || []).forEach((l) => {
    const p = productById(l.id);
    const sku = p ? C.variantSku(p, l.color, l.size) : l.sku || l.id;
    const c = lineCost(b, l) * l.qty;
    (bySku[sku] = bySku[sku] || { q: 0, c: 0 }).q += l.qty; bySku[sku].c += c;
    (byProd[l.id] = byProd[l.id] || { q: 0, c: 0 }).q += l.qty; byProd[l.id].c += c;
    const t = p ? p.type : '';
    (byType[t] = byType[t] || { q: 0, c: 0 }).q += l.qty; byType[t].c += c;
  }));
  return {
    invested: compras.reduce((s, b) => s + (Number(b.costTotal) || 0), 0),
    unit(l) {
      const sku = skuOfLine(l);
      if (bySku[sku] && bySku[sku].q) return { v: bySku[sku].c / bySku[sku].q, src: 'sku' };
      if (byProd[l.id] && byProd[l.id].q) return { v: byProd[l.id].c / byProd[l.id].q, src: 'producto' };
      // sin compras de ese producto: promedio de su categoría (ej. otra polera); si no hay, costo 0 y se avisa
      const p = productById(l.id);
      const t = byType[p ? p.type : ''];
      return t && t.q ? { v: t.c / t.q, src: 'promedio' } : { v: 0, src: 'sin', name: p ? p.name : l.name };
    },
  };
}

// Resultado de un pedido pagado
function orderProfit(o, ci) {
  const ship = o.shipping || {};
  const revenue = orderPaid(o);
  const shipCharged = Number(ship.cost) || 0;
  const products = revenue - shipCharged;
  let cogs = 0, noCost = 0, avgCost = 0;
  const missing = [];
  const lines = (o.lines || []).map((l) => {
    const u = ci.unit(l);
    if (u.src === 'sin') { noCost += l.qty; missing.push(l.name); }
    if (u.src === 'promedio') avgCost += l.qty;
    cogs += u.v * l.qty;
    return { l, unit: u.v };
  });
  const share = o._share != null ? o._share : 1; // pedido recortado por el filtro de producto/categoría
  const shipPaid = ship.method === 'retiro' ? 0 : (o.shipCostReal != null && o.shipCostReal !== '' ? Number(o.shipCostReal) : ((CFG.shipping[ship.zone] || {}).price || 0) * share);
  const fee = o.mpFee != null ? Number(o.mpFee) : revenue * (profitCfg.feePct / 100);
  const pack = (Number(profitCfg.packCost) || 0) * share;
  return { revenue, products, shipCharged, cogs, shipPaid, fee, feeReal: o.mpFee != null, pack, noCost, avgCost, missing, lines,
    profit: revenue - cogs - shipPaid - fee - pack };
}

function renderProfit() {
  if (!$('tab-utilidades')) return;
  const keys = Object.keys(PERIODS).filter((k) => k !== 'rango');
  $('pf-period').innerHTML = keys.map((k) => `<button type="button" class="chip" data-pp="${k}" aria-pressed="${k === pfPeriod}">${PERIODS[k]}</button>`).join('');
  $('pf-df').innerHTML = dfBarHtml();
  const [from, to] = DF.range || periodRange(pfPeriod);
  const list = applyDF(orders.filter((o) => PAID.includes(o.status) && o.paidDate && o.paidDate >= from && o.paidDate <= to));
  const ci = costIndex();
  const R = list.map((o) => ({ o, r: orderProfit(o, ci) }));
  const sum = (f) => R.reduce((s, x) => s + f(x.r), 0);
  const months = new Set();
  for (let d = from; d <= to; d = addDays(d, 1)) months.add(d.slice(0, 7));
  const partial = DF.order || DF.sku || DF.product || DF.category || DF.region; // gastos fijos no se cargan a una parte
  const other = partial || DF.range ? 0 : (Number(profitCfg.otherMonthly) || 0) * (pfPeriod === 'hoy' || pfPeriod === '7d' ? 0 : months.size);
  const T = {
    products: sum((r) => r.products), shipCharged: sum((r) => r.shipCharged), revenue: sum((r) => r.revenue),
    cogs: sum((r) => r.cogs), shipPaid: sum((r) => r.shipPaid), fee: sum((r) => r.fee), pack: sum((r) => r.pack),
    noCost: sum((r) => r.noCost), avgCost: sum((r) => r.avgCost), feeReal: R.filter((x) => x.r.feeReal).length,
  };
  T.gross = T.revenue - T.cogs;
  T.profit = T.revenue - T.cogs - T.shipPaid - T.fee - T.pack - other;
  const pctOf = (a) => (T.revenue ? Math.round((a / T.revenue) * 1000) / 10 + '%' : '—');

  $('pf-kpis').innerHTML = [
    [money(T.revenue), 'Ingresos (total pagado)'],
    [money(T.profit), 'Utilidad'],
    [pctOf(T.profit), 'Margen neto'],
    [money(list.length ? T.profit / list.length : 0), 'Utilidad por pedido'],
  ].map(([b, s]) => `<div class="stat"><b>${b}</b><span>${s}</span></div>`).join('');

  const row = (label, v, cls) => `<tr class="${cls || ''}"><td>${label}</td><td class="n">${v < 0 ? '−' + money(-v) : money(v)}</td><td class="n">${pctOf(Math.abs(v))}</td></tr>`;
  $('pf-pnl').innerHTML = `<thead><tr><th></th><th class="n">Monto</th><th class="n">% ingresos</th></tr></thead><tbody>
    ${row('Ventas de productos (con descuentos)', T.products)}
    ${row('Envíos cobrados', T.shipCharged)}
    ${row('<b>Ingresos</b>', T.revenue, 'sub')}
    ${row('− Costo de lo vendido', -T.cogs)}
    ${row('<b>Utilidad bruta</b>', T.gross, 'sub')}
    ${row('− Envíos pagados al courier', -T.shipPaid)}
    ${row(`− Comisión Mercado Pago${T.feeReal ? ` (${T.feeReal} de ${R.length} reales)` : ' (estimada)'}`, -T.fee)}
    ${row('− Empaque', -T.pack)}
    ${other ? row('− Otros gastos', -other) : ''}
    ${row('<b>Utilidad</b>', T.profit, 'total')}
    ${row('Utilidad sin IVA (÷ 1,19)', T.profit / 1.19, 'muted')}
  </tbody>`;
  $('pf-notes').innerHTML = [
    `${plural(list.length, 'pedido pagado', 'pedidos pagados')} entre ${fmtDate(from)} y ${fmtDate(to)}. Montos con IVA incluido.`,
    T.noCost ? `⚠ Sin costo registrado (se contó como $0): ${esc([...new Set(R.flatMap((x) => x.r.missing))].join(', '))}. Regístralos en Compras para que la utilidad sea real.` : '',
    T.avgCost ? `${plural(T.avgCost, 'unidad usó', 'unidades usaron')} el costo promedio de su categoría (ese modelo no está en Compras).` : '',
  ].filter(Boolean).join(' ');

  // Recuperación de la inversión (todo el historial) y valor del inventario a costo
  const allPaid = orders.filter((o) => PAID.includes(o.status));
  const allProfit = allPaid.reduce((s, o) => s + orderProfit(o, ci).profit, 0);
  const allCogs = allPaid.reduce((s, o) => s + orderProfit(o, ci).cogs, 0);
  const inv = invSummary(ci), invUnits = inv.units, invValue = inv.cost;
  const recovered = ci.invested ? Math.min(100, Math.round(((allCogs + Math.max(0, allProfit)) / ci.invested) * 100)) : 0;
  $('pf-roi').innerHTML = ci.invested
    ? `<div class="roi-bar"><span style="width:${recovered}%"></span></div>
       <p><b>${recovered}%</b> de lo invertido en mercadería ya volvió en ventas (costo recuperado + utilidad).</p>
       <table class="data"><tbody>
         <tr><td>Invertido en compras</td><td class="n">${money(ci.invested)}</td></tr>
         <tr><td>Costo de lo ya vendido</td><td class="n">${money(allCogs)}</td></tr>
         <tr><td>Utilidad acumulada</td><td class="n">${money(allProfit)}</td></tr>
         <tr><td>Inventario en bodega a costo (${invUnits} u.)</td><td class="n">${money(invValue)}</td></tr>
       </tbody></table>
       <p class="hint" style="margin-top:6px">El inventario solo cuenta productos con stock cargado en el panel.</p>`
    : '<p class="empty">Registra tus compras en la pestaña Compras para ver cuánto has recuperado.</p>';

  // Por mes (todo el historial, con el filtro de producto/región/pedido si hay)
  const byMonth = {};
  applyDF(allPaid).forEach((o) => {
    const m = (o.paidDate || '').slice(0, 7);
    const r = orderProfit(o, ci);
    const x = byMonth[m] || (byMonth[m] = { n: 0, rev: 0, cogs: 0, other: 0, profit: 0 });
    x.n++; x.rev += r.revenue; x.cogs += r.cogs; x.other += r.shipPaid + r.fee + r.pack; x.profit += r.profit;
  });
  const mk = Object.keys(byMonth).sort().reverse();
  $('pf-month').innerHTML = mk.length
    ? `<thead><tr><th>Mes</th><th class="n">Pedidos</th><th class="n">Ingresos</th><th class="n">Costo productos</th><th class="n">Envíos, comisión y empaque</th><th class="n">Utilidad</th><th class="n">Margen</th></tr></thead><tbody>${mk.map((m) => {
      const x = byMonth[m];
      const pr = x.profit - (partial ? 0 : Number(profitCfg.otherMonthly) || 0);
      const lbl = 'Mes ' + m.split('-').reverse().join('-');
      return `<tr ${dfAttr('range', m + '-01|' + m + '-31', lbl)}><td>${m.split('-').reverse().join('-')}</td><td class="n">${x.n}</td><td class="n">${money(x.rev)}</td><td class="n">${money(x.cogs)}</td><td class="n">${money(x.other)}</td><td class="n"><b>${money(pr)}</b></td><td class="n">${x.rev ? Math.round((pr / x.rev) * 100) + '%' : '—'}</td></tr>`;
    }).join('')}</tbody>`
    : '<tbody><tr><td class="empty">Todavía no hay ventas pagadas.</td></tr></tbody>';

  // Por producto (período elegido): el envío, la comisión y el empaque se reparten según lo que aporta cada línea
  const byProd = {};
  R.forEach(({ r }) => {
    const extra = r.shipPaid + r.fee + r.pack - r.shipCharged; // costo variable neto del pedido
    r.lines.forEach(({ l, unit }) => {
      const share = r.products ? lineNet(l) / r.products : 0;
      const x = byProd[l.id] || (byProd[l.id] = { id: l.id, name: l.name, q: 0, sales: 0, cogs: 0, extra: 0 });
      x.q += l.qty; x.sales += lineNet(l); x.cogs += unit * l.qty; x.extra += extra * share;
    });
  });
  pfRows = Object.values(byProd).map((x) => ({ ...x, profit: x.sales - x.cogs - x.extra })).sort((a, b) => b.profit - a.profit);
  $('pf-prod').innerHTML = pfRows.length
    ? `<thead><tr><th>Producto</th><th class="n">Unidades</th><th class="n">Ventas</th><th class="n">Costo</th><th class="n">Envío/comisión</th><th class="n">Utilidad</th><th class="n">Margen</th><th class="n">Utilidad por unidad</th></tr></thead><tbody>${pfRows.map((x) =>
      `<tr ${dfAttr('product', x.id, x.name)}><td>${esc(x.name)}</td><td class="n">${x.q}</td><td class="n">${money(x.sales)}</td><td class="n">${money(x.cogs)}</td><td class="n">${money(x.extra)}</td><td class="n"><b>${money(x.profit)}</b></td><td class="n">${x.sales ? Math.round((x.profit / x.sales) * 100) + '%' : '—'}</td><td class="n">${money(x.q ? x.profit / x.q : 0)}</td></tr>`).join('')}</tbody>`
    : '<tbody><tr><td class="empty">No hay ventas en este período.</td></tr></tbody>';

  // Pedidos (tocar uno = ver solo su utilidad)
  const ordRows = R.slice().sort((a, b) => (b.o.paidDate || '').localeCompare(a.o.paidDate || '') || String(b.o.id).localeCompare(String(a.o.id)));
  $('pf-orders').innerHTML = ordRows.length
    ? `<thead><tr><th>Pedido</th><th>Pagado</th><th>Cliente</th><th>Productos</th><th class="n">Ingreso</th><th class="n">Costo</th><th class="n">Envío/comisión/empaque</th><th class="n">Utilidad</th><th class="n">Margen</th></tr></thead><tbody>${ordRows.map(({ o, r }) => {
      const extra = r.shipPaid + r.fee + r.pack;
      return `<tr ${dfAttr('order', o.id, 'Pedido ' + o.id)}${DF.order === o.id ? ' class="sel"' : ''}><td><span class="sku">${esc(o.id)}</span></td><td>${fmtDate(o.paidDate)}</td><td>${esc((o.customer || {}).name || '')}</td>
        <td>${(o.lines || []).map((l) => `${l.qty}× ${esc(l.name)}`).join(', ')}</td><td class="n">${money(r.revenue)}</td><td class="n">${money(r.cogs)}</td>
        <td class="n" title="Envío ${money(r.shipPaid)} · comisión ${money(r.fee)}${r.feeReal ? ' (real)' : ' (estimada)'} · empaque ${money(r.pack)}">${money(extra)}${r.feeReal ? '' : ' <small class="hint">*</small>'}</td>
        <td class="n"><b>${money(r.profit)}</b></td><td class="n">${r.revenue ? Math.round((r.profit / r.revenue) * 100) + '%' : '—'}</td></tr>`;
    }).join('')}</tbody>`
    : '<tbody><tr><td class="empty">No hay pedidos en este período.</td></tr></tbody>';

  if (!$('pf-settings').contains(document.activeElement)) {
    $('pf-fee').value = profitCfg.feePct;
    $('pf-pack').value = profitCfg.packCost;
    $('pf-other').value = profitCfg.otherMonthly;
  }
}

$('pf-period').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pp]');
  if (!b) return;
  pfPeriod = b.dataset.pp;
  delete DF.range; delete DF._range;
  renderSales();
  renderProfit();
});
$('pf-settings').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await setDoc(PRIV, {
      feePct: Math.max(0, Number($('pf-fee').value) || 0),
      packCost: Math.max(0, Math.round(Number($('pf-pack').value) || 0)),
      otherMonthly: Math.max(0, Math.round(Number($('pf-other').value) || 0)),
    }, { merge: true });
    toast('Supuestos guardados ✓');
    document.activeElement.blur();
  } catch (err) {
    fail(err);
  }
});
$('pf-export').addEventListener('click', () => {
  downloadCsv(`utilidades-por-producto-twh-${C.todayCL()}.csv`,
    ['Producto', 'Unidades', 'Ventas', 'Costo productos', 'Envío/comisión/empaque', 'Utilidad', 'Margen %', 'Utilidad por unidad'],
    pfRows.map((x) => [x.name, x.q, Math.round(x.sales), Math.round(x.cogs), Math.round(x.extra), Math.round(x.profit),
      x.sales ? Math.round((x.profit / x.sales) * 100) : '', x.q ? Math.round(x.profit / x.q) : '']));
  toast('Utilidades descargadas');
});

// ---------- Filtro al tocar (compartido por Ventas y Utilidades) ----------
// Tocar una fila o barra filtra todo el tablero: DF = { range:[desde,hasta], order, sku, product, category, region } y
// DF._<clave> = texto que se muestra en la barra de filtros. Con filtro de producto/SKU/categoría, cada pedido se
// "recorta" a esas líneas y su envío, comisión y descuentos se reparten según lo que esas líneas aportan.
let DF = {};
const DF_KEYS = ['range', 'order', 'sku', 'product', 'category', 'region'];
const regionKey = (o) => { const s = o.shipping || {}; return s.method === 'retiro' ? 'Retiro' : s.region || '—'; };

function lineMatch(l) {
  if (DF.sku && skuOfLine(l) !== DF.sku) return false;
  if (DF.product && l.id !== DF.product) return false;
  if (DF.category && ((productById(l.id) || {}).type || l.type) !== DF.category) return false;
  return true;
}
function applyDF(list) {
  const lineF = DF.sku || DF.product || DF.category;
  return list.map((o) => {
    if (DF.order && o.id !== DF.order) return null;
    if (DF.region && regionKey(o) !== DF.region) return null;
    if (!lineF) return o;
    const all = o.lines || [];
    const lines = all.filter(lineMatch);
    if (!lines.length) return null;
    const tot = all.reduce((s, l) => s + lineNet(l), 0);
    const part = lines.reduce((s, l) => s + lineNet(l), 0);
    const share = tot ? part / tot : 0;
    const ship = o.shipping || {};
    const shipCost = (Number(ship.cost) || 0) * share;
    return {
      ...o, lines, _share: share,
      shipping: { ...ship, cost: shipCost },
      paidAmount: part + shipCost,
      discount: o.discount ? { ...o.discount, amount: (Number(o.discount.amount) || 0) * share } : o.discount,
      mpFee: o.mpFee != null ? Number(o.mpFee) * share : o.mpFee,
      shipCostReal: o.shipCostReal != null && o.shipCostReal !== '' ? Number(o.shipCostReal) * share : o.shipCostReal,
    };
  }).filter(Boolean);
}
const dfAttr = (key, v, label) => `data-df="${key}" data-v="${esc(v)}" data-l="${esc(label)}"`;
function dfBarHtml() {
  const on = DF_KEYS.filter((k) => DF[k] != null);
  if (!on.length) return '<p class="hint">💡 Toca una fila, producto o barra del gráfico para filtrar todo el tablero.</p>';
  return `<span class="hint">Filtrado por:</span> ${on.map((k) => `<button type="button" class="chip on" data-dfx="${k}">${esc(DF['_' + k])} ✕</button>`).join('')}
    <button type="button" class="link" data-dfx="all">Quitar filtros</button>`;
}
function setDF(key, value, label) {
  DF = { ...DF };
  if (value == null || (DF[key] != null && String(DF[key]) === String(value))) { delete DF[key]; delete DF['_' + key]; } // tocar de nuevo = quitar
  else { DF[key] = value; DF['_' + key] = label; }
  // producto, SKU y categoría se excluyen entre sí (el último que se toca manda)
  if (value != null && ['sku', 'product', 'category'].includes(key)) ['sku', 'product', 'category'].filter((k) => k !== key).forEach((k) => { delete DF[k]; delete DF['_' + k]; });
  renderSales();
  renderProfit();
}
['tab-ventas', 'tab-utilidades'].forEach((id) => $(id).addEventListener('click', (e) => {
  const x = e.target.closest('[data-dfx]');
  if (x) {
    if (x.dataset.dfx === 'all') { DF = {}; renderSales(); renderProfit(); }
    else setDF(x.dataset.dfx, null);
    return;
  }
  const t = e.target.closest('[data-df]');
  if (!t || e.target.closest('a, input, select')) return;
  const key = t.dataset.df;
  setDF(key, key === 'range' ? t.dataset.v.split('|') : t.dataset.v, t.dataset.l);
}));

// ---------- Venta manual (transferencia, efectivo): sin comisión de Mercado Pago, descuenta stock y cuenta en tableros ----------
// Crea un pedido igual a los de la tienda (pedidos/*) con source: 'manual', paymentMethod y mpFee: 0.
const PAY_METHODS = { transferencia: 'Transferencia', efectivo: 'Efectivo', otro: 'Otro' };
let manual = null; // { lines: [...] }

function newManualId() {
  const r = Array.from(crypto.getRandomValues(new Uint8Array(3))).map((b) => b.toString(36).toUpperCase().padStart(2, '0')).join('').slice(0, 4);
  return 'TWH-' + Date.now().toString(36).toUpperCase() + '-' + r;
}
function mLineHtml(l, i) {
  const p = productById(l.id);
  const prodOpts = data.products.filter((x) => x.status !== 'oculto' || x.id === l.id)
    .map((x) => `<option value="${esc(x.id)}"${x.id === l.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
  const colors = p && p.colors.length ? p.colors : [];
  const designs = p && p.designs ? p.designs : [];
  const st = p && p.stock ? C.stockOf(p, l.design || l.color, l.size) : null;
  return `<tr data-i="${i}">
    <td class="mv-prod" data-l="Producto"><select data-f="id" aria-label="Producto"><option value="">Producto…</option>${prodOpts}</select></td>
    <td data-l="Diseño" class="${designs.length ? '' : 'mv-na'}">${designs.length ? `<select data-f="design" aria-label="Diseño">${designs.map((d) => `<option value="${esc(d.id)}"${d.id === l.design ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select>` : '—'}</td>
    <td data-l="Color" class="${colors.length ? '' : 'mv-na'}">${colors.length ? `<select data-f="color" aria-label="Color">${colors.map((c) => `<option value="${c}"${c === l.color ? ' selected' : ''}>${esc(CFG.colors[c])}</option>`).join('')}</select>` : '—'}</td>
    <td data-l="Talla"><select data-f="size" aria-label="Talla">${(p ? p.sizes : []).map((s) => `<option${s === l.size ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>${st != null ? `<small class="hint"> quedan ${st}</small>` : ''}</td>
    <td data-l="Cantidad"><div class="stepper"><button type="button" data-f="dec" aria-label="Una menos">−</button><input type="number" data-f="qty" min="1" inputmode="numeric" value="${esc(l.qty)}" class="qty-in" aria-label="Cantidad"><button type="button" data-f="inc" aria-label="Una más">+</button></div></td>
    <td data-l="Precio unitario"><input type="number" data-f="price" min="0" inputmode="numeric" value="${esc(l.price)}" class="qty-in" aria-label="Precio unitario"></td>
    <td class="mv-del"><button type="button" class="link" data-f="del" aria-label="Quitar producto">✕</button></td>
  </tr>`;
}
// Costo unitario de una línea (promedio de Compras por SKU → producto → categoría); 0 si no hay compras
function costoLinea(l) {
  const p = productById(l.id);
  if (!p) return { v: 0, src: 'sin' };
  return costIndex().unit({ id: p.id, color: l.color, size: l.size, sku: C.variantSku(p, l.color, l.size) });
}
function mDefaults(l) {
  const p = productById(l.id);
  if (!p) return l;
  l.color = p.colors.length ? (p.colors.includes(l.color) ? l.color : p.colors[0]) : '';
  l.design = p.designs && p.designs.length ? (p.designs.some((d) => d.id === l.design) ? l.design : p.designs[0].id) : '';
  const conStock = p.stock ? p.sizes.filter((z) => C.stockOf(p, l.design || l.color, z) > 0) : p.sizes;
  l.size = p.sizes.includes(l.size) ? l.size : conStock[0] || p.sizes[0];
  l.price = manual && manual.muestra ? Math.round(costoLinea(l).v) : p.price;
  return l;
}
function mTotals() {
  const sub = manual.lines.reduce((s, l) => s + (Number(l.price) || 0) * (Number(l.qty) || 0), 0);
  const ship = $('mv-ship').value === 'despacho' ? Math.max(0, Math.round(Number($('mv-shipcost').value) || 0)) : 0;
  $('mv-total').innerHTML = `Productos ${money(sub)}${ship ? ' + envío ' + money(ship) : ''} = <b>${money(sub + ship)}</b> · sin comisión`;
  return { sub, ship };
}
function openManual() {
  manual = null;
  manual = { lines: [mDefaults({ id: (data.products.find((p) => p.type === 'polera' && p.status !== 'oculto') || data.products[0]).id, qty: 1 })] };
  const f = $('manual-form');
  f.hidden = false;
  const points = CFG.pickupPoints || [];
  f.innerHTML = `<div class="mv-head"><h2>Venta manual <small class="hint">(transferencia o efectivo, sin Mercado Pago)</small></h2><button type="button" class="mv-x" id="mv-x" aria-label="Cerrar">✕</button></div>
    <label class="check muestra-check"><input type="checkbox" id="mv-muestra"> <span><b>Muestra</b>: me la quedo yo, a precio costo <small class="hint">(precio = costo de Compras, entregada y sin correos)</small></span></label>
    <div class="grid3">
      <label>Nombre del cliente<input id="mv-name" maxlength="80" required></label>
      <label>Teléfono (opcional)<input id="mv-phone" maxlength="20" type="tel"></label>
      <label>Correo (opcional)<input id="mv-email" maxlength="120" type="email"></label>
    </div>
    <div class="grid3">
      <label>Medio de pago<select id="mv-pay">${Object.keys(PAY_METHODS).map((k) => `<option value="${k}">${PAY_METHODS[k]}</option>`).join('')}</select></label>
      <label>¿Ya te pagó?<select id="mv-cobro"><option value="si">Sí, ya me pagó</option><option value="no">Todavía no · por cobrar</option></select></label>
      <label>Fecha de pago<input type="date" id="mv-date" value="${C.todayCL()}"></label>
      <label>Entrega<select id="mv-ship">
        <option value="mano">Entrega en mano (acordada)</option>
        ${points.map((pt, i) => `<option value="p${i}">Retiro: ${esc(pt)}</option>`).join('')}
        <option value="despacho">Despacho</option></select></label>
    </div>
    <div class="grid3" id="mv-addr" hidden>
      <label>Región<select id="mv-region">${CFG.regions.map((r) => `<option${r === 'Región Metropolitana' ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select></label>
      <label>Comuna<input id="mv-comuna" maxlength="60"></label>
      <label>Dirección<input id="mv-address" maxlength="160"></label>
      <label>Envío cobrado al cliente ($)<input type="number" id="mv-shipcost" min="0" value="0"></label>
    </div>
    <div class="table-wrap" style="margin-top:12px"><table class="data buy-lines"><thead><tr><th>Producto</th><th>Diseño</th><th>Color</th><th>Talla</th><th>Cant.</th><th>Precio unit.</th><th></th></tr></thead>
      <tbody id="mv-lines">${manual.lines.map(mLineHtml).join('')}</tbody></table></div>
    <p><button type="button" class="btn ghost small" id="mv-add">+ Agregar producto</button></p>
    <div class="grid3">
      <label>Estado<select id="mv-status"><option value="entregado">Entregado (ya lo tiene)</option><option value="preparando">En preparación</option><option value="pagado">Pagado · por preparar</option></select></label>
      <label class="check"><input type="checkbox" id="mv-stock" checked> Descontar del stock</label>
      <label class="check"><input type="checkbox" id="mv-mails"> Mandarle correos de despacho/entrega</label>
    </div>
    <label style="margin-top:10px">Nota interna (opcional)<input id="mv-note" maxlength="300" placeholder="Ej: amigo de la U, pagó al Banco Estado"></label>
    <div class="mv-foot"><p id="mv-total" class="mv-total"></p>
    <div class="actions"><button class="btn primary" type="submit">Guardar venta</button><button type="button" class="btn ghost" id="mv-cancel">Cancelar</button></div></div>`;
  mTotals();
  const movil = window.matchMedia('(max-width: 820px)').matches;
  document.body.classList.toggle('sheet-open', movil); // en el celular el formulario es una hoja a pantalla completa
  if (movil) f.scrollTop = 0;
  else { f.scrollIntoView({ behavior: 'smooth', block: 'start' }); $('mv-name').focus(); }
}
$('manual-new').addEventListener('click', openManual);
$('manual-form').addEventListener('change', (e) => {
  if (!manual) return;
  if (e.target.id === 'mv-muestra') {
    manual.muestra = e.target.checked;
    manual.lines.forEach((l) => {
      const p = productById(l.id);
      if (p) l.price = manual.muestra ? Math.round(costoLinea(l).v) : p.price;
    });
    if (manual.muestra) {
      if (!$('mv-name').value.trim()) $('mv-name').value = DUENO;
      $('mv-ship').value = 'mano';
      $('mv-addr').hidden = true;
      $('mv-status').value = 'entregado';
      $('mv-mails').checked = false;
      $('mv-stock').checked = true;
      const sin = manual.lines.filter((l) => costoLinea(l).src === 'sin');
      if (sin.length) toast('Hay productos sin costo en Compras: quedan a $0, ajusta el precio a mano', true);
    } else if ($('mv-name').value === DUENO) $('mv-name').value = '';
    $('mv-lines').innerHTML = manual.lines.map(mLineHtml).join('');
    mTotals();
    return;
  }
  if (e.target.id === 'mv-ship') {
    $('mv-addr').hidden = e.target.value !== 'despacho';
    $('mv-status').value = e.target.value === 'mano' ? 'entregado' : 'preparando';
  }
  const tr = e.target.closest('tr[data-i]');
  if (tr) {
    const i = Number(tr.dataset.i);
    const l = manual.lines[i];
    const f = e.target.dataset.f;
    if (f === 'id') { l.id = e.target.value; mDefaults(l); }
    if (f === 'color' || f === 'size' || f === 'design') { l[f] = e.target.value; if (manual.muestra) l.price = Math.round(costoLinea(l).v); }
    tr.outerHTML = mLineHtml(l, i);
  }
  mTotals();
});
$('manual-form').addEventListener('input', (e) => {
  if (!manual) return;
  const tr = e.target.closest('tr[data-i]');
  if (tr && (e.target.dataset.f === 'qty' || e.target.dataset.f === 'price')) {
    manual.lines[Number(tr.dataset.i)][e.target.dataset.f === 'qty' ? 'qty' : 'price'] = Math.max(0, Math.round(Number(e.target.value) || 0));
  }
  mTotals();
});
$('manual-form').addEventListener('click', (e) => {
  if (!manual) return;
  if (e.target.id === 'mv-add') {
    const last = manual.lines[manual.lines.length - 1];
    manual.lines.push(last ? { ...last, qty: 1 } : mDefaults({ id: data.products[0].id, qty: 1 }));
    $('mv-lines').innerHTML = manual.lines.map(mLineHtml).join('');
    mTotals();
  }
  if (e.target.dataset.f === 'del') {
    manual.lines.splice(Number(e.target.closest('tr').dataset.i), 1);
    $('mv-lines').innerHTML = manual.lines.map(mLineHtml).join('');
    mTotals();
  }
  const step = e.target.closest('[data-f="inc"], [data-f="dec"]');
  if (step) {
    const tr = step.closest('tr[data-i]');
    const l = manual.lines[Number(tr.dataset.i)];
    l.qty = Math.max(1, Math.min(99, (Number(l.qty) || 1) + (step.dataset.f === 'inc' ? 1 : -1)));
    tr.querySelector('[data-f="qty"]').value = l.qty;
    mTotals();
  }
  if (e.target.id === 'mv-cancel' || e.target.closest('#mv-x')) closeManual();
});
function closeManual() {
  manual = null;
  $('manual-form').hidden = true;
  document.body.classList.remove('sheet-open');
}
let manualSaving = false;
// Las muestras quedan como venta a nombre del dueño y aparecen en Clientes (así ve qué prendas se llevó)
const DUENO = 'Tomás Montes';
// cliente ya guardado con ese nombre (si lo editó en Clientes), para que todas sus muestras caigan en la misma ficha
const clienteIdDe = (name) => Object.keys(clientesDb).find((k) => normName((clientesDb[k] || {}).name) === normName(name)) || '';
$('manual-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (manualSaving || !manual) return; // evita crear la venta dos veces con doble clic
  const name = $('mv-name').value.trim();
  if (name.length < 2) return toast('Escribe el nombre del cliente', true);
  const lines = manual.lines.filter((l) => productById(l.id) && l.qty > 0).map((l) => {
    const p = productById(l.id);
    const d = p.designs ? p.designs.find((x) => x.id === l.design) : null;
    const price = Math.max(0, Math.round(Number(l.price) || 0));
    return {
      id: p.id, sku: C.variantSku(p, l.color, l.size, l.design), name: p.name, type: p.type, size: l.size,
      color: l.color || '', color_name: l.color ? CFG.colors[l.color] || l.color : '', design: l.design || '', design_name: d ? d.name : '',
      qty: l.qty, list_price: p.listPrice || p.price, unit_price: price, offer: price < (p.listPrice || p.price) ? 'Precio manual' : '',
      total: price * l.qty, discount: 0, net: price * l.qty,
    };
  });
  if (!lines.length) return toast('Agrega al menos un producto', true);
  const { sub, ship } = mTotals();
  const shipSel = $('mv-ship').value;
  const points = CFG.pickupPoints || [];
  const paidDate = $('mv-date').value || C.todayCL();
  const status = $('mv-status').value;
  let shipping;
  if (shipSel === 'despacho') {
    const region = $('mv-region').value;
    const zone = region === 'Región Metropolitana' ? 'rm' : 'regiones';
    shipping = { method: 'despacho', zone, zone_label: CFG.shipping[zone].label, cost: ship, free: !ship, region, comuna: $('mv-comuna').value.trim(), address: $('mv-address').value.trim(), notes: '', pickupPoint: '' };
  } else {
    const pt = shipSel === 'mano' ? 'Entrega en mano' : points[Number(shipSel.slice(1))] || '';
    shipping = { method: 'retiro', zone: 'retiro', zone_label: shipSel === 'mano' ? 'Entrega en mano' : 'Retiro gratis' + (pt ? ' en ' + pt : ''), cost: 0, free: true, region: '', comuna: '', address: '', notes: '', pickupPoint: pt };
  }
  const range = C.promiseRange(paidDate, shipping.zone, data.settings, { weekend: C.weekendPickup(CFG, shipping.pickupPoint) });
  const id = newManualId();
  const order = {
    id, source: 'manual', paymentMethod: $('mv-pay').value,
    status, createdAt: serverTimestamp(), createdDate: paidDate,
    customer: { name, email: $('mv-email').value.trim().toLowerCase(), phone: $('mv-phone').value.trim() },
    shipping, lines, subtotal: sub, discount: null, total: sub + ship, paidAmount: sub + ship,
    paidAt: serverTimestamp(), paidDate,
    promisedFrom: shipSel === 'mano' ? paidDate : range.from, promisedDate: shipSel === 'mano' ? paidDate : range.to,
    mpFee: 0, noEmails: !$('mv-mails').checked,
    ...(!manual.muestra && $('mv-cobro').value === 'no' ? { porCobrar: true, porCobrarDesde: C.todayCL() } : { cobradoDate: paidDate }),
    ...(manual.muestra ? { muestra: true } : {}),
    ...(clienteIdDe(name) ? { clienteId: clienteIdDe(name) } : {}),
    adminNote: $('mv-note').value.trim().slice(0, 300),
    notifs: [{ at: new Date().toISOString(), kind: manual.muestra ? 'muestra (a precio costo)' : `venta manual (${PAY_METHODS[$('mv-pay').value]})`, channel: 'panel', to: auth.currentUser.email, ok: true, note: '' }],
  };
  if (status !== 'pagado') order.preparingDate = paidDate;
  if (status === 'entregado') { order.shippedDate = paidDate; order.deliveredDate = paidDate; }
  const moves = $('mv-stock').checked ? stockMoves(lines, -1) : {};
  order.stockOut = $('mv-stock').checked;
  const falta = faltantes(moves);
  if (falta.length && !confirm('No queda stock suficiente:\n' + falta.join('\n') + '\n\n¿Guardar la venta igual? (el stock queda en negativo)')) return;
  const btn = $('manual-form').querySelector('[type="submit"]');
  manualSaving = true;
  if (btn) { btn.disabled = true; btn.textContent = 'Guardando…'; }
  try {
    // pedido y stock se guardan juntos: o se guarda todo o nada
    const batch = writeBatch(db);
    batch.set(doc(db, 'pedidos', id), order);
    batchStock(batch, moves);
    await batch.commit();
    toast(manual.muestra ? `Muestra ${id} guardada ✓ (a costo, descontada del stock)` : `Venta ${id} guardada ✓`);
    manual = null;
    closeManual();
    orderFilter = status === 'entregado' ? 'entregado' : 'abiertos';
    renderOrders();
  } catch (err) {
    fail(err);
    if (btn) { btn.disabled = false; btn.textContent = 'Guardar venta'; }
  } finally {
    manualSaving = false;
  }
});

// ---------- Cliente: visitas de la tienda (anónimas, sumadas por día en estadisticas/<fecha>) ----------
// Las cuenta la tienda (store.js → función "evento"). No incluye las visitas de este navegador (admin).
let visitas = null; // { 'YYYY-MM-DD': { pv, prod, cart, click, filtro, busca, vacia, fuente, disp, embudo } }
let clPeriod = '30d';
const CL_PERIODS = ['hoy', '7d', '30d', 'mes', 'mesant', 'todo'];
const PAGINAS = { inicio: 'Inicio', busqueda: 'Resultados de búsqueda', producto: 'Ficha de producto', carrito: 'Carrito', gracias: 'Gracias por tu compra', 'pago-pendiente': 'Pago pendiente', 'pago-fallido': 'Pago fallido', seguimiento: 'Sigue tu pedido', nosotros: 'Nosotros', lifestyle: 'Lifestyle', terminos: 'Términos', cambios: 'Cambios y devoluciones', privacidad: 'Privacidad', 'estado:proximamente': 'Próximamente' };

// "Me gusta" netos de un producto (todo el historial): like − nolike
function likesOf(id) {
  if (!visitas) return '…';
  let n = 0;
  Object.values(visitas).forEach((v) => { n += Number((v.like || {})[id]) || 0; n -= Number((v.nolike || {})[id]) || 0; });
  return Math.max(0, n);
}
async function loadVisitas() {
  loadVisitas.at = Date.now();
  try {
    const s = await getDocs(collection(db, 'estadisticas'));
    visitas = {};
    s.docs.forEach((d) => (visitas[d.id] = d.data()));
  } catch (err) {
    visitas = {};
    fail(err);
  }
  renderCliente();
  renderProducts();
}
$('cl-refresh').addEventListener('click', () => { $('cl-refresh').disabled = true; loadVisitas().finally(() => ($('cl-refresh').disabled = false)); });
$('cl-self').addEventListener('change', (e) => {
  if (e.target.id !== 'cl-contar') return;
  try {
    if (e.target.checked) { localStorage.setItem('twh-contar', '1'); localStorage.removeItem('twh-admin'); }
    else { localStorage.removeItem('twh-contar'); localStorage.setItem('twh-admin', '1'); }
  } catch (err) { /* sin almacenamiento */ }
  toast(e.target.checked ? 'Este navegador ahora se cuenta: prueba en la tienda y luego aprieta Actualizar' : 'Este navegador ya no se cuenta');
  renderCliente();
});
$('cl-period').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cp]');
  if (!b) return;
  clPeriod = b.dataset.cp;
  renderCliente();
});

function clSum(from, to) {
  const S = {};
  Object.keys(visitas || {}).filter((d) => (!from || d >= from) && (!to || d <= to)).forEach((d) => {
    const v = visitas[d];
    Object.keys(v).forEach((g) => {
      if (!v[g] || typeof v[g] !== 'object' || v[g].toDate) return;
      S[g] = S[g] || {};
      Object.keys(v[g]).forEach((k) => (S[g][k] = (S[g][k] || 0) + (Number(v[g][k]) || 0)));
    });
  });
  return S;
}
const topN = (m, n) => Object.entries(m || {}).sort((a, b) => b[1] - a[1]).slice(0, n || 15);
const sumOf = (m) => Object.values(m || {}).reduce((s, n) => s + n, 0);
function clTable(id, head, rows, empty) {
  $(id).innerHTML = rows.length
    ? `<thead><tr>${head.map((h, i) => `<th${i ? ' class="n"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody>`
    : `<tbody><tr><td class="hint">${empty || 'Todavía sin datos en este período.'}</td></tr></tbody>`;
}
function pageName(k) {
  if (k.startsWith('categoria:')) return 'Categoría ' + ((CFG.categories || {})[k.slice(10)] || k.slice(10));
  return PAGINAS[k] || k;
}

// Gráfico de visitantes por día (mín. 7 días para que se vea la tendencia; más de 120 días → por mes)
function renderClChart(from, to, dias) {
  const el = $('cl-chart');
  if (!el) return;
  const hoy = C.todayCL();
  to = to || hoy;
  from = from || dias[0] || hoy;
  if (addDays(from, 6) > to) from = addDays(to, -6);
  const dayOf = (d) => {
    const E = (visitas[d] || {}).embudo || {};
    return { v: Number(E.visitantes) || 0, s: Number(E.sesiones) || 0, pv: sumOf((visitas[d] || {}).pv), c: Number(E.compra) || 0 };
  };
  const wd = (d) => new Date(d + 'T12:00:00').toLocaleDateString('es-CL', { weekday: 'short' }).replace('.', '');
  let buckets = [];
  let nDays = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) nDays++;
  if (nDays <= 120) {
    for (let d = from; d <= to; d = addDays(d, 1)) buckets.push({ k: d, label: wd(d) + ' ' + d.slice(8) + '-' + d.slice(5, 7), ...dayOf(d) });
  } else {
    const m = {};
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const k = d.slice(0, 7), x = dayOf(d);
      m[k] = m[k] || { k, label: 'Mes ' + k.split('-').reverse().join('-'), v: 0, s: 0, pv: 0, c: 0 };
      ['v', 's', 'pv', 'c'].forEach((f) => (m[k][f] += x[f]));
    }
    buckets = Object.values(m);
  }
  const total = buckets.reduce((t, b) => t + b.v, 0);
  if (!total) { el.innerHTML = '<p class="empty" style="padding:20px 0">Todavía no hay visitantes en este período.</p>'; return; }
  const max = Math.max(1, ...buckets.map((b) => b.v));
  const best = buckets.reduce((a, b) => (b.v > a.v ? b : a));
  const prom = Math.round((total / buckets.length) * 10) / 10;
  const n = (x) => x.toLocaleString('es-CL');
  el.innerHTML = `<div class="bars cl-bars">${buckets.map((b) => `<div class="bar${b.v ? '' : ' zero'}${b.k === hoy ? ' today' : ''}" data-clb="${esc(`${b.label}: ${n(b.v)} visitantes · ${n(b.s)} visitas · ${n(b.pv)} páginas vistas${b.c ? ` · ${n(b.c)} compra${b.c > 1 ? 's' : ''}` : ''}`)}" style="height:${b.v ? Math.max(3, (b.v / max) * 100) : 1}%" title="${b.label}: ${n(b.v)} visitantes"></div>`).join('')}</div>
    <div class="bars-axis"><span>${buckets[0].label}</span><span>Promedio: ${n(prom)} ${nDays > 120 ? 'por mes' : 'por día'} · Mejor: ${best.label} (${n(best.v)})</span><span>${buckets[buckets.length - 1].label}</span></div>`;
}
$('cl-chart').addEventListener('click', (e) => showClBar(e));
$('cl-chart').addEventListener('mouseover', (e) => showClBar(e));
function showClBar(e) {
  const b = e.target.closest('[data-clb]');
  if (!b) return;
  $('cl-chart').querySelectorAll('.bar.sel').forEach((x) => x.classList.remove('sel'));
  b.classList.add('sel');
  $('cl-chart-info').textContent = b.dataset.clb;
}

function renderCliente() {
  try { renderClienteIn(); } catch (err) {
    console.error(err);
    $('cl-kpis').innerHTML = `<div class="card" style="grid-column:1/-1"><b>No se pudo mostrar Cliente.</b><p class="hint">Mándale una captura de esto a quien te ayuda con la tienda: ${esc(err && err.message)}</p></div>`;
  }
}
function renderClienteIn() {
  if (!$('tab-cliente')) return;
  $('cl-period').innerHTML = CL_PERIODS.map((k) => `<button type="button" class="chip" data-cp="${k}" aria-pressed="${k === clPeriod}">${PERIODS[k]}</button>`).join('');
  if (!visitas) { $('cl-kpis').innerHTML = '<p class="hint">Cargando visitas…</p>'; return; }
  const [from, to] = clPeriod === 'todo' ? ['', ''] : periodRange(clPeriod);
  const S = clSum(from, to);
  const E = S.embudo || {};
  const dias = Object.keys(visitas).sort();
  let contar = false;
  try { contar = localStorage.getItem('twh-contar') === '1'; } catch (e) { /* */ }
  $('cl-self').innerHTML = `<label class="check"><input type="checkbox" id="cl-contar"${contar ? ' checked' : ''}> Contar mis visitas y "me gusta" desde este navegador (para probar)</label>
    <span class="hint">${contar ? 'Activado: lo que hagas en la tienda desde aquí sí se cuenta. Desactívalo después de probar.' : 'Desactivado: este navegador no se cuenta (así tus visitas no ensucian los datos).'}</span>`;
  $('cl-note').textContent = dias.length
    ? `Datos desde el ${fmtDate(dias[0])}. No cuenta tus propias visitas (este navegador está marcado como admin) ni robots.`
    : 'Todavía no hay visitas registradas: se empiezan a contar desde que se publicó esta pestaña. No cuenta tus propias visitas.';
  // ventas web reales del período (pedidos pagados, sin ventas manuales), para comparar con las visitas
  const paid = orders.filter((o) => PAID.includes(o.status) && o.paidDate && (!from || o.paidDate >= from) && (!to || o.paidDate <= to) && o.source !== 'manual');
  const conv = E.sesiones ? Math.round((paid.length / E.sesiones) * 1000) / 10 : 0;
  $('cl-kpis').innerHTML = [
    [E.visitantes || 0, 'Visitantes (personas distintas por día)'],
    [E.sesiones || 0, 'Visitas'],
    [sumOf(S.pv), 'Páginas vistas'],
    [sumOf(S.prod), 'Fichas de producto vistas'],
    [sumOf(S.cart), 'Agregados al carro'],
    [paid.length, `Ventas web · conversión ${conv.toLocaleString('es-CL')}%`],
  ].map(([v, l]) => `<div class="stat"><b>${Number(v).toLocaleString('es-CL')}</b><span>${l}</span></div>`).join('');

  renderClChart(from, to, dias);

  // Embudo
  const pasos = [['sesiones', 'Entraron a la tienda'], ['producto', 'Vieron un producto'], ['carrito', 'Agregaron al carro'], ['checkout', 'Fueron a pagar'], ['compra', 'Compraron']];
  const base = E.sesiones || 0;
  $('cl-funnel').innerHTML = pasos.map(([k, l], i) => {
    const n = E[k] || 0;
    const prev = i ? E[pasos[i - 1][0]] || 0 : n;
    return `<div class="fun-row"><span class="fun-l">${l}</span><div class="fun-bar"><span style="width:${base ? Math.max(2, pct(n, base)) : 0}%"></span></div><b>${n.toLocaleString('es-CL')}</b><small>${i ? (prev ? pct(n, prev) + '% del paso anterior' : '—') : '100%'}</small></div>`;
  }).join('');

  // Productos: vistas vs. carro vs. ventas
  const ids = [...new Set([...Object.keys(S.prod || {}), ...Object.keys(S.cart || {})])];
  const sold = {};
  paid.forEach((o) => (o.lines || []).forEach((l) => (sold[l.id] = (sold[l.id] || 0) + (l.qty || 0))));
  const prows = ids.map((id) => ({ id, name: (productById(id) || {}).name || id, v: (S.prod || {})[id] || 0, c: (S.cart || {})[id] || 0, s: sold[id] || 0 }))
    .sort((a, b) => b.v - a.v || b.c - a.c);
  clTable('cl-prod', ['Producto', 'Vistas', 'Al carro', '% al carro', 'Vendidas'],
    prows.map((r) => [esc(r.name), r.v, r.c, r.v ? pct(r.c, r.v) + '%' : '—', r.s]));

  const likeIds = [...new Set([...Object.keys(S.like || {}), ...Object.keys(S.nolike || {})])];
  const lrows = likeIds.map((id) => ({ id, name: (productById(id) || {}).name || id, n: Math.max(0, ((S.like || {})[id] || 0) - ((S.nolike || {})[id] || 0)), v: (S.prod || {})[id] || 0 }))
    .filter((r) => r.n > 0).sort((a, b) => b.n - a.n);
  clTable('cl-likes', ['Producto', 'Me gusta', 'Vistas', '% le gustó'], lrows.map((r) => [esc(r.name), r.n, r.v, r.v ? pct(r.n, r.v) + '%' : '—']), 'Todavía nadie marcó Me gusta en este período.');
  clTable('cl-click', ['Botón o link', 'Toques'], topN(S.click, 20).map(([k, n]) => [esc(k), n]));
  clTable('cl-pages', ['Página', 'Vistas'], topN(S.pv, 15).map(([k, n]) => [esc(pageName(k)), n]));
  clTable('cl-search', ['Filtro o búsqueda', 'Veces'], [...topN(S.filtro, 12).map(([k, n]) => [esc(k), n]), ...topN(S.busca, 12).map(([k, n]) => ['Búsqueda “' + esc(k) + '”', n])].sort((a, b) => b[1] - a[1]));
  clTable('cl-empty', ['Qué', 'Veces'], topN(S.vacia, 15).map(([k, n]) => [esc(k), n]), 'Nada por ahora: todo lo que buscaron lo encontraron.');
  const fTot = sumOf(S.fuente);
  clTable('cl-source', ['Origen', 'Visitas', '%'], topN(S.fuente, 10).map(([k, n]) => [esc(k), n, pct(n, fTot) + '%']));
  const dTot = sumOf(S.disp);
  clTable('cl-device', ['Equipo', 'Visitas', '%'], topN(S.disp, 5).map(([k, n]) => [esc(k), n, pct(n, dTot) + '%']));

  // Recomendaciones automáticas (reglas simples sobre el embudo, productos y búsquedas)
  const tips = [];
  if ((E.sesiones || 0) < 30) tips.push(['info', `Hay pocas visitas en este período (${E.sesiones || 0}). Las recomendaciones se vuelven confiables desde unas 100 visitas.`]);
  const mirados = prows.filter((r) => r.v >= 15);
  const flojo = mirados.filter((r) => pct(r.c, r.v) < 5).sort((a, b) => b.v - a.v)[0];
  if (flojo) tips.push(['mejorar', `<b>${esc(flojo.name)}</b> se mira mucho (${flojo.v} vistas) pero casi nadie lo agrega al carro (${pct(flojo.c, flojo.v)}%). Revisa fotos, precio o si faltan tallas.`]);
  const estrella = mirados.filter((r) => pct(r.c, r.v) >= 15).sort((a, b) => pct(b.c, b.v) - pct(a.c, a.v))[0];
  if (estrella) tips.push(['potenciar', `<b>${esc(estrella.name)}</b> convence: ${pct(estrella.c, estrella.v)}% de quienes lo ven lo agregan al carro. Ponlo primero en Instagram o en la portada.`]);
  const masVisto = prows[0];
  if (masVisto && masVisto.v >= 10 && masVisto !== estrella && masVisto !== flojo) tips.push(['potenciar', `El producto más visto es <b>${esc(masVisto.name)}</b> (${masVisto.v} vistas). Asegúrate de tener stock de sus tallas más vendidas.`]);
  if ((E.sesiones || 0) >= 20 && pct(E.producto || 0, E.sesiones) < 40) tips.push(['mejorar', `Solo ${pct(E.producto || 0, E.sesiones)}% de las visitas abre un producto. Haz la portada más directa: fotos más grandes o un destacado arriba.`]);
  if ((E.carrito || 0) >= 5 && pct(E.checkout || 0, E.carrito) < 40) tips.push(['mejorar', `Solo ${pct(E.checkout || 0, E.carrito)}% de quienes agregan al carro van a pagar. Revisa el costo de envío, que el carrito sea claro, o agrega un incentivo (ej. código de descuento en la primera compra).`]);
  if ((E.checkout || 0) >= 5 && pct(E.compra || 0, E.checkout) < 50) tips.push(['mejorar', `De quienes van a pagar, solo ${pct(E.compra || 0, E.checkout)}% termina la compra. Puede ser algo en Mercado Pago (medios de pago, cuotas): ofrece también transferencia por WhatsApp.`]);
  const tallas = topN(Object.fromEntries(Object.entries(S.vacia || {}).filter(([k]) => /^Talla/.test(k))), 3);
  if (tallas.length && tallas[0][1] >= 3) tips.push(['potenciar', `Buscan tallas que no tienes: ${tallas.map(([k, n]) => `<b>${esc(k)}</b> (${n})`).join(', ')}. Considéralas en la próxima compra.`]);
  const vacias = topN(Object.fromEntries(Object.entries(S.vacia || {}).filter(([k]) => /^Búsqueda/.test(k))), 3);
  if (vacias.length) tips.push(['mejorar', `Búsquedas sin resultado: ${vacias.map(([k, n]) => `<b>${esc(k.replace('Búsqueda: ', ''))}</b> (${n})`).join(', ')}. Puede ser un producto a sumar o una palabra a poner en las descripciones.`]);
  const fuenteTop = topN(S.fuente, 1)[0];
  if (fuenteTop && fTot >= 20) tips.push(['info', `La mayoría llega desde <b>${esc(fuenteTop[0])}</b> (${pct(fuenteTop[1], fTot)}%). Ahí conviene poner el esfuerzo de publicaciones.`]);
  const cel = (S.disp || {}).Celular || 0;
  if (dTot >= 20 && pct(cel, dTot) >= 60) tips.push(['info', `${pct(cel, dTot)}% entra desde el celular: revisa siempre cómo se ve la tienda en el teléfono antes de publicar algo.`]);
  const wa = Object.entries(S.click || {}).filter(([k]) => /WhatsApp/i.test(k)).reduce((s, [, n]) => s + n, 0);
  if (wa >= 5) tips.push(['info', `Tocaron WhatsApp ${wa} veces: hay gente con dudas antes de comprar. Mira qué preguntan y súmalo a las descripciones.`]);
  if (lrows.length && lrows[0].n >= 3) tips.push(['potenciar', `Lo que más esperan de Próximamente: ${lrows.slice(0, 3).map((r) => `<b>${esc(r.name)}</b> (${r.n} ❤)`).join(', ')}. Priorízalos en la próxima compra.`]);
  const ICO = { mejorar: '🔧', potenciar: '🚀', info: 'ℹ️' };
  $('cl-insights').innerHTML = (tips.length ? tips : [['info', 'Todo se ve sano en este período. Mira el embudo semana a semana.']])
    .map(([t, h]) => `<li class="${t}"><span>${ICO[t]}</span><p>${h}</p></li>`).join('');
}
// ---------- Contactos: compradores y carritos abandonados ----------
// carritos/{id} los guarda la función guardarCarrito cuando el cliente escribe su correo en el carrito.
// status: abierto (no fue a pagar) · en_pago (fue a Mercado Pago y no pagó) · comprado. recordatorio/recordatorioOk/recordatorioMs: correo de las 12 h.
const CT_HOURS = 12;
const fmtMs = (ms) => { if (!ms) return '—'; const d = new Date(ms); return d.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }); };
const tsMs = (t) => (t && t.toMillis ? t.toMillis() : t && t.seconds ? t.seconds * 1000 : 0);
const lineVar = (l) => [l.design_name, l.size && fixText(l.size) !== 'Única' ? fixText(l.size) : '', l.color_name].filter(Boolean).join(', ');
const lineTxt = (l) => `${l.qty} × ${l.name}${lineVar(l) ? ' (' + lineVar(l) + ')' : ''}`;
const orderAmount = (o) => Number(o.paidAmount != null ? o.paidAmount : o.total) || 0;
function contactList() {
  const map = new Map();
  const get = (email) => {
    const k = String(email || '').trim().toLowerCase();
    if (!k) return null;
    if (!map.has(k)) map.set(k, { email: k, name: '', phone: '', tx: [], buys: 0, spent: 0, last: 0 });
    return map.get(k);
  };
  orders.filter((o) => PAID.includes(o.status)).forEach((o) => {
    const c = get(o.customer && o.customer.email); if (!c) return;
    const ms = tsMs(o.paidAt) || tsMs(o.createdAt);
    c.tx.push({ kind: 'compra', ms, id: o.id, lines: o.lines || [], total: orderAmount(o), code: o.discount && o.discount.code, manual: o.source === 'manual' });
    c.buys++; c.spent += orderAmount(o);
    if (ms >= c.last) { c.last = ms; c.name = (o.customer && o.customer.name) || c.name; c.phone = (o.customer && o.customer.phone) || c.phone; }
  });
  carts.forEach((k) => {
    const c = get(k.email); if (!c) return;
    if (k.recuperado) c.recuperado = true;
    if (k.recordatorioOk) c.reminded = Math.max(c.reminded || 0, k.recordatorioMs || 0);
    const ms = k.updatedMs || 0;
    if (k.status !== 'comprado') c.tx.push({ kind: 'carrito', ms, cart: k, lines: k.items || [], total: k.total || k.subtotal || 0 });
    if (ms >= c.last || !c.name) { c.name = k.name || c.name; c.phone = k.phone || c.phone; }
    c.last = Math.max(c.last, ms);
  });
  subs.forEach((u) => {
    const c = get(u.email); if (!c) return;
    const ms = u.createdMs || 0;
    c.sub = ms || 1;
    c.usoBienvenida = c.tx.some((t) => t.kind === 'compra' && t.code === 'BIENVENIDA10');
    c.tx.push({ kind: 'sub', ms, sub: u, lines: [], total: 0 });
    c.last = Math.max(c.last, ms);
  });
  return [...map.values()].map((c) => {
    c.tx.sort((a, b) => b.ms - a.ms);
    const lastBuy = c.tx.find((t) => t.kind === 'compra');
    c.open = c.tx.filter((t) => t.kind === 'carrito' && (!lastBuy || t.ms > lastBuy.ms));
    c.state = c.open.length ? 'abandonado' : c.buys ? 'compro' : 'suscrito';
    return c;
  }).sort((a, b) => b.last - a.last);
}
const CT_FILTERS = {
  todos: ['Todos', () => true],
  compro: ['Compraron', (c) => c.buys > 0],
  abandonado: ['Carrito abandonado', (c) => c.state === 'abandonado'],
  recordado: ['Recordatorio enviado', (c) => !!c.reminded],
  recuperado: ['Recuperados', (c) => !!c.recuperado],
  suscrito: ['📧 Suscritos al 10%', (c) => !!c.sub],
};
function reminderTxt(k) {
  if (k.recordatorioOk) return `<span class="pill amber">✉ Recordatorio enviado ${esc(fmtMs(k.recordatorioMs))}</span>`;
  if (k.recordatorio) return `<span class="pill gray">Sin recordatorio${k.recordatorioNota ? ' · ' + esc(k.recordatorioNota) : ''}</span>`;
  const left = Math.max(0, Math.ceil(((k.updatedMs || 0) + CT_HOURS * 3600000 - Date.now()) / 3600000));
  return `<span class="pill gray">Recordatorio ${left ? 'en ~' + left + ' h' : 'en la próxima hora'}</span> <button type="button" class="linkbtn" data-ct-stop="${esc(k.id)}">No enviar</button>`;
}
function txHtml(t) {
  if (t.kind === 'sub') {
    const u = t.sub;
    return `<div class="ct-tx"><div><span class="pill blue">📧 Pidió el 10% de bienvenida</span> · ${esc(fmtMs(t.ms))} · ${u.correoOk ? 'correo con el código enviado' : 'correo no enviado' + (u.correoNota ? ' (' + esc(u.correoNota) + ')' : '')}</div></div>`;
  }
  const skus = t.lines.map((l) => `<div class="ct-line"><code>${esc(skuOfLine(l) || '—')}</code> ${esc(lineTxt(l))}</div>`).join('');
  if (t.kind === 'compra') {
    return `<div class="ct-tx"><div><span class="pill green">✓ Pagado</span> <b>${money(t.total)}</b> · ${esc(fmtMs(t.ms))} · <a href="#pedidos" data-ct-order="${esc(t.id)}">${esc(t.id)}</a>${t.code ? ' · código ' + esc(t.code) : ''}${t.manual ? ' · venta manual' : ''}</div>${skus}</div>`;
  }
  const k = t.cart;
  const why = k.status === 'en_pago' ? 'Pago no realizado · fue a Mercado Pago' : 'Pago no realizado';
  return `<div class="ct-tx"><div><span class="pill red">✕ ${why}</span> <b>${money(t.total)}</b> · ${esc(fmtMs(t.ms))}</div>${skus}<div class="ct-rem">${reminderTxt(k)}</div></div>`;
}
function renderContacts() {
  if (!$('tab-contactos')) return;
  const list = contactList();
  const abiertos = list.filter((c) => c.state === 'abandonado');
  const recIds = new Set(carts.filter((k) => k.recuperado && k.paidOrderId).map((k) => k.paidOrderId));
  const recVentas = orders.filter((o) => PAID.includes(o.status) && recIds.has(o.id));
  $('ct-kpis').innerHTML = [
    [list.length, 'Contactos con correo'],
    [list.filter((c) => c.buys).length, 'Compraron'],
    [abiertos.length, 'Con carrito abandonado'],
    [list.filter((c) => c.reminded).length, 'Recordatorios enviados'],
    [`${list.filter((c) => c.recuperado).length} · ${money(recVentas.reduce((s, o) => s + orderAmount(o), 0))}`, 'Recuperados · vendido tras el recordatorio'],
    [`${list.filter((c) => c.sub).length} · ${list.filter((c) => c.usoBienvenida).length} compraron`, '📧 Suscritos al 10% (popup) · lo usaron'],
  ].map(([b, t]) => `<div class="stat"><b>${b}</b><span>${t}</span></div>`).join('');
  $('ct-filters').innerHTML = Object.keys(CT_FILTERS)
    .map((k) => `<button type="button" class="chip" data-f="${k}" aria-pressed="${k === ctFilter}">${CT_FILTERS[k][0]}<span>${list.filter(CT_FILTERS[k][1]).length}</span></button>`).join('');
  const q = $('ct-search').value.trim().toLowerCase();
  const rows = list.filter(CT_FILTERS[ctFilter][1]).filter((c) => !q || [c.email, c.name, c.phone, ...c.tx.flatMap((t) => t.lines.map((l) => (skuOfLine(l) || '') + ' ' + l.name))].join(' ').toLowerCase().includes(q));
  $('ct-table').innerHTML = `<thead><tr><th>Contacto</th><th>Estado</th><th>Detalle (SKU)</th></tr></thead><tbody>${rows.map((c) => {
    const estado = (c.state === 'abandonado'
      ? `<span class="pill red">Carrito abandonado</span>${c.buys ? `<br><small class="hint">Ya compró ${c.buys} ${c.buys === 1 ? 'vez' : 'veces'}</small>` : ''}`
      : c.state === 'suscrito' ? '<span class="pill blue">📧 Suscrito · aún no compra</span>'
      : `<span class="pill green">Compró${c.buys > 1 ? ' ×' + c.buys : ''}</span>`) + (c.usoBienvenida ? '<br><small class="hint">Usó el 10% de bienvenida</small>' : '');
    const rec = c.recuperado ? '<br><span class="pill amber ct-rec">↺ Recuperado</span>' : '';
    const tx = c.tx.slice(0, 3).map(txHtml).join('') + (c.tx.length > 3 ? `<small class="hint">+ ${c.tx.length - 3} más (en el CSV)</small>` : '');
    const phone = c.phone ? `<br><a href="https://wa.me/${esc(c.phone.replace(/\D/g, ''))}" target="_blank" rel="noopener">${esc(c.phone)}</a>` : '';
    return `<tr><td class="ct-who"><b>${esc(c.name || '—')}</b><br><a href="mailto:${esc(c.email)}">${esc(c.email)}</a>${phone}${c.buys ? `<br><small class="hint">Total comprado ${money(c.spent)}</small>` : ''}</td><td>${estado}${rec}</td><td>${tx}</td></tr>`;
  }).join('') || '<tr><td colspan="3" class="hint" style="padding:16px">Todavía no hay contactos en este filtro.</td></tr>'}</tbody>`;
}
$('ct-filters').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-f]');
  if (b) { ctFilter = b.dataset.f; renderContacts(); }
});
$('ct-search').addEventListener('input', renderContacts);
$('ct-table').addEventListener('click', async (e) => {
  const stop = e.target.closest('[data-ct-stop]');
  if (stop) {
    if (!confirm('¿No enviar el recordatorio a este carrito?')) return;
    await updateDoc(doc(db, 'carritos', stop.dataset.ctStop), { recordatorio: true, recordatorioOk: false, recordatorioNota: 'desactivado en el panel' }).catch(fail);
    return;
  }
  const o = e.target.closest('[data-ct-order]');
  if (o) { e.preventDefault(); showTab('pedidos'); $('order-search').value = o.dataset.ctOrder; orderFilter = 'todos'; renderOrders(); }
});
$('ct-export').addEventListener('click', () => {
  const rows = [];
  contactList().forEach((c) => c.tx.forEach((t) => rows.push([
    c.email, c.name, c.phone, t.kind === 'compra' ? 'Pagado' : t.kind === 'sub' ? 'Suscrito al 10% (popup)' : (t.cart.status === 'en_pago' ? 'Pago no realizado (fue a Mercado Pago)' : 'Pago no realizado'),
    fmtMs(t.ms), t.id || '', t.lines.map((l) => skuOfLine(l)).join(' | '), t.lines.map(lineTxt).join(' | '), Math.round(t.total),
    t.kind === 'carrito' ? (t.cart.recordatorioOk ? 'Enviado ' + fmtMs(t.cart.recordatorioMs) : t.cart.recordatorio ? 'No' : 'Pendiente') : '',
    c.recuperado ? 'Sí' : '',
  ])));
  downloadCsv(`contactos-twh-${C.todayCL()}.csv`, ['Correo', 'Nombre', 'Teléfono', 'Estado', 'Fecha', 'Pedido', 'SKU', 'Productos', 'Monto', 'Recordatorio', 'Recuperado'], rows);
});

// ---------- Clientes: tus clientes reales, con sus datos editables ----------
// Se arman con los pedidos pagados (tienda, ventas manuales y muestras, que van a nombre del dueño). Un pedido pertenece a un cliente por
// o.clienteId (se fija al editar) o, si no tiene, por su nombre (sin tildes ni mayúsculas) o su correo.
// clientes/{id}: { name, phone, email, instagram, comuna, direccion, notas, updatedMs } — al guardar también se
// actualizan nombre, teléfono y correo en sus pedidos (así Pedidos, Contactos y los correos usan lo nuevo).
const CLI_FIELDS = [['name', 'Nombre'], ['phone', 'Teléfono'], ['email', 'Correo'], ['instagram', 'Instagram'], ['comuna', 'Comuna'], ['direccion', 'Dirección'], ['notas', 'Notas']];
let cliEdit = null; // id del cliente que se está editando ('__nuevo' = uno nuevo)
const normName = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function cliKeyOf(o) {
  if (o.clienteId) return o.clienteId;
  const c = o.customer || {};
  const n = normName(c.name);
  if (n) return 'n-' + n;
  const e = String(c.email || '').trim().toLowerCase();
  return e ? 'e-' + normName(e) : '';
}
function clienteList() {
  const map = new Map();
  const get = (k) => { if (!map.has(k)) map.set(k, { id: k, name: '', phone: '', email: '', instagram: '', comuna: '', direccion: '', notas: '', orders: [], spent: 0, debe: 0, last: '' }); return map.get(k); };
  orders.filter((o) => PAID.includes(o.status)).forEach((o) => {
    const k = cliKeyOf(o);
    if (!k) return;
    const c = get(k), cu = o.customer || {}, sh = o.shipping || {};
    c.orders.push(o);
    const amt = Number(o.paidAmount != null ? o.paidAmount : o.total) || 0;
    c.spent += amt;
    if (porCobrar(o)) c.debe += amt;
    const day = o.paidDate || o.createdDate || '';
    // datos del pedido más reciente que los tenga
    if (day >= c.last) {
      c.last = day;
      if (cu.name) c.name = cu.name;
      if (cu.phone) c.phone = cu.phone;
      if (cu.email) c.email = cu.email;
      if (sh.comuna) c.comuna = sh.comuna;
      if (sh.address) c.direccion = sh.address;
    } else {
      ['name', 'phone', 'email'].forEach((f) => { if (!c[f] && cu[f]) c[f] = cu[f]; });
      if (!c.comuna && sh.comuna) c.comuna = sh.comuna;
      if (!c.direccion && sh.address) c.direccion = sh.address;
    }
  });
  // lo editado a mano manda; y aparecen los clientes agregados sin pedidos
  Object.keys(clientesDb).forEach((k) => {
    const c = get(k), d = clientesDb[k] || {};
    CLI_FIELDS.forEach(([f]) => { if (d[f] != null && d[f] !== '') c[f] = d[f]; });
    c.saved = true;
  });
  return [...map.values()].sort((a, b) => (b.last || '').localeCompare(a.last || '') || a.name.localeCompare(b.name));
}
function cliFormHtml(c) {
  return `<form class="cli-form" data-cli-form="${esc(c.id)}">
    <div class="grid3">${CLI_FIELDS.filter(([f]) => f !== 'notas').map(([f, label]) =>
      `<label>${label}<input name="${f}" value="${esc(c[f] || '')}" ${f === 'name' ? 'required ' : ''}maxlength="${f === 'direccion' ? 160 : 80}"${f === 'phone' ? ' type="tel" inputmode="tel" placeholder="+56 9 …"' : f === 'email' ? ' type="email" inputmode="email"' : f === 'instagram' ? ' placeholder="@usuario"' : ''}></label>`).join('')}</div>
    <label>Notas (solo tú las ves)<textarea name="notas" rows="2" maxlength="500" placeholder="Ej: talla XL, amigo de la U, prefiere retiro en Los Trapenses">${esc(c.notas || '')}</textarea></label>
    ${c.orders.length ? `<p class="hint">Al guardar se actualizan nombre, teléfono y correo en ${c.orders.length === 1 ? 'su pedido' : 'sus ' + c.orders.length + ' pedidos'}.</p>` : ''}
    <div class="actions"><button class="btn primary" type="submit">Guardar</button><button type="button" class="btn ghost" data-cli-cancel>Cancelar</button>
    ${c.saved && !c.orders.length ? '<button type="button" class="link danger" data-cli-del>Eliminar cliente</button>' : ''}</div>
  </form>`;
}
function renderClientes() {
  if (!$('cli-list')) return;
  const fe = document.activeElement; // no borrar lo que se está escribiendo (si llega un cambio de Firestore mientras editas)
  if (cliEdit && fe && fe.closest && fe.closest('.cli-form') && /^(INPUT|TEXTAREA)$/.test(fe.tagName) && !renderClientes.force) return;
  const list = clienteList();
  const debe = list.filter((c) => c.debe > 0);
  $('cli-kpis').innerHTML = [
    [list.length, 'Clientes'],
    [list.filter((c) => c.orders.length > 1).length, 'Compraron más de una vez'],
    [list.filter((c) => c.phone).length, 'Con teléfono'],
    ...(debe.length ? [[money(debe.reduce((s, c) => s + c.debe, 0)), `💰 Te deben · ${plural(debe.length, 'cliente', 'clientes')}`]] : []),
  ].map(([b, s]) => `<div class="stat"><b>${b}</b><span>${s}</span></div>`).join('');
  const q = $('cli-search').value.trim().toLowerCase();
  const rows = q ? list.filter((c) => [c.name, c.phone, c.email, c.instagram, c.comuna, c.notas].join(' ').toLowerCase().includes(q)) : list;
  const nuevo = cliEdit === '__nuevo' ? `<article class="card cli-card editing"><h3>Nuevo cliente</h3>${cliFormHtml({ id: '__nuevo', orders: [] })}</article>` : '';
  $('cli-list').innerHTML = nuevo + (rows.length ? rows.map((c) => {
    const wa = waLink(c.phone);
    const ig = c.instagram ? String(c.instagram).replace(/^@/, '') : '';
    if (cliEdit === c.id) return `<article class="card cli-card editing" data-cli="${esc(c.id)}"><h3>${esc(c.name || 'Cliente')}</h3>${cliFormHtml(c)}</article>`;
    return `<article class="card cli-card" data-cli="${esc(c.id)}">
      <div class="cli-head"><h3>${esc(c.name || '(sin nombre)')}</h3>
        ${c.debe ? `<span class="pill red">💰 Te debe ${money(c.debe)}</span>` : ''}
        <button type="button" class="btn ghost small" data-cli-edit>Editar</button></div>
      <div class="cli-data">
        ${c.phone ? `<span>📱 ${wa ? `<a href="${wa}" target="_blank" rel="noopener">${esc(c.phone)} · WhatsApp</a>` : esc(c.phone)}</span>` : '<span class="hint">Sin teléfono</span>'}
        ${c.email ? `<span>✉ <a href="mailto:${esc(c.email)}">${esc(c.email)}</a></span>` : '<span class="hint">Sin correo</span>'}
        ${ig ? `<span>📷 <a href="https://instagram.com/${encodeURIComponent(ig)}" target="_blank" rel="noopener">@${esc(ig)}</a></span>` : ''}
        ${c.comuna || c.direccion ? `<span>📍 ${esc([c.direccion, c.comuna].filter(Boolean).join(', '))}</span>` : ''}
      </div>
      ${c.notas ? `<p class="cli-notas">📝 ${esc(c.notas)}</p>` : ''}
      ${c.orders.length ? `<details class="cli-orders"><summary>${plural(c.orders.length, 'compra', 'compras')} · ${money(c.spent)} · última ${fmtDate(c.last)}</summary><ul>${c.orders.map((o) =>
        `<li><a href="#pedidos" data-cli-order="${esc(o.id)}">${esc(o.id)}</a> · ${fmtDate(o.paidDate || o.createdDate)} · ${money(o.paidAmount != null ? o.paidAmount : o.total)}${porCobrar(o) ? ' <span class="pill red">por cobrar</span>' : ''}${o.muestra ? ' <span class="pill gray">muestra</span>' : ''}<br><small>${(o.lines || []).map((l) => esc(l.qty + ' × ' + l.name + (lineText(l) ? ' (' + lineText(l) + ')' : ''))).join(' · ')}</small></li>`).join('')}</ul></details>` : '<p class="hint">Sin compras todavía.</p>'}
    </article>`;
  }).join('') : '<p class="empty">No hay clientes que coincidan.</p>');
}
function renderClientesNow() { renderClientes.force = true; try { renderClientes(); } finally { renderClientes.force = false; } }
$('cli-search').addEventListener('input', renderClientes);
$('cli-new').addEventListener('click', () => { cliEdit = '__nuevo'; renderClientesNow(); const i = $('cli-list').querySelector('input[name="name"]'); if (i) i.focus(); });
$('cli-list').addEventListener('click', async (e) => {
  const ed = e.target.closest('[data-cli-edit]');
  if (ed) { cliEdit = ed.closest('[data-cli]').dataset.cli; renderClientesNow(); const i = $('cli-list').querySelector('.editing input[name="phone"]'); if (i) i.focus(); return; }
  if (e.target.closest('[data-cli-cancel]')) { cliEdit = null; renderClientesNow(); return; }
  const del = e.target.closest('[data-cli-del]');
  if (del) {
    const id = del.closest('[data-cli-form]').dataset.cliForm;
    if (!confirm('¿Eliminar este cliente?')) return;
    try { await deleteDoc(doc(db, 'clientes', id)); cliEdit = null; toast('Cliente eliminado'); renderClientesNow(); } catch (err) { fail(err); }
    return;
  }
  const o = e.target.closest('[data-cli-order]');
  if (o) { e.preventDefault(); showTab('pedidos'); $('order-search').value = o.dataset.cliOrder; orderFilter = 'todos'; renderOrders(); window.scrollTo({ top: 0 }); }
});
$('cli-list').addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-cli-form]');
  if (!f) return;
  e.preventDefault();
  const val = {};
  CLI_FIELDS.forEach(([k]) => { val[k] = String((f.elements[k] || {}).value || '').trim(); });
  val.email = val.email.toLowerCase();
  if (!val.name) return toast('Falta el nombre');
  let id = f.dataset.cliForm;
  const c = clienteList().find((x) => x.id === id) || { orders: [] };
  if (id === '__nuevo') {
    id = 'c-' + normName(val.name).slice(0, 40) + '-' + Date.now().toString(36);
  }
  try {
    await setDoc(doc(db, 'clientes', id), { ...val, updatedMs: Date.now() }, { merge: true });
    // sus pedidos quedan amarrados a este cliente y con los datos nuevos
    for (const o of c.orders) {
      const cu = o.customer || {};
      const patch = { clienteId: id };
      if (val.name !== (cu.name || '')) patch['customer.name'] = val.name;
      if (val.phone !== (cu.phone || '')) patch['customer.phone'] = val.phone;
      if (val.email !== (cu.email || '')) patch['customer.email'] = val.email;
      await updateDoc(doc(db, 'pedidos', o.id), patch);
    }
    cliEdit = null;
    toast('Cliente guardado ✓');
    renderClientesNow();
  } catch (err) { fail(err); }
});
$('cli-export').addEventListener('click', () => {
  downloadCsv(`clientes-twh-${C.todayCL()}.csv`, ['Nombre', 'Teléfono', 'Correo', 'Instagram', 'Comuna', 'Dirección', 'Notas', 'Compras', 'Total', 'Última compra', 'Te debe'],
    clienteList().map((c) => [c.name, c.phone, c.email, c.instagram, c.comuna, c.direccion, c.notas, c.orders.length, Math.round(c.spent), c.last, Math.round(c.debe)]));
});

