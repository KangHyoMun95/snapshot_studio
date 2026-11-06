// DEV ONLY: drops the Postgres volume and re-applies all Flyway migrations.
import { spawnSync } from 'node:child_process';

const run = (args) => {
  const r = spawnSync('docker', args, { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

console.warn(
  '\n⚠️  CẢNH BÁO: db:reset sẽ XÓA TOÀN BỘ dữ liệu Postgres (chỉ dùng ở môi trường dev).',
);
console.warn('   Bắt đầu sau 5 giây... nhấn Ctrl+C để hủy.\n');
await new Promise((r) => setTimeout(r, 5000));

run(['compose', 'down', '-v', '--remove-orphans']);
run(['compose', 'up', '-d', '--wait', 'postgres']);
run(['compose', 'run', '--rm', 'flyway', 'migrate']);
