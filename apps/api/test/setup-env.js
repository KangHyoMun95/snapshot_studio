// Nếu chưa đặt TEST_DATABASE_URL thì suy ra từ .env ở root (sau khi chạy `pnpm db:test:setup`).
const fs = require('node:fs');
const path = require('node:path');

if (!process.env.TEST_DATABASE_URL) {
  const file = path.join(__dirname, '../../../.env');
  if (fs.existsSync(file)) {
    const env = Object.fromEntries(
      fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .filter((l) => l.includes('=') && !l.startsWith('#'))
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    );
    process.env.TEST_DATABASE_URL = `postgres://${env.POSTGRES_USER}:${env.POSTGRES_PASSWORD}@localhost:${env.POSTGRES_PORT}/snapshot_test`;
  }
}
