type Seg = string | number;

export function parsePath(path: string): Seg[] {
  return path.split('.').map((s) => (/^\d+$/.test(s) ? Number(s) : s));
}

export function getIn(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const seg of parsePath(path)) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<Seg, unknown>)[seg];
  }
  return cur;
}

/** Gán giá trị theo đường dẫn, bất biến; tự tạo mảng khi segment kế tiếp là số. */
export function setIn<T extends Record<string, unknown>>(obj: T, path: string, value: unknown): T {
  const segs = parsePath(path);
  const assign = (node: unknown, i: number): unknown => {
    const seg = segs[i]!;
    const base: Record<Seg, unknown> | unknown[] =
      node && typeof node === 'object'
        ? Array.isArray(node)
          ? [...node]
          : { ...(node as object) }
        : typeof seg === 'number'
          ? []
          : {};
    (base as Record<Seg, unknown>)[seg] =
      i === segs.length - 1 ? value : assign((base as Record<Seg, unknown>)[seg], i + 1);
    return base;
  };
  return assign(obj, 0) as T;
}
