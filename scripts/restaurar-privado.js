// Computador nuevo: trae el respaldo privado (repo PRIVADO tmontes30/thewhitehilux-privado) a esta carpeta,
// rearma el .env con las claves guardadas en Firebase y deja la memoria de Claude en su lugar.
// Antes: clonar el repo público, "gh auth login" y "firebase login" (ver CLAUDE.md §15).
// Uso (en la carpeta del proyecto): node scripts/restaurar-privado.js
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const RAIZ = path.join(__dirname, '..');
const GITDIR = path.join(RAIZ, '.git-privado');
const REPO = 'https://github.com/tmontes30/thewhitehilux-privado.git';
const SECRETOS = ['MP_ACCESS_TOKEN', 'MP_WEBHOOK_SECRET', 'RESEND_API_KEY', 'VAPID_PRIVATE_KEY'];
const run = (cmd, args, opts) => execFileSync(cmd, args, Object.assign({ cwd: RAIZ, stdio: 'inherit' }, opts || {}));

if (!fs.existsSync(GITDIR)) {
  console.log('1) Bajando el respaldo privado (puede tardar: son las fotos)…');
  // el repo es privado: usa la sesión de GitHub CLI (gh auth login)
  const GH = ['-c', 'credential.https://github.com.helper=', '-c', 'credential.https://github.com.helper=!gh auth git-credential'];
  run('git', [...GH, 'clone', '--bare', REPO, GITDIR]);
  run('git', ['--git-dir=' + GITDIR, 'config', '--replace-all', 'credential.https://github.com.helper', '']);
  run('git', ['--git-dir=' + GITDIR, 'config', '--add', 'credential.https://github.com.helper', '!gh auth git-credential']);
  run('git', ['--git-dir=' + GITDIR, 'config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*']);
  run('git', ['--git-dir=' + GITDIR, 'config', 'core.bare', 'false']);
  run('git', ['--git-dir=' + GITDIR, 'config', 'core.autocrlf', 'false']);
  run('git', ['--git-dir=' + GITDIR, '--work-tree=' + RAIZ, 'checkout', '-f', 'main', '--', '.']);
  run('git', ['--git-dir=' + GITDIR, '--work-tree=' + RAIZ, 'reset', '-q']);
  // el git privado solo mira lo que se agrega a mano (las RUTAS): el resto de la carpeta es del repo público
  fs.mkdirSync(path.join(GITDIR, 'info'), { recursive: true });
  fs.writeFileSync(path.join(GITDIR, 'info', 'exclude'), '*\n');
} else console.log('1) .git-privado ya existe: no se vuelve a bajar.');

if (!fs.existsSync(path.join(RAIZ, '.env'))) {
  console.log('2) Rearmando .env con las claves guardadas en Firebase (no se muestran)…');
  const firebase = process.platform === 'win32' ? 'firebase.cmd' : 'firebase';
  const lineas = SECRETOS.map((k) => k + '=' + execFileSync(firebase, ['functions:secrets:access', k, '--project', 'the-white-hilux'], { cwd: RAIZ, shell: process.platform === 'win32' }).toString().trim());
  fs.writeFileSync(path.join(RAIZ, '.env'), lineas.join('\n') + '\n');
} else console.log('2) .env ya existe: no se toca.');

const mem = path.join(RAIZ, 'claude-memoria');
if (fs.existsSync(mem)) {
  // Claude Code guarda la memoria en ~/.claude/projects/<ruta de la carpeta con guiones>/memory
  const slug = RAIZ.replace(/^([A-Z]):/, (m, d) => d.toLowerCase() + ':').replace(/[^A-Za-z0-9]/g, '-');
  const dst = path.join(os.homedir(), '.claude', 'projects', slug, 'memory');
  fs.mkdirSync(dst, { recursive: true });
  fs.readdirSync(mem).forEach((f) => { if (!fs.existsSync(path.join(dst, f))) fs.copyFileSync(path.join(mem, f), path.join(dst, f)); });
  console.log('3) Memoria de Claude en ' + dst);
}
console.log('Listo. Sigue con "npm install" en web/, functions/ y estrategia/ (CLAUDE.md §15).');
