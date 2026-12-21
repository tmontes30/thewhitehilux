// Respaldo privado: sube a GitHub (repo PRIVADO tmontes30/thewhitehilux-privado) todo lo que NO va al repo público:
// fotos originales, pedidos al proveedor, estrategia, datos de la tienda (Firestore), configuración local y la memoria de Claude.
// Usa un git aparte (.git-privado) sobre esta misma carpeta: nunca toca el repo público.
// Nunca sube el .env de la raíz (claves reales: se recuperan desde Firebase, ver PRIVADO.md).
// Uso: node scripts/respaldo-privado.js [--sin-datos]   (o doble clic en RESPALDO-PRIVADO.bat)
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const RAIZ = path.join(__dirname, '..');
const GITDIR = path.join(RAIZ, '.git-privado');
// Lo que se respalda (carpetas o archivos; los que no existan se saltan)
const RUTAS = [
  'ideas', 'Modelos foto', 'fotos-originales', 'Neumaticos', 'editadas',
  'disenos/configurador/bases', 'disenos/neumaticos/todos-neumas.png', 'disenos/neumaticos/todos-neumas.html',
  'pedido-proveedor', 'estrategia', 'respaldos', 'claude-memoria', 'PRIVADO.md',
  'functions/.env', 'functions/.env.local', 'functions/.secret.local', // valores públicos y de prueba del emulador (no son las claves reales)
];
const NUNCA = [':(exclude)estrategia/node_modules', ':(exclude).env', ':(exclude)**/node_modules/**'];
const git = (...a) => execFileSync('git', ['--git-dir=' + GITDIR, '--work-tree=' + RAIZ, ...a], { cwd: RAIZ, stdio: ['ignore', 'pipe', 'inherit'] }).toString();

function copiarMemoria() {
  // memoria de Claude Code de este proyecto (~/.claude/projects/<carpeta>/memory) → claude-memoria/
  const base = path.join(os.homedir(), '.claude', 'projects');
  if (!fs.existsSync(base)) return;
  const dir = fs.readdirSync(base).find((d) => /The-White-Hilux$/i.test(d) && fs.existsSync(path.join(base, d, 'memory')));
  if (!dir) return;
  const src = path.join(base, dir, 'memory'), dst = path.join(RAIZ, 'claude-memoria');
  fs.rmSync(dst, { recursive: true, force: true });
  fs.mkdirSync(dst, { recursive: true });
  fs.readdirSync(src).forEach((f) => fs.copyFileSync(path.join(src, f), path.join(dst, f)));
  console.log('Memoria de Claude copiada (' + fs.readdirSync(dst).length + ' archivos).');
}

if (!fs.existsSync(GITDIR)) {
  console.error('No existe .git-privado. Para conectarlo en un computador nuevo: node scripts/restaurar-privado.js');
  process.exit(1);
}
if (!process.argv.includes('--sin-datos')) {
  console.log('1) Datos de la tienda (Firebase)…');
  execFileSync('node', [path.join(__dirname, 'respaldo-datos.js')], { stdio: 'inherit' });
}
console.log('2) Memoria de Claude…');
copiarMemoria();
console.log('3) Subiendo al repo privado de GitHub…');
// el git privado solo mira lo que se agrega a mano (las RUTAS): el resto de la carpeta es del repo público
fs.mkdirSync(path.join(GITDIR, 'info'), { recursive: true });
fs.writeFileSync(path.join(GITDIR, 'info', 'exclude'), '*\n');
// el repo es privado: usa la sesión de GitHub CLI (gh auth login), no la clave guardada en Windows
execFileSync('git', ['--git-dir=' + GITDIR, 'config', '--replace-all', 'credential.https://github.com.helper', '']);
execFileSync('git', ['--git-dir=' + GITDIR, 'config', '--add', 'credential.https://github.com.helper', '!gh auth git-credential']);
const rutas = RUTAS.filter((r) => fs.existsSync(path.join(RAIZ, r)));
git('add', '-f', '-A', '--', ...rutas, ...NUNCA);
if (git('ls-files', '--', '.env').trim()) throw new Error('el .env quedó agregado: no se sube nada');
const cambios = git('diff', '--cached', '--name-only').trim().split('\n').filter(Boolean);
if (cambios.length) {
  const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' });
  git('-c', 'user.name=tmontes30', '-c', 'user.email=tmontes30@users.noreply.github.com', 'commit', '-q', '-m', 'Respaldo ' + hoy + ' (' + cambios.length + ' archivos)');
}
execFileSync('git', ['--git-dir=' + GITDIR, 'push', '-q', 'origin', 'HEAD:main'], { cwd: RAIZ, stdio: 'inherit' });
console.log(cambios.length ? `Listo: ${cambios.length} archivos nuevos o cambiados subidos al repo privado.` : 'Listo: no había cambios desde el último respaldo.');
