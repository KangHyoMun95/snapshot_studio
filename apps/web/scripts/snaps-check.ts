import path from 'node:path';
import { checkSnap } from './lib/check-snap';
import { loadSnaps, WEB_ROOT } from './lib/load-snaps';

const rel = (p: string) => path.relative(WEB_ROOT, p);
const where = (s: { templateDir: string }, file?: string) =>
  rel(path.join(s.templateDir, file ?? 'index.html'));
const { snaps, problems } = loadSnaps();
let errorCount = problems.length;
let warnCount = 0;

for (const p of problems) console.error(`✖ ${p}`);

for (const s of snaps) {
  const { errors, warnings } = checkSnap(s.form, s.html, { templateDir: s.templateDir });
  errorCount += errors.length;
  warnCount += warnings.length;
  const status = errors.length ? '✖' : warnings.length ? '⚠' : '✔';
  console.log(`${status} ${s.id}`);
  for (const e of errors) {
    console.error(`    ✖ ${where(s, e.file)}${e.line ? `:${e.line}` : ''}  ${e.message}`);
  }
  for (const w of warnings) {
    console.warn(`    ⚠ ${where(s, w.file)}${w.line ? `:${w.line}` : ''}  ${w.message}`);
  }
}

console.log(`\nsnaps:check — ${snaps.length} snap, ${errorCount} lỗi, ${warnCount} cảnh báo`);
process.exit(errorCount > 0 ? 1 : 0);
