// Tạo database snapshot_test (nếu chưa có) và chạy Flyway migrate lên đó, phục vụ e2e test của api.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync(new URL('../.env', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const run = (args, allowFail = false) => {
  const r = spawnSync('docker', args, { stdio: 'inherit' });
  if (r.status !== 0 && !allowFail) process.exit(r.status ?? 1);
};

run(['compose', 'up', '-d', '--wait', 'postgres']);
// lỗi "already exists" là bình thường khi chạy lại
run(
  ['compose', 'exec', '-T', 'postgres', 'createdb', '-U', env.POSTGRES_USER, 'snapshot_test'],
  true,
);
run([
  'compose',
  'run',
  '--rm',
  '-e',
  'FLYWAY_URL=jdbc:postgresql://postgres:5432/snapshot_test',
  'flyway',
  'migrate',
]);
console.log(
  `\nTEST_DATABASE_URL=postgres://${env.POSTGRES_USER}:${env.POSTGRES_PASSWORD}@localhost:${env.POSTGRES_PORT}/snapshot_test`,
);
