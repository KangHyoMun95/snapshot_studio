import { formatValue, isFormatKind, toText, type FormatKind } from './format';
import { getPath } from './path';

export interface BindOptions {
  /** Locale cho `data-format`. Mặc định `vi-VN`. */
  locale?: string;
}

interface Scope {
  item?: unknown;
  index: number;
  parent?: Scope;
}

const PLACEHOLDER = /\{([^{}]+)\}/g;
const SINGLE = /^\s*\{([^{}]+)\}\s*$/;

/** Attribute không bao giờ được gán từ dữ liệu (XSS qua event handler / srcdoc). */
function isUnsafeAttr(name: string): boolean {
  return name.startsWith('on') || name === 'srcdoc' || name === 'style';
}

function isUnsafeUrl(value: string): boolean {
  return /^\s*(javascript|vbscript):/i.test(value);
}

/** CSS value không được tải tài nguyên ngoài. `url(data:...)` vẫn được phép. */
function isUnsafeCss(value: string): boolean {
  if (/expression\s*\(|@import|javascript:/i.test(value)) return true;
  const urls = value.match(/url\s*\(\s*['"]?[^)]*/gi) ?? [];
  return urls.some((u) => !/^url\s*\(\s*['"]?data:/i.test(u));
}

function resolve(path: string, root: unknown, scope: Scope | undefined): unknown {
  const p = path.trim();
  if (p.startsWith('$root.')) return getPath(root, p.slice(6));
  if (p === '$root') return root;
  if (p === '$index') return scope?.index;
  if (p === '$no') return scope ? scope.index + 1 : undefined;
  if (p === '$item') return scope?.item;
  for (let s = scope; s; s = s.parent) {
    if (s.item !== null && typeof s.item === 'object') {
      const v = getPath(s.item, p);
      if (v !== undefined) return v;
    }
  }
  return getPath(root, p);
}

function interpolate(
  tpl: string,
  root: unknown,
  scope: Scope | undefined,
  format?: FormatKind,
  locale?: string,
): string {
  return tpl.replace(PLACEHOLDER, (_m, path: string) => {
    const v = resolve(path, root, scope);
    return format ? formatValue(v, format, locale) : toText(v);
  });
}

function isTruthy(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'number') return v !== 0 && !Number.isNaN(v);
  if (typeof v === 'string') return v.trim() !== '' && v !== 'false';
  return Boolean(v);
}

function evalCondition(expr: string, root: unknown, scope: Scope | undefined): boolean {
  const m = SINGLE.exec(expr);
  return m
    ? isTruthy(resolve(m[1] as string, root, scope))
    : isTruthy(interpolate(expr, root, scope));
}

const CONTROL_ATTRS = /^data-(field|style-|repeat$|if$|if-not$|format$)/;

interface Ctx {
  root: unknown;
  locale: string;
}

function processElement(el: Element, ctx: Ctx, scope: Scope | undefined): void {
  const repeat = el.getAttribute('data-repeat');
  if (repeat !== null) {
    el.removeAttribute('data-repeat');
    const m = SINGLE.exec(repeat);
    const list = m ? resolve(m[1] as string, ctx.root, scope) : undefined;
    const parent = el.parentNode;
    if (parent && Array.isArray(list)) {
      list.forEach((item, index) => {
        const clone = el.cloneNode(true) as Element;
        parent.insertBefore(clone, el);
        processElement(clone, ctx, { item, index, parent: scope });
      });
    }
    el.remove();
    return;
  }

  const ifAttr = el.getAttribute('data-if');
  const ifNot = el.getAttribute('data-if-not');
  if (
    (ifAttr !== null && !evalCondition(ifAttr, ctx.root, scope)) ||
    (ifNot !== null && evalCondition(ifNot, ctx.root, scope))
  ) {
    el.remove();
    return;
  }

  const formatAttr = el.getAttribute('data-format');
  const format = formatAttr && isFormatKind(formatAttr) ? formatAttr : undefined;

  for (const attr of Array.from(el.attributes)) {
    const name = attr.name;
    if (name.startsWith('data-field-')) {
      const target = name.slice('data-field-'.length);
      if (isUnsafeAttr(target)) continue;
      const value = interpolate(attr.value, ctx.root, scope, format, ctx.locale);
      if (isUnsafeUrl(value)) continue;
      el.setAttribute(target, value);
    } else if (name.startsWith('data-style-')) {
      const prop = name.slice('data-style-'.length);
      const value = interpolate(attr.value, ctx.root, scope).trim();
      if (value && !isUnsafeCss(value)) (el as HTMLElement).style.setProperty(prop, value);
    }
  }

  const field = el.getAttribute('data-field');
  if (field !== null) {
    el.textContent = interpolate(field, ctx.root, scope, format, ctx.locale);
  } else {
    for (const child of Array.from(el.children)) processElement(child, ctx, scope);
  }

  for (const attr of Array.from(el.attributes)) {
    if (CONTROL_ATTRS.test(attr.name)) el.removeAttribute(attr.name);
  }
}

/**
 * Áp dữ liệu vào `doc` theo các attribute `data-*`. Chỉ sửa `doc` truyền vào.
 * Không bao giờ dùng innerHTML: mọi giá trị đi qua textContent / setAttribute.
 */
export function bind(doc: Document, data: unknown, options: BindOptions = {}): void {
  const ctx: Ctx = { root: data, locale: options.locale ?? 'vi-VN' };
  processElement(doc.body ?? doc.documentElement, ctx, undefined);
}
