const { spawn } = require('node:child_process');
const path = require('node:path');

(async () => {
  require('./build-mouse-hook.cjs');
  const { createServer } = await import('vite');
  const server = await createServer({ server: { host: '127.0.0.1', port: 5173, strictPort: true } });
  await server.listen();
  const child = spawn(require('electron'), [path.join(__dirname, '..')], {
    stdio: 'inherit', env: { ...process.env, QUANWEN_DEV_URL: 'http://127.0.0.1:5173' },
  });
  child.on('exit', async (code) => { await server.close(); process.exit(code || 0); });
  process.on('SIGINT', () => child.kill());
})().catch((error) => { console.error(error); process.exitCode = 1; });
