const net = require('node:net');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const args = process.argv.slice(2);
const command = args[0] || 'dev';
const production = command === 'start';

const root = path.resolve(__dirname, '..');
process.chdir(root);
if (production) process.env.NODE_ENV = 'production';
require('@next/env').loadEnvConfig(root, !production);
const port = Number(process.env.PORT || (production ? 7788 : 3000));
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('PORT는 1~65535 사이 숫자여야 합니다.'); process.exit(1);
}

if (production && !fs.existsSync(path.join(root, '.next', 'BUILD_ID'))) {
  console.error('운영 빌드가 없습니다. npm run build를 먼저 실행해 주세요.');
  process.exit(1);
}

// JWT 서명 키는 lib/session.ts가 데이터 폴더의 jwt-secret.key에 영구 난수로 만들고 재사용한다 (단일 관리 지점)

const probe = net.createServer(socket => socket.destroy());
probe.on('error', error => {
  if (probeHost === '::' && ['EAFNOSUPPORT', 'EADDRNOTAVAIL'].includes(error.code)) {
    probeHost = '0.0.0.0';
    probe.listen(port, probeHost);
    return;
  }
  console.error(error.code === 'EADDRINUSE'
    ? `포트 ${port}가 사용 중입니다. 기존 서버를 종료한 뒤 다시 실행해 주세요.`
    : error.message);
  process.exit(1);
});
async function start() {
  try {
    await require('./restore-library.cjs').applyPendingRestore();
  } catch (error) {
    console.error('복원 실패: ' + error.message);
    process.exit(1);
  }

  probe.close(() => {
    console.log(`Next.js (${production ? '운영' : '개발'}) · http://localhost:${port}`);
    // Keep fast development builds by default, with an explicit Webpack fallback.
    const bundler = args.includes('--webpack') ? '--webpack' : '--turbopack';
    const result = spawnSync(process.execPath, [require.resolve('next/dist/bin/next'), command, ...(command === 'dev' ? [bundler] : []), '-p', String(port), '-H', '0.0.0.0'], {
      // 파일 읽기·확인은 libuv 작업 칸(기본 4개)을 함께 쓴다. 응답 없는 NAS 확인 하나가 칸 하나를 약 21초 붙잡아,
      // 4개가 겹치면 화면 파일까지 기다려 접속이 끊긴 것처럼 보인다. 칸을 넉넉히 둔다 (값을 직접 정했으면 그대로)
      stdio: 'inherit', windowsHide: true, cwd: root, env: { UV_THREADPOOL_SIZE: '16', ...process.env, PORT: String(port) },
    });
    if (result.error) console.error(result.error.message);
    process.exit(result.status ?? 1);
  });
}

// A dual-stack probe catches old IPv6 listeners as well as IPv4 packages.
let probeHost = '::';
probe.once('listening', start);
probe.listen(port, probeHost);
