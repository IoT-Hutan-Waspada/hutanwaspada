// Jalankan ML (FWI), backend, dan frontend sekaligus di satu terminal: `node start.js`
// Ctrl+C menghentikan semuanya; bila satu layanan mati, yang lain ikut dihentikan.
const { spawn } = require('node:child_process');
const { join } = require('node:path');

const root = __dirname;
const services = [
  ['ML ', join(root, 'ml/.venv/Scripts/python.exe'), ['-m', 'uvicorn', 'fwi_service:app', '--host', '127.0.0.1', '--port', '8001'], 'ml'],
  ['BE ', process.execPath, ['--watch', 'src/server.js'], 'backend'],
  ['FE ', process.execPath, ['node_modules/vite/bin/vite.js', '--host', '0.0.0.0'], 'frontend']
];

const procs = [];
let stopping = false;
const stopAll = (code = 0) => {
  if (stopping) return;
  stopping = true;
  procs.forEach(p => p.exitCode === null && p.kill());
  setTimeout(() => process.exit(code), 500);
};

for (const [name, cmd, args, dir] of services) {
  const p = spawn(cmd, args, { cwd: join(root, dir), env: { ...process.env, FORCE_COLOR: '1' } });
  const out = (stream) => stream.on('data', d => d.toString().split(/\r?\n/).filter(Boolean)
    .forEach(line => process.stdout.write(`[${name}] ${line}\n`)));
  out(p.stdout); out(p.stderr);
  p.on('error', e => { console.error(`[${name}] gagal dijalankan: ${e.message}`); stopAll(1); });
  p.on('exit', code => { if (!stopping) { console.error(`[${name}] berhenti (kode ${code}), menghentikan semua.`); stopAll(code || 1); } });
  procs.push(p);
}

process.on('SIGINT', () => stopAll(0));
