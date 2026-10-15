const fs = require('fs');
const { spawnSync } = require('child_process');
const path = require('path');

const args = process.argv.slice(2);
const command = args[0] || 'dev';

let port = 3000;
try {
  const envPath = path.join(__dirname, '..', '.env');
  if (fs.existsSync(envPath)) {
    const envFile = fs.readFileSync(envPath, 'utf8');
    const match = envFile.match(/^\s*PORT\s*=\s*(\d+)/m);
    if (match) {
      port = match[1];
    }
  }
} catch (e) {
  // Ignore error and fallback to 3000
}

console.log(`Starting Next.js (${command}) on port ${port}...`);

// Match server.bat's IPv4 binding. An implicit IPv6 listener on Windows can
// otherwise coexist with the package on the same port and show a different DB.
const result = spawnSync(process.execPath, [require.resolve('next/dist/bin/next'), command, '-p', port, '-H', '0.0.0.0'], {
  stdio: 'inherit',
  windowsHide: true,
});

if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
