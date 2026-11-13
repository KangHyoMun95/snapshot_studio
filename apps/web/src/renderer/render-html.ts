import { bind, type BindOptions } from './bind';
import { applyComputed, type ComputedField } from './expr';

export interface RenderOptions extends BindOptions {
  computed?: readonly ComputedField[];
}

/** Xóa `<script>` và event handler inline khỏi template. */
export function sanitizeDocument(doc: Document): void {
  doc.querySelectorAll('script').forEach((s) => s.remove());
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.startsWith('on')) el.removeAttribute(attr.name);
    }
  });
}

export function parseTemplate(html: string): Document {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  sanitizeDocument(doc);
  return doc;
}

/** Parse -> bỏ script -> bind -> trả HTML đầy đủ (dùng cho test và export). */
export function renderSnapHtml(
  html: string,
  data: Record<string, unknown>,
  options: RenderOptions = {},
): string {
  const doc = parseTemplate(html);
  bind(doc, applyComputed(data, options.computed), options);
  return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
}
