import { useState } from 'react';
import type { OcrLanguage, OcrRun, OcrRunStatus } from '@/lib/api/ocr';
import { formatDateTime } from '@/lib/utils/format';

const STATUS_LABELS: Record<OcrRunStatus, string> = {
  queued: 'Đang chờ',
  running: 'Đang chạy',
  succeeded: 'Hoàn tất',
  failed: 'Thất bại',
};

const LANGUAGE_LABELS: Record<OcrLanguage, string> = { vi: 'Tiếng Việt', en: 'English' };

export function runLabel(run: OcrRun): string {
  const language = run.config.language ? LANGUAGE_LABELS[run.config.language] : '';
  return `${formatDateTime(run.created_at)} · ${STATUS_LABELS[run.status]}${
    run.status === 'succeeded' ? ` · ${run.region_count} vùng` : ''
  }${language ? ` · ${language}` : ''}`;
}

interface RunPanelProps {
  runs: OcrRun[];
  selectedRunId: string | null;
  starting: boolean;
  onSelect: (runId: string) => void;
  onStart: (language: OcrLanguage) => void;
}

export function RunPanel({ runs, selectedRunId, starting, onSelect, onStart }: RunPanelProps) {
  const [language, setLanguage] = useState<OcrLanguage>('vi');
  const selected = runs.find((run) => run.id === selectedRunId) ?? null;
  const active = runs.some((run) => run.status === 'queued' || run.status === 'running');

  return (
    <section aria-labelledby="ocr-run-title" className="grid gap-3">
      <h3 id="ocr-run-title" className="text-sm font-semibold">
        Lượt OCR
      </h3>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs font-medium">
          Ngôn ngữ
          <select
            className="rounded-md border border-border bg-white px-2 py-1.5 text-sm"
            value={language}
            onChange={(event) => setLanguage(event.target.value as OcrLanguage)}
          >
            {(Object.keys(LANGUAGE_LABELS) as OcrLanguage[]).map((code) => (
              <option key={code} value={code}>
                {LANGUAGE_LABELS[code]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted disabled:opacity-50"
          disabled={starting || active}
          onClick={() => onStart(language)}
        >
          {starting || active ? 'Đang chạy OCR…' : 'Chạy OCR'}
        </button>
      </div>
      {runs.length > 0 && (
        <label className="flex flex-col gap-1 text-xs font-medium">
          Chọn lượt đã chạy
          <select
            className="rounded-md border border-border bg-white px-2 py-1.5 text-sm"
            value={selectedRunId ?? ''}
            onChange={(event) => onSelect(event.target.value)}
          >
            {runs.map((run) => (
              <option key={run.id} value={run.id}>
                {runLabel(run)}
              </option>
            ))}
          </select>
        </label>
      )}
      {selected?.status === 'failed' && (
        <p
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-800"
        >
          OCR thất bại: {selected.error_message ?? 'Lỗi không xác định'}
        </p>
      )}
      {selected?.status === 'succeeded' && (
        <p className="text-xs text-muted-foreground">
          {selected.provider}
          {selected.model_id ? ` (${selected.model_id})` : ''}
          {selected.duration_ms !== null
            ? ` · ${(selected.duration_ms / 1000).toFixed(1)} giây`
            : ''}
        </p>
      )}
      {selected && selected.warnings.length > 0 && (
        <p className="text-xs text-amber-700">
          {selected.warnings.length} vùng không hợp lệ đã bị bỏ qua.
        </p>
      )}
    </section>
  );
}
