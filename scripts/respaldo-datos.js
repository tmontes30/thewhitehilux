// Respaldo de los datos de la tienda (Firestore): baja todas las colecciones a respaldos/<fecha>/datos.json
// y arma el Excel de pedidos (scripts/respaldo-excel.py). Solo lectura.
// Usa la sesión del CLI de Firebase (firebase login); no imprime ni guarda credenciales.
// Uso: node scripts/respaldo-datos.js
const fs = require('fs'), os = require('os'), path = require('path'), { execSync } = require('child_process');
const RAIZ = path.join(__dirname, '..');
const PROYECTO = 'the-white-hilux';
const NO = ['pushSubs']; // suscripciones del celular al push: no sirven en un respaldo
const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' });
const carpeta = path.join(RAIZ, 'respaldos', hoy);

function val(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(val);
  if ('mapValue' in v) return obj(v.mapValue.fields || {});
  if ('referenceValue' in v) return v.referenceValue;
  if ('geoPointValue' in v) return v.geoPointValue;
  return JSON.stringify(v);
}
function obj(f) { const o = {}; for (const k in f) o[k] = val(f[k]); return o; }

(async () => {
  const global = execSync('npm root -g').toString().trim();
  const auth = require(path.join(global, 'firebase-tools/lib/auth.js'));
  const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.config/configstore/firebase-tools.json'), 'utf8'));
  if (!cfg.tokens || !cfg.tokens.refresh_token) throw new Error('No hay sesión de Firebase: corre "firebase login" primero.');
  const at = (await auth.getAccessToken(cfg.tokens.refresh_token, ['https://www.googleapis.com/auth/cloud-platform'])).access_token;
  const H = { Authorization: 'Bearer ' + at, 'Content-Type': 'application/json' };
  const BASE = `https://firestore.googleapis.com/v1/projects/${PROYECTO}/databases/(default)/documents`;
  const cols = (await (await fetch(BASE + ':listCollectionIds', { method: 'POST', headers: H, body: JSON.stringify({ pageSize: 300 }) })).json()).collectionIds || [];
  const datos = { proyecto: PROYECTO, fecha: new Date().toISOString(), colecciones: {} };
  for (const col of cols.filter((c) => !NO.includes(c)).sort()) {
    const docs = []; let page = '';
    do {
      const r = await fetch(`${BASE}/${col}?pageSize=300${page ? '&pageToken=' + page : ''}`, { headers: H });
      if (!r.ok) throw new Error(col + ': error ' + r.status);
      const j = await r.json();
      (j.documents || []).forEach((d) => docs.push(Object.assign({ _id: d.name.split('/').pop(), _creado: d.createTime, _actualizado: d.updateTime }, obj(d.fields || {}))));
      page = j.nextPageToken;
    } while (page);
    datos.colecciones[col] = docs;
    console.log('  ' + col.padEnd(14) + docs.length);
  }
  fs.mkdirSync(carpeta, { recursive: true });
  const json = path.join(carpeta, 'datos.json');
  fs.writeFileSync(json, JSON.stringify(datos, null, 1));
  const xlsx = path.join(carpeta, `Respaldo pedidos TWH ${hoy}.xlsx`);
  execSync(`python "${path.join(__dirname, 'respaldo-excel.py')}" "${json}" "${xlsx}" ${hoy}`, { stdio: 'inherit', env: Object.assign({}, process.env, { PYTHONUTF8: '1' }) });
  console.log('Respaldo de datos listo: respaldos/' + hoy);
})().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
