import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { dataFields } from '../../src/form-builder/derive';
import { buildZod, buildDefaults } from '../../src/form-builder/derive';
import type { FormDefinition, LeafField } from '../../src/form-builder/schema';
import { analyzeExpr, ExprError } from '../../src/renderer/expr';
import { isFormatKind } from '../../src/renderer/format';
import { isValidIconName } from './icons';
import { walkFiles } from './load-snaps';

export interface Issue {
  /** Đường dẫn tương đối trong thư mục template; bỏ trống = index.html */
  file?: string;
  line?: number;
  message: string;
}
export interface CheckResult {
  errors: Issue[];
  warnings: Issue[];
}

type Node =
  | { kind: 'leaf'; field: LeafField | null; path: string }
  | { kind: 'object'; children: Map<string, Node>; path: string }
  | { kind: 'table'; cols: Map<string, LeafField>; path: string };

/** Khung của `data-repeat`: cột của table, hoặc phần tử đơn (select nhiều lựa chọn). */
type Frame = { kind: 'table'; table: string; cols: Map<string, LeafField> } | { kind: 'scalar' };

const PLACEHOLDER = /\{([^{}]+)\}/g;
const SINGLE = /^\s*\{([^{}]+)\}\s*$/;

function buildTree(form: FormDefinition): Map<string, Node> {
  const make = (fields: FormDefinition['fields'], prefix: string): Map<string, Node> => {
    const m = new Map<string, Node>();
    for (const f of dataFields(fields)) {
      const p = prefix ? `${prefix}.${f.name}` : f.name;
      if (f.type === 'object')
        m.set(f.name, { kind: 'object', children: make(f.fields, p), path: p });
      else if (f.type === 'table') {
        m.set(f.name, { kind: 'table', cols: new Map(f.columns.map((c) => [c.name, c])), path: p });
      } else m.set(f.name, { kind: 'leaf', field: f, path: p });
    }
    return m;
  };
  const tree = make(form.fields, '');
  for (const c of form.computed ?? []) {
    tree.set(c.name, { kind: 'leaf', field: null, path: c.name });
  }
  return tree;
}

function lookup(tree: Map<string, Node>, segs: string[]): Node | undefined {
  let cur: Node | undefined;
  let map: Map<string, Node> | undefined = tree;
  for (const seg of segs) {
    cur = map?.get(seg);
    if (!cur) return undefined;
    map = cur.kind === 'object' ? cur.children : undefined;
  }
  return cur;
}

export interface CheckOptions {
  /** Thư mục template; có thì kiểm tra tài nguyên tham chiếu tồn tại và quét CSS/JS. */
  templateDir?: string;
}

const EXT_URL = /^\s*(https?:)?\/\//i;
const DATA_OR_FRAGMENT = /^\s*(data:|#|about:|blob:)/i;

/** Lấy mọi `url(...)` và `@import` trong CSS cùng dòng (1-based) của chúng. */
function cssRefs(css: string): { ref: string; line: number }[] {
  const out: { ref: string; line: number }[] = [];
  const re =
    /url\(\s*(?:'([^']*)'|"([^"]*)"|([^'")\s][^)]*?))\s*\)|@import\s+(?:'([^']*)'|"([^"]*)")/gi;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    const ref = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5];
    if (ref) out.push({ ref: ref.trim(), line: css.slice(0, m.index).split('\n').length });
  }
  return out;
}

