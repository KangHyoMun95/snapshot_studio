import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formDefinitionSchema, type FormDefinition } from '../../src/form-builder/schema';

const here = path.dirname(fileURLToPath(import.meta.url));
export const WEB_ROOT = path.resolve(here, '../..');
export const SNAPS_DIR = path.join(WEB_ROOT, 'snaps');
export const FORMS_DIR = path.join(SNAPS_DIR, 'forms');
export const TEMPLATES_DIR = path.join(SNAPS_DIR, 'templates');
export const PUBLIC_SNAPS_DIR = path.join(WEB_ROOT, 'public/snaps');
export const ICONS_FILE = path.join(WEB_ROOT, 'src/snaps/icons.generated.ts');
export const REGISTRY_FILE = path.join(WEB_ROOT, 'src/snaps/registry.generated.ts');

export interface LoadedSnap {
  id: string;
  formFile: string;
  /** Thư mục template: snaps/templates/<id>/ */
  templateDir: string;
  /** snaps/templates/<id>/index.html */
  htmlFile: string;
  form: FormDefinition;
  html: string;
  /** Hash nội dung cả thư mục, dùng làm `?v=` để tránh cache. */
  hash: string;
}

export interface LoadResult {
  snaps: LoadedSnap[];
  /** Lỗi cấu trúc: thiếu cặp, JSON sai, form sai schema, id khác tên file. */
  problems: string[];
}

function listFiles(dir: string, ext: string): string[] {
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith(ext))
        .map((f) => f.slice(0, -ext.length))
        .sort()
    : [];
}

function listDirs(dir: string): string[] {
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => statSync(path.join(dir, f)).isDirectory())
        .sort()
    : [];
}

/** Mọi tệp trong thư mục (đường dẫn tương đối, dùng '/'), đã sắp xếp. */
export function walkFiles(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walkFiles(full, base));
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

export function hashDir(dir: string): string {
  const h = createHash('sha1');
  for (const f of walkFiles(dir)) {
    h.update(f);
    h.update('\0');
    h.update(readFileSync(path.join(dir, f)));
  }
  return h.digest('hex').slice(0, 10);
}

const rel = (p: string) => path.relative(WEB_ROOT, p);

export function loadSnaps(dirs = { forms: FORMS_DIR, templates: TEMPLATES_DIR }): LoadResult {
  const formIds = listFiles(dirs.forms, '.json');
  const htmlIds = listDirs(dirs.templates);
  const problems: string[] = [];
  const snaps: LoadedSnap[] = [];

  for (const id of formIds) {
    if (!htmlIds.includes(id)) {
      problems.push(
        `${rel(path.join(dirs.forms, `${id}.json`))}: thiếu thư mục template templates/${id}/`,
      );
    }
  }
  for (const id of htmlIds) {
    if (!formIds.includes(id)) {
      problems.push(`${rel(path.join(dirs.templates, id))}: thiếu form forms/${id}.json`);
    }
  }

  for (const id of formIds.filter((i) => htmlIds.includes(i))) {
    const formFile = path.join(dirs.forms, `${id}.json`);
    const templateDir = path.join(dirs.templates, id);
    const htmlFile = path.join(templateDir, 'index.html');
    if (!existsSync(htmlFile)) {
      problems.push(`${rel(templateDir)}: thiếu index.html`);
      continue;
    }
    let json: unknown;
    try {
      json = JSON.parse(readFileSync(formFile, 'utf8'));
    } catch (e) {
      problems.push(`${rel(formFile)}: JSON không hợp lệ (${(e as Error).message})`);
      continue;
    }
    const parsed = formDefinitionSchema.safeParse(json);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        problems.push(`${rel(formFile)}: ${issue.path.join('.') || '(gốc)'}: ${issue.message}`);
      }
      continue;
    }
    if (parsed.data.id !== id) {
      problems.push(`${rel(formFile)}: id "${parsed.data.id}" khác tên file "${id}"`);
      continue;
    }
    snaps.push({
      id,
      formFile,
      templateDir,
      htmlFile,
      hash: hashDir(templateDir),
      form: parsed.data,
      html: readFileSync(htmlFile, 'utf8'),
    });
  }
  return { snaps, problems };
}
