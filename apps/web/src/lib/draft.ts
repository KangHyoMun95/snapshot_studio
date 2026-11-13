/** Nháp tự lưu theo `snapId` trong localStorage. Mọi thao tác bọc try/catch (private mode, hết dung lượng...). */
const key = (snapId: string) => `snapshot-studio:draft:${snapId}`;

export interface Draft {
  version: number;
  data: Record<string, unknown>;
}

export function loadDraft(snapId: string): Draft | null {
  try {
    const raw = localStorage.getItem(key(snapId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Draft>;
    if (typeof parsed.version !== 'number' || !parsed.data || typeof parsed.data !== 'object') {
      return null;
    }
    return { version: parsed.version, data: parsed.data };
  } catch {
    return null;
  }
}

export function saveDraft(snapId: string, draft: Draft): void {
  try {
    localStorage.setItem(key(snapId), JSON.stringify(draft));
  } catch {
    /* bỏ qua */
  }
}

export function clearDraft(snapId: string): void {
  try {
    localStorage.removeItem(key(snapId));
  } catch {
    /* bỏ qua */
  }
}