export function checkSnap(
  form: FormDefinition,
  html: string,
  options: CheckOptions = {},
): CheckResult {
  const { templateDir } = options;
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const dom = new JSDOM(html, { includeNodeLocations: true });
  const doc = dom.window.document;
  const lineOf = (n: globalThis.Node | null): number | undefined =>
    n ? dom.nodeLocation(n)?.startLine : undefined;

  const tree = buildTree(form);
  const used = new Set<string>();

  /* ---------------------------- tài nguyên ngoài ---------------------------- */
  doc
    .querySelectorAll('script')
    .forEach((s) => errors.push({ line: lineOf(s), message: 'Template không được chứa <script>' }));
  /** Kiểm tra một tham chiếu tài nguyên; `fromDir` là thư mục (tương đối template) chứa tệp tham chiếu. */
  const checkRef = (
    ref: string,
    where: string,
    pos: { file?: string; line?: number },
    fromDir: string,
  ) => {
    if (!ref || DATA_OR_FRAGMENT.test(ref)) return;
    if (EXT_URL.test(ref)) {
      errors.push({ ...pos, message: `${where} tham chiếu tài nguyên ngoài: ${ref.slice(0, 60)}` });
    } else if (ref.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(ref)) {
      errors.push({
        ...pos,
        message: `${where} dùng đường dẫn tuyệt đối, phải là đường dẫn tương đối: ${ref.slice(0, 60)}`,
      });
    } else if (templateDir) {
      const clean = ref.split(/[?#]/)[0] as string;
      const target = path.resolve(templateDir, fromDir, decodeURI(clean));
      const inside = path.relative(templateDir, target);
      if (inside.startsWith('..')) {
        errors.push({ ...pos, message: `${where} trỏ ra ngoài thư mục template: ${ref}` });
      } else if (!existsSync(target) || !statSync(target).isFile()) {
        errors.push({ ...pos, message: `${where} trỏ tới tệp không tồn tại: ${ref}` });
      }
    }
  };
  const checkCss = (css: string, pos: { file?: string; line?: number }, fromDir: string) => {
    for (const r of cssRefs(css)) {
      checkRef(
        r.ref,
        'CSS',
        { file: pos.file, line: pos.line === undefined ? r.line : pos.line + r.line - 1 },
        fromDir,
      );
    }
  };
  doc
    .querySelectorAll('style')
    .forEach((s) => checkCss(s.textContent ?? '', { line: lineOf(s) }, ''));

  const URL_ATTRS = ['src', 'href', 'poster', 'data', 'background', 'xlink:href', 'action'];
  for (const el of Array.from(doc.querySelectorAll('*'))) {
    const line = lineOf(el);
    for (const attr of Array.from(el.attributes)) {
      const n = attr.name;
      if (n === 'style') checkCss(attr.value, { line }, '');
      if (n.startsWith('data-')) continue;
      if (URL_ATTRS.includes(n)) {
        // <a href> là điều hướng, không phải tài nguyên: chỉ cấm URL ngoài
        if (el.localName === 'a' || n === 'action') {
          if (EXT_URL.test(attr.value)) {
            errors.push({
              line,
              message: `<${el.localName} ${n}> tham chiếu URL ngoài: ${attr.value.slice(0, 60)}`,
            });
          }
        } else checkRef(attr.value, `<${el.localName} ${n}>`, { line }, '');
      } else if (n === 'srcset') {
        for (const part of attr.value.split(',')) {
          checkRef(part.trim().split(/\s+/)[0] ?? '', `<${el.localName} srcset>`, { line }, '');
        }
      }
    }
  }

  if (templateDir) {
    for (const f of walkFiles(templateDir)) {
      const dir = path.posix.dirname(f) === '.' ? '' : path.posix.dirname(f);
      if (/\.m?js$/i.test(f)) {
        errors.push({ file: f, message: 'Template không được chứa file JavaScript' });
      } else if (/\.css$/i.test(f)) {
        checkCss(readFileSync(path.join(templateDir, f), 'utf8'), { file: f, line: 1 }, dir);
      }
    }
  }

  /* ------------------------------ computed ---------------------------------- */
  const tableOf = (name: string) => {
    const n = tree.get(name);
    return n?.kind === 'table' ? n : undefined;
  };
  const defined = new Set<string>();
  for (const c of form.computed ?? []) {
    try {
      const { refs, itemRefs } = analyzeExpr(c.expr);
      for (const r of refs) {
        const segs = r.split('.');
        const node = lookup(tree, segs);
        if (!node || (node.kind === 'leaf' && node.field === null && !defined.has(r))) {
          errors.push({
            message: `computed "${c.name}": tham chiếu "${r}" không tồn tại hoặc chưa được tính`,
          });
        } else markUsed(node, used);
      }
      for (const ir of itemRefs) {
        const table = tableOf(ir.arrayPath);
        for (const r of ir.refs) {
          if (table) {
            if (table.cols.has(r)) used.add(`${table.path}.${r}`);
            else if (!lookup(tree, r.split('.'))) {
              errors.push({
                message: `computed "${c.name}": cột "${r}" không có trong table "${ir.arrayPath}"`,
              });
            }
          } else if (!lookup(tree, r.split('.'))) {
            errors.push({ message: `computed "${c.name}": "${r}" không tồn tại` });
          }
        }
      }
    } catch (e) {
      errors.push({
        message: `computed "${c.name}": ${e instanceof ExprError ? e.message : String(e)}`,
      });
    }
    defined.add(c.name);
    used.add(c.name);
  }

  /* -------------------------------- template -------------------------------- */
  function markUsed(node: Node, set: Set<string>) {
    set.add(node.path);
    if (node.kind === 'table') node.cols.forEach((_, k) => set.add(`${node.path}.${k}`));
    if (node.kind === 'object') node.children.forEach((c) => markUsed(c, set));
  }

  const resolvePlaceholder = (
    raw: string,
    frames: Frame[],
  ): Node | 'scalar' | 'builtin' | undefined => {
    const p = raw.trim();
    if (p === '$index' || p === '$no') return frames.length ? 'builtin' : undefined;
    if (p === '$item') return frames.length ? 'scalar' : undefined;
    if (p.startsWith('$root.')) return lookup(tree, p.slice(6).split('.'));
    const first = p.split('.')[0] as string;
    for (let i = frames.length - 1; i >= 0; i--) {
      const fr = frames[i] as Frame;
      if (fr.kind === 'table' && fr.cols.has(first)) {
        if (p.includes('.')) return undefined;
        used.add(`${fr.table}.${first}`);
        return {
          kind: 'leaf',
          field: fr.cols.get(first) as LeafField,
          path: `${fr.table}.${first}`,
        };
      }
    }
    return lookup(tree, p.split('.'));
  };

  const checkPlaceholders = (
    value: string,
    frames: Frame[],
    line: number | undefined,
    where: string,
  ) => {
    for (const m of value.matchAll(PLACEHOLDER)) {
      const node = resolvePlaceholder(m[1] as string, frames);
      if (!node) {
        errors.push({
          line,
          message: `${where}: "{${m[1]}}" không có trong form${frames.length ? ' (hay cột của table đang lặp)' : ''}`,
        });
      } else if (typeof node === 'object') {
        markUsed(node, used);
      }
    }
  };

  const walk = (el: Element, frames: Frame[]) => {
    const line = lineOf(el);
    let scope = frames;

    const repeat = el.getAttribute('data-repeat');
    if (repeat !== null) {
      const m = SINGLE.exec(repeat);
      if (!m) {
        errors.push({
          line,
          message: `data-repeat phải có dạng "{đường.dẫn}", nhận được "${repeat}"`,
        });
      } else {
        const node = resolvePlaceholder(m[1] as string, frames);
        if (!node) errors.push({ line, message: `data-repeat: "{${m[1]}}" không có trong form` });
        else if (typeof node === 'object' && node.kind === 'table') {
          markUsed(node, used);
          scope = [...frames, { kind: 'table', table: node.path, cols: node.cols }];
        } else if (
          typeof node === 'object' &&
          node.kind === 'leaf' &&
          node.field?.mode === 'multiple'
        ) {
          used.add(node.path);
          scope = [...frames, { kind: 'scalar' }];
        } else {
          errors.push({
            line,
            message: `data-repeat: "{${m[1]}}" phải là table hoặc select nhiều lựa chọn`,
          });
        }
      }
    }

    const format = el.getAttribute('data-format');
    if (format !== null && !isFormatKind(format)) {
      errors.push({ line, message: `data-format không hợp lệ: "${format}"` });
    }

    for (const attr of Array.from(el.attributes)) {
      const n = attr.name;
      if (n === 'data-field' || n === 'data-if' || n === 'data-if-not') {
        checkPlaceholders(attr.value, scope, line, n);
      } else if (n.startsWith('data-field-')) {
        const target = n.slice('data-field-'.length);
        if (target.startsWith('on') || target === 'style' || target === 'srcdoc') {
          errors.push({
            line,
            message: `${n}: không được gán attribute "${target}" (dùng data-style-* cho CSS)`,
          });
        }
        checkPlaceholders(attr.value, scope, line, n);
      } else if (n.startsWith('data-style-')) {
        checkPlaceholders(attr.value, scope, line, n);
      }
    }

    for (const child of Array.from(el.children)) walk(child, scope);
  };
  walk(doc.body, []);

  // placeholder nằm ngoài attribute data-* sẽ không được thay
  const walker = doc.createTreeWalker(doc.body, 4 /* SHOW_TEXT */);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (t.parentElement?.closest('[data-field]')) continue;
    if (/\{[A-Za-z_$][\w.$]*\}/.test(t.textContent ?? '')) {
      warnings.push({
        line: lineOf(t),
        message: `Văn bản có dạng {placeholder} nhưng không nằm trong data-field: "${(t.textContent ?? '').trim().slice(0, 50)}"`,
      });
    }
  }

  /* ------------------------------ cảnh báo ---------------------------------- */
  const unused: string[] = [];
  const visit = (m: Map<string, Node>) => {
    m.forEach((n) => {
      if (n.kind === 'object') visit(n.children);
      else if (n.kind === 'table') {
        if (!used.has(n.path)) unused.push(n.path);
        else n.cols.forEach((_, k) => !used.has(`${n.path}.${k}`) && unused.push(`${n.path}.${k}`));
      } else if (!used.has(n.path)) unused.push(n.path);
    });
  };
  visit(tree);
  for (const u of unused)
    warnings.push({ message: `Field "${u}" khai báo trong form nhưng không dùng trong template` });

  if (form.menu?.icon && !isValidIconName(form.menu.icon)) {
    warnings.push({
      message: `menu.icon "${form.menu.icon}" không phải icon của @ant-design/icons, sẽ bị bỏ qua`,
    });
  }
  const defaults = buildZod(form.fields).safeParse(buildDefaults(form.fields));
  if (!defaults.success) {
    for (const i of defaults.error.issues) {
      warnings.push({
        message: `Giá trị mặc định chưa hợp lệ ở "${i.path.join('.')}": ${i.message}`,
      });
    }
  }
  return { errors, warnings };
}
