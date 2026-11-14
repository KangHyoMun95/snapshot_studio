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
        '<script>alert(1)</script><img src="https://x.test/a.png"><a href="//cdn.test/x">x</a>',
        '<link rel="stylesheet" href="https://fonts.test/a.css"><style>@import url(https://x.test/y.css); .a{background:url("http://x.test/z.png")}</style>',
      ),
    );
    const msgs = r.errors.map((e) => e.message).join('\n');
    expect(msgs).toContain('<script>');
    expect(msgs).toContain('https://x.test/a.png');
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

describe('checkSnap — menu', () => {
  it('icon không tồn tại -> cảnh báo, icon hợp lệ -> không', () => {
    const bad = checkSnap({ ...form, menu: { icon: 'KhongCoOutlined' } }, GOOD);
    expect(bad.errors).toEqual([]);
    expect(bad.warnings.map((w) => w.message).join()).toContain('KhongCoOutlined');
    const ok = checkSnap({ ...form, menu: { icon: 'TableOutlined', path: ['A'] } }, GOOD);
    expect(ok.warnings.map((w) => w.message).join()).not.toContain('menu.icon');
  });

  it('schema: path không được chứa chuỗi rỗng, không nhận khóa lạ', () => {
    const base = { ...form };
    expect(formDefinitionSchema.safeParse({ ...base, menu: { path: [' '] } }).success).toBe(false);
    expect(formDefinitionSchema.safeParse({ ...base, menu: { foo: 1 } }).success).toBe(false);
    expect(
      formDefinitionSchema.safeParse({ ...base, menu: { path: ['A'], order: 3 } }).success,
    ).toBe(true);
  });
});

describe('checkSnap — thư mục template', () => {
  const tpl = (files: Record<string, string>) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'tpl-'));
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), content);
    }
    return dir;
  };
  const html = (head: string, body = '') =>
    GOOD.replace('<h1', `${body}<h1`).replace('</head>', `${head}</head>`);
  const run = (files: Record<string, string>, h: string) =>
    checkSnap(form, h, { templateDir: tpl(files) });

  it('tài nguyên tương đối tồn tại -> hợp lệ', () => {
    const r = run(
      {
        'css/style.css': "@font-face{src:url(../fonts/a.woff2)} .x{background:url('../img/a.png')}",
        'fonts/a.woff2': 'f',
        'img/a.png': 'p',
      },
      html('<link rel="stylesheet" href="css/style.css">', '<img src="img/a.png">'),
    );
    expect(r.errors).toEqual([]);
  });

  it('thiếu tệp được tham chiếu từ HTML và từ CSS (kèm tên file)', () => {
    const r = run(
      {
        'css/style.css':
          '.a{}\n.b{background:url(../img/missing.png)}\n@font-face{src:url(../fonts/no.woff2)}',
      },
      html('<link rel="stylesheet" href="css/none.css">', '<img src="img/ghost.png">'),
    );
    const msgs = r.errors.map((e) => `${e.file ?? 'index'}:${e.line}:${e.message}`).join('\n');
    expect(msgs).toContain('css/none.css');
    expect(msgs).toContain('img/ghost.png');
    expect(msgs).toContain('css/style.css:2:CSS trỏ tới tệp không tồn tại: ../img/missing.png');
    expect(msgs).toContain('css/style.css:3:CSS trỏ tới tệp không tồn tại: ../fonts/no.woff2');
  });

  it('đường dẫn tuyệt đối, URL ngoài trong CSS, và file .js là lỗi', () => {
    const r = run(
      {
        'css/style.css': '@import url(https://x.test/a.css); .a{background:url(/img/a.png)}',
        'app.js': 'alert(1)',
      },
      html('<link rel="stylesheet" href="/css/style.css">'),
    );
    const msgs = r.errors.map((e) => e.message).join('\n');
    expect(msgs).toContain('đường dẫn tuyệt đối');
    expect(msgs).toContain('https://x.test/a.css');
    expect(msgs).toContain('/img/a.png');
    expect(msgs).toContain('JavaScript');
  });

  it('trỏ ra ngoài thư mục template là lỗi', () => {
    const r = run({}, html('', '<img src="../secret.png">'));
    expect(r.errors.map((e) => e.message).join()).toContain('ngoài thư mục template');
  });
});

describe('loadSnaps', () => {
  const setup = (forms: Record<string, string>, templates: Record<string, string>) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'snaps-'));
    const dirs = { forms: path.join(root, 'forms'), templates: path.join(root, 'templates') };
    mkdirSync(dirs.forms);
    mkdirSync(dirs.templates);
    for (const [k, v] of Object.entries(forms)) writeFileSync(path.join(dirs.forms, k), v);
    for (const [k, v] of Object.entries(templates)) {
      mkdirSync(path.join(dirs.templates, k));
      if (v !== null) writeFileSync(path.join(dirs.templates, k, 'index.html'), v);
    }
    return dirs;
  };
  const valid = (id: string) => JSON.stringify({ ...form, id });

  it('ghép cặp theo tên và có hash nội dung', () => {
    const dirs = setup({ 'demo.json': valid('demo') }, { demo: GOOD });
    const r = loadSnaps(dirs);
    expect(r.problems).toEqual([]);
    expect(r.snaps.map((s) => s.id)).toEqual(['demo']);
    const h1 = r.snaps[0]?.hash;
    writeFileSync(path.join(dirs.templates, 'demo', 'style.css'), 'a{}');
    expect(loadSnaps(dirs).snaps[0]?.hash).not.toBe(h1);
  });

  it('thiếu cặp, thiếu index.html, id khác tên, JSON hỏng, form sai schema', () => {
    const r = loadSnaps(
      setup(
        {
          'only-form.json': valid('only-form'),
          'wrong.json': valid('other'),
          'broken.json': '{',
          'bad.json': JSON.stringify({ id: 'bad' }),
          'noindex.json': valid('noindex'),
        },
        { 'only-dir': '<p></p>', wrong: '<p></p>', broken: '', bad: '', noindex: null as never },
      ),
    );
    const text = r.problems.join('\n');
    expect(text).toContain('thiếu thư mục template');
    expect(text).toContain('thiếu form forms/only-dir.json');
    expect(text).toContain('noindex: thiếu index.html');
    expect(text).toContain('id "other" khác tên file "wrong"');
    expect(text).toContain('broken.json: JSON không hợp lệ');
    expect(text).toContain('bad.json');
    expect(r.snaps).toEqual([]);
  });
});
