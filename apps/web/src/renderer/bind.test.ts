// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderSnapHtml } from './render-html';

const page = (body: string) =>
  `<!doctype html><html><head><style>.a{color:red}</style></head><body>${body}</body></html>`;
const body = (html: string) => new DOMParser().parseFromString(html, 'text/html').body;
const render = (tpl: string, data: Record<string, unknown>) =>
  body(renderSnapHtml(page(tpl), data));

describe('bind: data-field', () => {
  it('thay textContent và hỗ trợ dot path', () => {
    const b = render('<p id="x" data-field="{customer.name}">cũ</p>', { customer: { name: 'An' } });
    expect(b.querySelector('#x')?.textContent).toBe('An');
  });

  it('trộn chữ với nhiều placeholder', () => {
    const b = render('<p id="x" data-field="Tổng: {a} + {b} đ"></p>', { a: 1, b: 2 });
    expect(b.querySelector('#x')?.textContent).toBe('Tổng: 1 + 2 đ');
  });

  it('undefined/null hiển thị chuỗi rỗng', () => {
    const b = render('<p id="x" data-field="{missing}">cũ</p><p id="y" data-field="{n}">cũ</p>', {
      n: null,
    });
    expect(b.querySelector('#x')?.textContent).toBe('');
    expect(b.querySelector('#y')?.textContent).toBe('');
  });

  it('escape HTML: <script> trong dữ liệu hiện ra dạng chữ, không tạo phần tử', () => {
    const evil = '<script>alert(1)</script><img src=x onerror=alert(2)>';
    const html = renderSnapHtml(page('<p id="x" data-field="{v}"></p>'), { v: evil });
    const b = body(html);
    expect(b.querySelector('#x')?.textContent).toBe(evil);
    expect(b.querySelectorAll('script, img')).toHaveLength(0);
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('bind: data-field-<attr>', () => {
  it('gán attribute', () => {
    const b = render('<img id="i" data-field-src="{logo}" data-field-title="{note}">', {
      logo: 'data:image/png;base64,AAA',
      note: 'Ghi chú',
    });
    const img = b.querySelector('#i');
    expect(img?.getAttribute('src')).toBe('data:image/png;base64,AAA');
    expect(img?.getAttribute('title')).toBe('Ghi chú');
  });

  it('chặn event handler, srcdoc, style và URL javascript:', () => {
    const b = render(
      '<a id="a" data-field-onclick="{x}" data-field-href="{u}" data-field-style="{x}" data-field-srcdoc="{x}"></a>',
      { x: 'alert(1)', u: 'javascript:alert(1)' },
    );
    const a = b.querySelector('#a') as Element;
    for (const n of ['onclick', 'href', 'style', 'srcdoc']) expect(a.hasAttribute(n)).toBe(false);
  });
});

describe('bind: data-style-<prop>', () => {
  it('gán CSS inline, có thể trộn chữ', () => {
    const b = render(
      '<div id="d" data-style-background-color="{c}" data-style-width="{w}px"></div>',
      {
        c: '#ff0000',
        w: 120,
      },
    );
    const el = b.querySelector('#d') as HTMLElement;
    expect(el.style.backgroundColor).toBe('rgb(255, 0, 0)');
    expect(el.style.width).toBe('120px');
  });

  it('bỏ qua giá trị rỗng và url() ra ngoài', () => {
    const b = render('<div id="d" data-style-background="{bg}" data-style-color="{none}"></div>', {
      bg: 'url(https://evil.test/x.png)',
    });
    const el = b.querySelector('#d') as HTMLElement;
    expect(el.getAttribute('style') ?? '').toBe('');
  });
});

describe('bind: data-repeat', () => {
  const tpl =
    '<ul><li data-repeat="{rows}"><b data-field="{$no}"></b>.<i data-field="{name}"></i>/<u data-field="{$index}"></u></li></ul>';

  it('nhân bản theo mảng, có $no và $index', () => {
    const b = render(tpl, { rows: [{ name: 'A' }, { name: 'B' }, { name: 'C' }] });
    const lis = [...b.querySelectorAll('li')];
    expect(lis.map((l) => l.textContent)).toEqual(['1.A/0', '2.B/1', '3.C/2']);
  });

  it('mảng rỗng hoặc không phải mảng -> không có phần tử nào', () => {
    expect(render(tpl, { rows: [] }).querySelectorAll('li')).toHaveLength(0);
    expect(render(tpl, { rows: 'x' }).querySelectorAll('li')).toHaveLength(0);
    expect(render(tpl, {}).querySelectorAll('li')).toHaveLength(0);
  });

  it('tra item trước, rồi dữ liệu gốc; $root tra thẳng gốc', () => {
    const b = render('<p data-repeat="{rows}" data-field="{name}|{currency}|{$root.name}"></p>', {
      name: 'ROOT',
      currency: 'VND',
      rows: [{ name: 'A' }],
    });
    expect(b.querySelector('p')?.textContent).toBe('A|VND|ROOT');
  });

  it('lồng nhau', () => {
    const b = render(
      '<div data-repeat="{groups}"><h4 data-field="{title}"></h4><span data-repeat="{items}" data-field="{$index}:{label}:{title}"></span></div>',
      {
        groups: [
          { title: 'G1', items: [{ label: 'x' }, { label: 'y' }] },
          { title: 'G2', items: [{ label: 'z' }] },
        ],
      },
    );
    expect([...b.querySelectorAll('span')].map((s) => s.textContent)).toEqual([
      '0:x:G1',
      '1:y:G1',
      '0:z:G2',
    ]);
    expect([...b.querySelectorAll('h4')].map((s) => s.textContent)).toEqual(['G1', 'G2']);
  });

  it('data-if bên trong repeat tính theo item', () => {
    const b = render('<p data-repeat="{rows}" data-if="{show}" data-field="{n}"></p>', {
      rows: [
        { n: 1, show: true },
        { n: 2, show: false },
        { n: 3, show: true },
      ],
    });
    expect([...b.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['1', '3']);
  });

  it('mảng giá trị đơn giản dùng $item', () => {
    const b = render('<i data-repeat="{tags}" data-field="{$item}"></i>', { tags: ['a', 'b'] });
    expect([...b.querySelectorAll('i')].map((p) => p.textContent)).toEqual(['a', 'b']);
  });
});

describe('bind: data-if / data-if-not', () => {
  const tpl = '<p id="a" data-if="{v}">có</p><p id="b" data-if-not="{v}">không</p>';
  it.each([
    [true, true],
    ['x', true],
    [[1], true],
    [false, false],
    [0, false],
    ['', false],
    [[], false],
    [null, false],
    [undefined, false],
  ])('v=%j -> hiện "có": %s', (v, shown) => {
    const b = render(tpl, { v });
    expect(!!b.querySelector('#a')).toBe(shown);
    expect(!!b.querySelector('#b')).toBe(!shown);
  });
});

describe('bind: data-format', () => {
  const f = (kind: string, v: unknown) =>
    render(`<p id="x" data-field="{v}" data-format="${kind}"></p>`, { v }).querySelector('#x')
      ?.textContent;

  it('number / currency / percent theo vi-VN', () => {
    expect(f('number', 1234567.5)).toBe('1.234.567,5');
    expect(f('currency', 15000)?.replace(/\s/g, ' ')).toBe('15.000 ₫');
    expect(f('percent', 0.255)).toMatch(/^25,5\s?%$/);
  });

  it('date / time / datetime', () => {
    expect(f('date', '2026-11-13')).toBe('13/11/2026');
    expect(f('time', '9:05')).toBe('09:05');
    expect(f('datetime', '2026-11-13T08:30:00')).toMatch(/13\/11\/2026/);
  });

  it('giá trị không hợp lệ trả nguyên văn, rỗng trả rỗng', () => {
    expect(f('number', 'abc')).toBe('abc');
    expect(f('number', '')).toBe('');
    expect(f('date', 'không phải ngày')).toBe('không phải ngày');
  });
});

describe('render: làm sạch', () => {
  it('xóa mọi attribute điều khiển khỏi output', () => {
    const html = renderSnapHtml(
      page(
        '<div data-if="{a}" data-style-color="{c}" data-field-title="{a}"><p data-repeat="{r}" data-field="{$no}" data-format="number"></p></div>',
      ),
      { a: 'x', c: 'red', r: [1] },
    );
    expect(html).not.toMatch(/data-(field|style|repeat|if|format)/);
  });

  it('bỏ <script> và on* trong template', () => {
    const html = renderSnapHtml(page('<script>alert(1)</script><p onclick="x()">hi</p>'), {});
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onclick');
    expect(html).toContain('hi');
  });

  it('giữ <style> trong head', () => {
    expect(renderSnapHtml(page('<p></p>'), {})).toContain('.a{color:red}');
  });

  it('áp dụng computed trước khi bind', () => {
    const html = renderSnapHtml(
      page('<p id="t" data-field="{total}" data-format="number"></p>'),
      {
        rows: [
          { q: 2, p: 10 },
          { q: 3, p: 5 },
        ],
      },
      { computed: [{ name: 'total', expr: "sum(rows, 'q * p')" }] },
    );
    expect(body(html).querySelector('#t')?.textContent).toBe('35');
  });
});
