import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { formDefinitionSchema } from '../../src/form-builder/schema';
import { checkSnap } from './check-snap';
import { loadSnaps } from './load-snaps';

const form = formDefinitionSchema.parse({
  id: 'demo',
  name: 'Demo',
  device: 'desktop',
  viewport: { width: 1440, height: 900 },
  version: 1,
  fields: [
    { type: 'text', name: 'fileName', label: 'Tên file', default: 'a' },
    {
      type: 'object',
      name: 'customer',
      label: 'Khách',
      fields: [{ type: 'text', name: 'name', label: 'Tên' }],
    },
    { type: 'select', name: 'tags', label: 'Tag', mode: 'multiple', options: ['a', 'b'] },
    {
      type: 'table',
      name: 'rows',
      label: 'Dòng',
      columns: [
        { type: 'text', name: 'product', label: 'SP' },
        { type: 'number', name: 'qty', label: 'SL' },
      ],
    },
  ],
  computed: [{ name: 'total', expr: "sum(rows, 'qty * 2')" }],
});

const page = (body: string, head = '') => `<!doctype html>
<html><head>${head}</head>
<body>
${body}
</body></html>`;

const GOOD = page(`<h1 data-field="{fileName}"></h1>
<p data-field="{customer.name}"></p>
<i data-repeat="{tags}" data-field="{$item}"></i>
<table><tr data-repeat="{rows}"><td data-field="{$no}"></td><td data-field="{product}"></td><td data-field="{qty}" data-format="number"></td></tr></table>
<b data-field="{total}" data-format="currency"></b>`);

describe('checkSnap', () => {
  it('template hợp lệ: không lỗi, không cảnh báo', () => {
    const r = checkSnap(form, GOOD);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('placeholder sai tên: báo lỗi kèm số dòng', () => {
    const r = checkSnap(form, GOOD.replace('{fileName}', '{fileNmae}'));
    expect(r.errors).toEqual([
      expect.objectContaining({ line: 4, message: expect.stringContaining('{fileNmae}') }),
    ]);
  });

  it('cột không có trong table đang lặp; ngoài repeat không tra được cột', () => {
    const bad = GOOD.replace('{product}', '{prodct}');
    expect(checkSnap(form, bad).errors[0]?.message).toContain('{prodct}');
    const outside = page('<p data-field="{product}"></p>');
    expect(checkSnap(form, outside).errors.some((e) => e.message.includes('{product}'))).toBe(true);
  });

  it('data-repeat phải trỏ tới table / select nhiều lựa chọn', () => {
    const r = checkSnap(form, page('<p data-repeat="{fileName}" data-field="{$item}"></p>'));
    expect(r.errors.some((e) => e.message.includes('data-repeat'))).toBe(true);
  });

  it('<script> và URL ngoài là lỗi', () => {
    const r = checkSnap(
      form,
      page(
        '<script>alert(1)</script><img src="https://x.test/a.png"><img src="logo.png"><a href="//cdn.test/x">x</a>',
        '<link rel="stylesheet" href="https://fonts.test/a.css"><style>@import url(https://x.test/y.css); .a{background:url("http://x.test/z.png")}</style>',
      ),
    );
    const msgs = r.errors.map((e) => e.message).join('\n');
    expect(msgs).toContain('<script>');
    expect(msgs).toContain('https://x.test/a.png');
    expect(msgs).toContain('logo.png');
    expect(msgs).toContain('//cdn.test/x');
    expect(msgs).toContain('https://fonts.test/a.css');
    expect(msgs).toContain('https://x.test/y.css');
    expect(msgs).toContain('http://x.test/z.png');
  });

  it('data: URL và font base64 không bị coi là ngoài', () => {
    const r = checkSnap(
      form,
      GOOD.replace(
        '<h1',
        '<img src="data:image/png;base64,AAAA"><style>@font-face{src:url(data:font/woff2;base64,AAAA)}</style><h1',
      ),
    );
    expect(r.errors).toEqual([]);
  });

  it('field không dùng -> cảnh báo (không lỗi)', () => {
    const r = checkSnap(form, GOOD.replace('<p data-field="{customer.name}"></p>', ''));
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([expect.stringContaining('customer.name')]);
  });

  it('data-format sai, gán attribute nguy hiểm', () => {
    const r = checkSnap(
      form,
      page('<p data-field="{fileName}" data-format="money" data-field-onclick="{fileName}"></p>'),
    );
    const msgs = r.errors.map((e) => e.message).join('\n');
    expect(msgs).toContain('data-format');
    expect(msgs).toContain('onclick');
  });

  it('computed tham chiếu sai', () => {
    const bad = formDefinitionSchema.parse({
      ...form,
      computed: [
        { name: 'a', expr: "sum(rows, 'qtyy')" },
        { name: 'b', expr: 'nope + 1' },
        { name: 'c', expr: 'sum(' },
      ],
    });
    const msgs = checkSnap(bad, GOOD.replace('{total}', '{a}'))
      .errors.map((e) => e.message)
      .join('\n');
    expect(msgs).toContain('qtyy');
    expect(msgs).toContain('nope');
    expect(msgs).toContain('"c"');
  });

  it('văn bản có {placeholder} ngoài data-field -> cảnh báo', () => {
    const r = checkSnap(form, GOOD + '<p>Xin chào {fileName}</p>');
    expect(r.warnings.some((w) => w.message.includes('{fileName}'))).toBe(true);
  });
});

describe('loadSnaps', () => {
  const setup = (forms: Record<string, string>, templates: Record<string, string>) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'snaps-'));
    const dirs = { forms: path.join(root, 'forms'), templates: path.join(root, 'templates') };
    mkdirSync(dirs.forms);
    mkdirSync(dirs.templates);
    for (const [k, v] of Object.entries(forms)) writeFileSync(path.join(dirs.forms, k), v);
    for (const [k, v] of Object.entries(templates)) writeFileSync(path.join(dirs.templates, k), v);
    return dirs;
  };
  const valid = (id: string) => JSON.stringify({ ...form, id });

  it('ghép cặp theo tên file', () => {
    const r = loadSnaps(setup({ 'demo.json': valid('demo') }, { 'demo.html': GOOD }));
    expect(r.problems).toEqual([]);
    expect(r.snaps.map((s) => s.id)).toEqual(['demo']);
  });

  it('thiếu cặp, id khác tên file, JSON hỏng, form sai schema', () => {
    const r = loadSnaps(
      setup(
        {
          'only-form.json': valid('only-form'),
          'wrong.json': valid('other'),
          'broken.json': '{',
          'bad.json': JSON.stringify({ id: 'bad' }),
        },
        { 'only-html.html': '<p></p>', 'wrong.html': '<p></p>', 'broken.html': '', 'bad.html': '' },
      ),
    );
    const text = r.problems.join('\n');
    expect(text).toContain('thiếu template only-form.html');
    expect(text).toContain('thiếu form only-html.json');
    expect(text).toContain('id "other" khác tên file "wrong"');
    expect(text).toContain('broken.json: JSON không hợp lệ');
    expect(text).toContain('bad.json');
    expect(r.snaps).toEqual([]);
  });
});
