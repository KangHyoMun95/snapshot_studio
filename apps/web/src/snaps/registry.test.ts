// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildDefaults, buildZod } from '@/form-builder';
import { applyComputed } from '@/renderer';
import { renderSnapHtml } from '@/renderer/render-html';
import { snaps as entries } from './index';

// registry chỉ giữ templateUrl; renderSnapHtml (test) đọc index.html từ thư mục template
const snaps = entries.map((e) => ({
  ...e,
  html: readFileSync(
    path.resolve(__dirname, '../../snaps/templates', e.form.id, 'index.html'),
    'utf8',
  ),
}));

const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('snap mẫu', () => {
  it('templateUrl trỏ tới public/snaps/<id>/index.html kèm hash', () => {
    for (const s of snaps) {
      expect(s.templateUrl).toMatch(
        new RegExp(`^/snaps/${s.form.id}/index\\.html\\?v=[0-9a-f]{10}$`),
      );
    }
  });

  it('có đủ hai snap mẫu, id duy nhất', () => {
    const ids = snaps.map((s) => s.form.id);
    expect(ids).toEqual(expect.arrayContaining(['excel-sheet-pc', 'sample-list-mobile']));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(snaps.map((s) => [s.form.id, s] as const))(
    '%s: dữ liệu mặc định hợp lệ và render sạch',
    (_id, s) => {
      const data = buildDefaults(s.form.fields);
      expect(buildZod(s.form.fields).safeParse(data).success).toBe(true);
      const html = renderSnapHtml(s.html, data, { computed: s.form.computed });
      expect(html).not.toMatch(/data-(field|style|repeat|if|format)/);
      expect(doc(html).querySelectorAll('script')).toHaveLength(0);
    },
  );

  it('excel-sheet-pc: 4 dòng mặc định, tổng và <script> trong dữ liệu hiện dạng chữ', () => {
    const s = snaps.find((x) => x.form.id === 'excel-sheet-pc')!;
    const data = { ...buildDefaults(s.form.fields), fileName: '<script>alert(1)</script>' };
    const d = doc(renderSnapHtml(s.html, data, { computed: s.form.computed }));
    const dataRows = [...d.querySelectorAll('tbody tr')].filter((r) => !r.className);
    expect(dataRows).toHaveLength(4);
    expect(d.querySelector('tr.total')?.textContent).toContain('7.862.000');
    expect(d.querySelector('.fname')?.textContent).toContain('<script>alert(1)</script>');
    expect(d.querySelectorAll('script')).toHaveLength(0);
  });

  it('excel-sheet-pc: dán 20 dòng -> preview đủ 20 dòng', () => {
    const s = snaps.find((x) => x.form.id === 'excel-sheet-pc')!;
    const rows = Array.from({ length: 20 }, (_, i) => ({
      product: `SP ${i}`,
      qty: 1,
      price: 1000,
    }));
    const data = applyComputed({ ...buildDefaults(s.form.fields), rows }, s.form.computed);
    expect(data.total).toBe(20000);
    const d = doc(renderSnapHtml(s.html, { ...data, rows }, { computed: s.form.computed }));
    expect([...d.querySelectorAll('tbody tr')].filter((r) => !r.className)).toHaveLength(20);
  });

  it('sample-list-mobile: avatar chỉ hiện khi có ảnh; màu nhãn đi vào style', () => {
    const s = snaps.find((x) => x.form.id === 'sample-list-mobile')!;
    const data = {
      ...buildDefaults(s.form.fields),
      items: [
        { name: 'A', status: 'Mới', color: '#ff0000', avatar: 'data:image/png;base64,AAAA' },
        { name: 'B' },
      ],
    };
    const d = doc(renderSnapHtml(s.html, data));
    expect(d.querySelectorAll('.item')).toHaveLength(2);
    expect(d.querySelectorAll('img.av')).toHaveLength(1);
    expect(d.querySelectorAll('.avf')).toHaveLength(1);
    expect((d.querySelector('.bd') as HTMLElement).style.background).toContain('rgb(255, 0, 0)');
  });
});
