/** Truy cập đường dẫn chấm (`customer.name`, `rows.0.qty`) một cách an toàn. */
export function getPath(source: unknown, path: string): unknown {
  let cur: unknown = source;
  for (const key of path.split('.')) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      if (!/^\d+$/.test(key)) return undefined;
      cur = cur[Number(key)];
    } else if (typeof cur === 'object') {
      if (!Object.hasOwn(cur, key)) return undefined;
      cur = (cur as Record<string, unknown>)[key];
    } else {
      return undefined;
    }
  }
  return cur;
}

export function hasPath(source: unknown, path: string): boolean {
  return getPath(source, path) !== undefined;
}
