// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDraft, loadDraft, saveDraft } from './draft';

describe('draft', () => {
  beforeEach(() => localStorage.clear());

  it('lưu / đọc / xóa theo snapId', () => {
    saveDraft('a', { version: 1, data: { x: 1 } });
    expect(loadDraft('a')).toEqual({ version: 1, data: { x: 1 } });
    expect(loadDraft('b')).toBeNull();
    clearDraft('a');
    expect(loadDraft('a')).toBeNull();
  });

  it('dữ liệu hỏng -> null, không ném lỗi', () => {
    localStorage.setItem('snapshot-studio:draft:a', '{oops');
    expect(loadDraft('a')).toBeNull();
    localStorage.setItem('snapshot-studio:draft:a', JSON.stringify({ version: 'x' }));
    expect(loadDraft('a')).toBeNull();
  });

  it('localStorage ném lỗi -> bỏ qua', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(() => saveDraft('a', { version: 1, data: {} })).not.toThrow();
    spy.mockRestore();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(loadDraft('a')).toBeNull();
    vi.restoreAllMocks();
  });
});
