import { describe, expect, it } from 'vitest';
import { buildMenuTree, findSnapPath, firstSnap } from './menu-tree';

const f = (
  id: string,
  device: 'desktop' | 'mobile',
  menu?: { path?: string[]; order?: number; icon?: string },
  name = id,
) => ({ id, name, device, menu });

describe('buildMenuTree', () => {
  it('tách theo device; không có path thì nằm thẳng dưới PC/Mobile', () => {
    const t = buildMenuTree([f('a', 'desktop'), f('b', 'mobile')]);
    expect(t.desktop.map((n) => n.label)).toEqual(['a']);
    expect(t.mobile.map((n) => n.label)).toEqual(['b']);
  });

  it('nhóm lồng nhiều cấp; nhóm cùng tên ở cùng cấp được gộp', () => {
    const t = buildMenuTree([
      f('x', 'desktop', { path: ['Kế toán', 'Báo cáo'] }),
      f('y', 'desktop', { path: ['Kế toán', 'Báo cáo'] }),
      f('z', 'desktop', { path: ['Kế toán'] }),
      f('w', 'desktop', { path: ['Kho', 'Báo cáo'] }),
    ]);
    expect(t.desktop.map((n) => n.label)).toEqual(['Kế toán', 'Kho']);
    const ketoan = t.desktop[0];
    expect(ketoan?.kind === 'group' && ketoan.children.map((n) => n.label)).toEqual([
      'Báo cáo',
      'z',
    ]);
    const baocao = ketoan?.kind === 'group' ? ketoan.children[0] : undefined;
    expect(baocao?.kind === 'group' && baocao.children.map((n) => n.label)).toEqual(['x', 'y']);
    // "Báo cáo" dưới "Kho" là nhóm khác (khác cấp cha)
    const kho = t.desktop[1];
    expect(kho?.kind === 'group' && kho.children[0]?.key).toBe('g:desktop/Kho/Báo cáo');
  });

  it('sắp theo order rồi theo tên; order của nhóm là order nhỏ nhất bên trong', () => {
    const t = buildMenuTree([
      f('b', 'desktop', { order: 1 }, 'Beta'),
      f('a', 'desktop', { order: 1 }, 'Alpha'),
      f('c', 'desktop', { order: 0 }, 'Zeta'),
      f('g1', 'desktop', { path: ['Nhóm'], order: -5 }, 'Trong nhóm'),
    ]);
    expect(t.desktop.map((n) => n.label)).toEqual(['Nhóm', 'Zeta', 'Alpha', 'Beta']);
  });

  it('chỉ giữ icon khi có khai báo', () => {
    const t = buildMenuTree([f('a', 'mobile', { icon: 'TableOutlined' }), f('b', 'mobile')]);
    expect(t.mobile[0]).toMatchObject({ kind: 'snap', icon: 'TableOutlined' });
    expect(t.mobile[1]).not.toHaveProperty('icon');
  });
});

describe('findSnapPath / firstSnap', () => {
  const t = buildMenuTree([
    f('deep', 'desktop', { path: ['A', 'B'], order: 5 }),
    f('top', 'desktop', { order: 9 }),
  ]);
  it('trả về các nhóm cha rồi snap', () => {
    expect(findSnapPath(t.desktop, 'deep')?.map((n) => n.label)).toEqual(['A', 'B', 'deep']);
    expect(findSnapPath(t.desktop, 'nope')).toBeUndefined();
  });
  it('snap đầu tiên theo thứ tự menu (duyệt sâu); nhóm rỗng thì undefined', () => {
    expect(firstSnap(t.desktop)?.snapId).toBe('deep');
    expect(firstSnap([])).toBeUndefined();
  });
});
