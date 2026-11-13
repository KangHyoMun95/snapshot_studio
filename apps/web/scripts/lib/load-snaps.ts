import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formDefinitionSchema, type FormDefinition } from '../../src/form-builder/schema';

const here = path.dirname(fileURLToPath(import.meta.url));
export const WEB_ROOT = path.resolve(here, '../..');
export const SNAPS_DIR = path.join(WEB_ROOT, 'snaps');
export const FORMS_DIR = path.join(SNAPS_DIR, 'forms');
export const TEMPLATES_DIR = path.join(SNAPS_DIR, 'templates');
export const REGISTRY_FILE = path.join(WEB_ROOT, 'src/snaps/registry.generated.ts');

export interface LoadedSnap {
  id: string;
  formFile: string;
  htmlFile: string;
  form: FormDefinition;
  html: string;
}

export interface LoadResult {
  snaps: LoadedSnap[];
  /** Lỗi cấu trúc: thiếu cặp, JSON sai, form sai schema, id khác tên file. */
  problems: string[];
}

function list(dir: string, ext: string): string[] {
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith(ext))
        .map((f) => f.slice(0, -ext.length))
        .sort()
    : [];
}

const rel = (p: string) => path.relative(WEB_ROOT, p);

export function loadSnaps(dirs = { forms: FORMS_DIR, templates: TEMPLATES_DIR }): LoadResult {
  const formIds = list(dirs.forms, '.json');
  const htmlIds = list(dirs.templates, '.html');
  const problems: string[] = [];
  const snaps: LoadedSnap[] = [];

  for (const id of formIds) {
    if (!htmlIds.includes(id)) {
      problems.push(`${rel(path.join(dirs.forms, `${id}.json`))}: thiếu template ${id}.html`);
    }
  }
  for (const id of htmlIds) {
    if (!formIds.includes(id)) {
      problems.push(`${rel(path.join(dirs.templates, `${id}.html`))}: thiếu form ${id}.json`);
    }
  }

  for (const id of formIds.filter((i) => htmlIds.includes(i))) {
    const formFile = path.join(dirs.forms, `${id}.json`);
    const htmlFile = path.join(dirs.templates, `${id}.html`);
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
      htmlFile,
      form: parsed.data,
      html: readFileSync(htmlFile, 'utf8'),
    });
  }
  return { snaps, problems };
}
