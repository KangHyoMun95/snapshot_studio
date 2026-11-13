import path from 'node:path';
import { checkSnap } from './lib/check-snap';
import { loadSnaps, WEB_ROOT } from './lib/load-snaps';

const rel = (p: string) => path.relative(WEB_ROOT, p);
const { snaps, problems } = loadSnaps();
let errorCount = problems.length;
let warnCount = 0;

for (const p of problems) console.error(`✖ ${p}`);

for (const s of snaps) {
  const { errors, warnings } = checkSnap(s.form, s.html);
  errorCount += errors.length;
  warnCount += warnings.length;
  const status = errors.length ? '✖' : warnings.length ? '⚠' : '✔';
  console.log(`${status} ${s.id}`);
  for (const e of errors) {
    console.error(`    ✖ ${rel(s.htmlFile)}${e.line ? `:${e.line}` : ''}  ${e.message}`);
  }
  for (const w of warnings) {
    console.warn(`    ⚠ ${rel(s.htmlFile)}${w.line ? `:${w.line}` : ''}  ${w.message}`);
  }
}

console.log(`\nsnaps:check — ${snaps.length} snap, ${errorCount} lỗi, ${warnCount} cảnh báo`);
process.exit(errorCount > 0 ? 1 : 0);
