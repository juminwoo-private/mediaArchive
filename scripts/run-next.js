const net = require('node:net');
const { spawnSync } = require('child_process');
const path = require('path');

const args = process.argv.slice(2);
const command = args[0] || 'dev';

const root = path.resolve(__dirname, '..');
require('@next/env').loadEnvConfig(root, command !== 'start');
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('PORT는 1~65535 사이 숫자여야 합니다.'); process.exit(1);
}

const probe = net.createServer();
probe.once('error', error => {
  console.error(error.code === 'EADDRINUSE'
    ? `포트 ${port}에서 서버가 이미 실행 중입니다. http://localhost:${port} 으로 접속하거나 기존 서버를 종료해 주세요.`
    : error.message);
  process.exit(1);
});
function start() { probe.listen(port, '0.0.0.0', () => probe.close(() => {
  console.log(`Starting Next.js (${command}) on port ${port}...`);
  // Keep fast development builds by default, with an explicit Webpack fallback.
  const bundler = args.includes('--webpack') ? '--webpack' : '--turbopack';
  const result = spawnSync(process.execPath, [require.resolve('next/dist/bin/next'), command, ...(command === 'dev' ? [bundler] : []), '-p', String(port), '-H', '0.0.0.0'], {
    stdio: 'inherit', windowsHide: true, cwd: root,
  });
  if (result.error) console.error(result.error.message);
  process.exit(result.status ?? 1);
})); }
require('./restore-library.cjs').applyPendingRestore().then(start).catch(error => {
  console.error('복원 실패: ' + error.message); process.exit(1);
});
