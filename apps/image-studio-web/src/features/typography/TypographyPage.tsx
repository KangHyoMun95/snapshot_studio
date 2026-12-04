import { useCallback, useEffect, useMemo, useState } from 'react';
import { ErrorMessage, LoadingMessage } from '@/components/ui/StatusMessage';
import { useRequest } from '@/hooks/use-request';
import { projectHref, reconstructHref, textMaskHref } from '@/hooks/use-hash-route';
import { assetContentUrl, getAsset } from '@/lib/api/assets';
import { errorMessage } from '@/lib/api/client';
import { listOcrRuns, listRegions } from '@/lib/api/ocr';
import { listTextMasks, type TextMask } from '@/lib/api/text-masks';
import {
  fetchRender,
  fontPreviewUrl,
  listTypographyAnalyses,
  setConfirmation,
  startTypographyAnalysis,
  updateOverrides,
  type FontCandidate,
  type PropertyStatus,
  type TypographyAnalysis,
  type TypographyProperty,
} from '@/lib/api/typography';
import { cn } from '@/lib/utils';
import { formatDateTime } from '@/lib/utils/format';
import { effectiveText } from '../ocr/regions';
import { CropCompare, type CompareLayout } from './CropCompare';

const POLL_INTERVAL_MS = 1500;
const buttonClass =
  'rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted disabled:opacity-50';

export const statusLabel: Record<PropertyStatus, string> = {
  observed: 'Đo được',
  estimated: 'Ước đoán',
  candidate: 'Ứng viên',
  user_confirmed: 'Bạn đã xác nhận',
};
const statusStyle: Record<PropertyStatus, string> = {
  observed: 'bg-emerald-100 text-emerald-900',
  estimated: 'bg-amber-100 text-amber-900',
  candidate: 'bg-sky-100 text-sky-900',
  user_confirmed: 'bg-violet-100 text-violet-900',
};

const warningLabel: Record<string, string> = {
  line_count_mismatch:
    'Số dòng chữ trong ảnh khác số dòng của văn bản nên chưa so khớp được font. Kiểm tra văn bản hoặc mặt nạ.',
  no_font_covers_text: 'Không có font nào trên máy này chứa đủ ký tự của văn bản.',
  rotation_uncertain_short_text: 'Văn bản quá ngắn nên góc xoay chưa chắc chắn.',
};

type Control =
  | { kind: 'color' }
  | { kind: 'number'; step: number; min?: number; max?: number }
  | { kind: 'select'; options: [string, string][] };

interface Row {
  key: string;
  label: string;
  control: Control;
}

const ROWS: { title: string; rows: Row[] }[] = [
  {
    title: 'Chữ',
    rows: [
      { key: 'fill_color', label: 'Màu chữ', control: { kind: 'color' } },
      { key: 'font_size_px', label: 'Cỡ chữ (px)', control: { kind: 'number', step: 0.5, min: 1 } },
      {
        key: 'font_weight',
        label: 'Độ đậm (100–900)',
        control: { kind: 'number', step: 100, min: 100, max: 900 },
      },
      {
        key: 'font_style',
        label: 'Kiểu',
        control: {
          kind: 'select',
          options: [
            ['normal', 'Thường'],
            ['italic', 'Nghiêng'],
            ['oblique', 'Xiên'],
          ],
        },
      },
      {
        key: 'letter_spacing_px',
        label: 'Khoảng cách chữ (px)',
        control: { kind: 'number', step: 0.1 },
      },
      {
        key: 'line_height_px',
        label: 'Khoảng cách dòng (px)',
        control: { kind: 'number', step: 0.5, min: 1 },
      },
      {
        key: 'text_alignment',
        label: 'Căn lề',
        control: {
          kind: 'select',
          options: [
            ['left', 'Trái'],
            ['center', 'Giữa'],
            ['right', 'Phải'],
          ],
        },
      },
      { key: 'rotation_deg', label: 'Góc xoay (°)', control: { kind: 'number', step: 0.25 } },
    ],
  },
  {
    title: 'Viền chữ',
    rows: [
      { key: 'stroke_color', label: 'Màu viền', control: { kind: 'color' } },
      {
        key: 'stroke_width_px',
        label: 'Độ dày viền (px)',
        control: { kind: 'number', step: 0.25, min: 0 },
      },
    ],
  },
  {
    title: 'Bóng đổ',
    rows: [
      { key: 'shadow_color', label: 'Màu bóng', control: { kind: 'color' } },
      { key: 'shadow_offset_x', label: 'Lệch ngang (px)', control: { kind: 'number', step: 1 } },
      { key: 'shadow_offset_y', label: 'Lệch dọc (px)', control: { kind: 'number', step: 1 } },
      {
        key: 'shadow_blur_px',
        label: 'Độ nhòe (px)',
        control: { kind: 'number', step: 0.5, min: 0 },
      },
      {
        key: 'shadow_opacity',
        label: 'Độ đậm bóng (0–1)',
        control: { kind: 'number', step: 0.05, min: 0, max: 1 },
      },
    ],
  },
];

function evidenceText(prop: TypographyProperty | undefined): string {
  if (!prop) return '';
  const evidence = prop.evidence;
  const note = typeof evidence.note === 'string' ? evidence.note : null;
  const method = typeof evidence.method === 'string' ? evidence.method : null;
  const parts = [note ?? method ?? (evidence.detected === false ? 'không phát hiện' : '')];
  if (prop.confidence !== null) parts.push(`độ tin cậy ${Math.round(prop.confidence * 100)}%`);
  return parts.filter(Boolean).join(' · ');
}

function PropertyRow(props: {
  row: Row;
  effective: TypographyProperty | undefined;
  overridden: boolean;
  disabled: boolean;
  onCommit: (value: string | number) => void;
  onReset: () => void;
}) {
  const { row, effective } = props;
  const value = effective?.value ?? null;
  const [draft, setDraft] = useState<string>(value === null ? '' : String(value));
  useEffect(() => setDraft(value === null ? '' : String(value)), [value]);
  const id = `prop-${row.key}`;

  const commitNumber = () => {
    if (draft.trim() === '' || draft === String(value)) return;
    const number = Number(draft);
    if (Number.isFinite(number)) props.onCommit(number);
  };

  return (
    <div className="grid gap-1" data-testid={id}>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium">
          {row.label}
        </label>
        {effective && (
          <span
            className={cn(
              'rounded px-1.5 py-0.5 text-[10px] font-medium',
              statusStyle[effective.status],
            )}
            title={evidenceText(effective)}
          >
            {value === null ? 'Không phát hiện' : statusLabel[effective.status]}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2">
        {row.control.kind === 'color' && (
          <input
            id={id}
            type="color"
            disabled={props.disabled}
            value={typeof value === 'string' ? value : '#000000'}
            onChange={(event) => props.onCommit(event.target.value)}
          />
        )}
        {row.control.kind === 'number' && (
          <input
            id={id}
            type="number"
            className="w-28 rounded-md border border-border px-2 py-1 text-sm"
            step={row.control.step}
            min={row.control.min}
            max={row.control.max}
            disabled={props.disabled}
            value={draft}
            placeholder="—"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commitNumber}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitNumber();
            }}
          />
        )}
        {row.control.kind === 'select' && (
          <select
            id={id}
            className="rounded-md border border-border bg-white px-2 py-1 text-sm"
            disabled={props.disabled}
            value={typeof value === 'string' ? value : ''}
            onChange={(event) => event.target.value && props.onCommit(event.target.value)}
          >
            {value === null && <option value="">—</option>}
            {row.control.options.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        )}
        {props.overridden && (
          <button
            type="button"
            className="text-xs underline"
            disabled={props.disabled}
            onClick={props.onReset}
          >
            Về ước đoán
          </button>
        )}
      </div>
    </div>
  );
}

export function TypographyPage({ projectId, assetId }: { projectId: string; assetId: string }) {
  const loadAsset = useCallback(
    (signal: AbortSignal) => getAsset(projectId, assetId, signal),
    [projectId, assetId],
  );
  const loadMasks = useCallback(
    (signal: AbortSignal) => listTextMasks(projectId, assetId, signal),
    [projectId, assetId],
  );
  const loadAnalyses = useCallback(
    (signal: AbortSignal) => listTypographyAnalyses(projectId, assetId, signal),
    [projectId, assetId],
  );
  const loadOcrRuns = useCallback(
    (signal: AbortSignal) => listOcrRuns(projectId, assetId, signal),
    [projectId, assetId],
  );
  const asset = useRequest(loadAsset);
  const masks = useRequest(loadMasks);
  const analyses = useRequest(loadAnalyses);
  const ocrRuns = useRequest(loadOcrRuns);

  const latestOcrRunId = useMemo(
    () =>
      ocrRuns.state.status === 'success'
        ? (ocrRuns.state.data.find((run) => run.status === 'succeeded')?.id ?? null)
        : null,
    [ocrRuns.state],
  );
  const loadRegions = useCallback(
    (signal: AbortSignal) =>
      latestOcrRunId ? listRegions(projectId, latestOcrRunId, signal) : Promise.resolve([]),
    [projectId, latestOcrRunId],
  );
  const regionsRequest = useRequest(loadRegions);
  const regions = useMemo(
    () => (regionsRequest.state.status === 'success' ? regionsRequest.state.data : []),
    [regionsRequest.state],
  );

  const [regionId, setRegionId] = useState<string | null>(null);
  const [maskId, setMaskId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [layout, setLayout] = useState<CompareLayout>('overlay');
  const [opacity, setOpacity] = useState(0.7);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [renderUrl, setRenderUrl] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  const maskList = useMemo(
    () =>
      masks.state.status === 'success'
        ? masks.state.data.filter((mask: TextMask) => mask.kind === 'binary')
        : [],
    [masks.state],
  );
  const visibleMasks = useMemo(
    () => (regionId ? maskList.filter((mask) => mask.text_region_id === regionId) : maskList),
    [maskList, regionId],
  );
  const selectedMask =
    visibleMasks.find((mask) => mask.id === maskId) ?? visibleMasks.at(-1) ?? null;

  const analysisList = useMemo(
    () => (analyses.state.status === 'success' ? analyses.state.data : []),
    [analyses.state],
  );
  const current: TypographyAnalysis | null =
    analysisList.find((analysis) => analysis.id === chosenId) ?? analysisList[0] ?? null;
  const active = analysisList.some((a) => a.status === 'queued' || a.status === 'running');
  const reloadAnalyses = analyses.reload;
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(reloadAnalyses, POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [active, analysisList, reloadAnalyses]);

  // The rendered comparison follows the effective typography: refetch after every change.
  const succeeded = current?.status === 'succeeded';
  const overridesKey = current ? JSON.stringify(current.overrides) : '';
  const currentId = current?.id ?? null;
  useEffect(() => {
    if (!currentId || !succeeded) {
      setRenderUrl(null);
      return;
    }
    const controller = new AbortController();
    let created: string | null = null;
    fetchRender(projectId, currentId, controller.signal).then(
      (blob) => {
        if (controller.signal.aborted) return;
        created = URL.createObjectURL(blob);
        setRenderUrl(created);
        setRenderError(null);
      },
      (failure: unknown) => {
        if (controller.signal.aborted) return;
        setRenderUrl(null);
        setRenderError(errorMessage(failure));
      },
    );
    return () => {
      controller.abort();
      if (created) URL.revokeObjectURL(created);
    };
  }, [projectId, currentId, succeeded, overridesKey]);

  function chooseRegion(id: string | null) {
    setRegionId(id);
    setMaskId(null);
    const region = regions.find((candidate) => candidate.id === id);
    if (region) setText(effectiveText(region));
  }

  async function run<T>(action: () => Promise<T>): Promise<T | null> {
    setBusy(true);
    setError(null);
    try {
      return await action();
    } catch (failure) {
      setError(errorMessage(failure));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function analyse() {
    if (!selectedMask) return;
    const started = await run(() =>
      startTypographyAnalysis(projectId, assetId, {
        mask_id: selectedMask.id,
        ...(regionId ? { text_region_id: regionId } : {}),
        text,
      }),
    );
    if (started) {
      setChosenId(started.id);
      analyses.reload();
    }
  }

  async function override(changes: Record<string, string | number | null>) {
    if (!current) return;
    const updated = await run(() => updateOverrides(projectId, current.id, changes));
    if (updated) analyses.reload();
  }

  async function confirm(confirmed: boolean) {
    if (!current) return;
    const updated = await run(() => setConfirmation(projectId, current.id, confirmed));
    if (updated) analyses.reload();
  }

  const applyCandidate = (candidate: FontCandidate) =>
    override({
      font_ref: candidate.font_ref,
      font_size_px: candidate.size_px,
      letter_spacing_px: candidate.letter_spacing_px,
    });

  const backHref = projectHref(projectId);
  if (asset.state.status === 'loading') return <LoadingMessage message="Đang tải ảnh…" />;
  if (asset.state.status === 'error') {
    return (
      <div className="grid gap-3">
        <a href={backHref} className="text-sm text-muted-foreground hover:underline">
          ← Về dự án
        </a>
        <ErrorMessage message={errorMessage(asset.state.error)} onRetry={asset.reload} />
      </div>
    );
  }
  const image = asset.state.data;
  const effective = current?.effective ?? {};
  const effectiveFontRef = effective.font_ref?.value ?? null;
  const previewText = current?.text.split('\n')[0] ?? '';
  const warnings = current?.observations.warnings ?? [];
  const overridden = (key: string) => current !== null && key in current.overrides;
  const locked = busy || !succeeded;

  return (
    <section aria-labelledby="typo-title">
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <a href={backHref} className="text-muted-foreground hover:underline">
          ← Về dự án
        </a>
        <a
          href={textMaskHref(projectId, assetId)}
          className="text-muted-foreground hover:underline"
        >
          Mặt nạ chữ
        </a>
        <a
          href={reconstructHref(projectId, assetId)}
          className="text-muted-foreground hover:underline"
        >
          Xóa chữ
        </a>
      </div>
      <h2 id="typo-title" className="mt-2 mb-2 text-xl font-semibold">
        Kiểu chữ · {image.original_filename}
      </h2>
      <p className="mb-4 text-xs text-muted-foreground">
        Mọi giá trị dưới đây là <strong>ước đoán</strong> từ ảnh. Danh sách font chỉ là xếp hạng độ
        giống hình dạng giữa các font trên máy này, không khẳng định font đã dùng. Giá trị bạn sửa
        được đánh dấu “Bạn đã xác nhận” và ước đoán gốc vẫn được giữ.
      </p>
      {error && (
        <div className="mb-3">
          <ErrorMessage message={error} />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_26rem] lg:items-start">
        <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-3 rounded-lg border border-border bg-white p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
          <h3 className="text-sm font-semibold">Ảnh gốc và chữ dựng lại</h3>
          {current?.crop && succeeded ? (
            <>
              <div role="radiogroup" aria-label="Cách so sánh" className="flex flex-wrap gap-2">
                {(
                  [
                    ['overlay', 'Chồng lớp'],
                    ['side', 'Cạnh nhau'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={layout === value}
                    className={cn(
                      buttonClass,
                      layout === value && 'border-blue-600 bg-blue-50 text-blue-900',
                    )}
                    onClick={() => setLayout(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {layout === 'overlay' && (
                <label className="grid gap-1 text-xs font-medium">
                  Độ mờ chữ dựng lại: {Math.round(opacity * 100)}%
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(opacity * 100)}
                    onChange={(event) => setOpacity(Number(event.target.value) / 100)}
                  />
                </label>
              )}
              <CropCompare
                sourceUrl={assetContentUrl(image)}
                imageSize={{ width: image.width, height: image.height }}
                crop={current.crop}
                renderUrl={renderUrl}
                renderError={renderError}
                backgroundColor={current.observations.background_color}
                layout={layout}
                opacity={opacity}
              />
              {current.observations.palette.length > 1 && (
                <p className="text-xs text-muted-foreground">
                  Màu chủ đạo trong chữ:{' '}
                  {current.observations.palette.map(([color, share]) => (
                    <span key={color} className="mr-2 inline-flex items-center gap-1">
                      <span
                        aria-hidden="true"
                        className="inline-block size-3 rounded-sm border border-border"
                        style={{ background: color }}
                      />
                      {color} ({Math.round(share * 100)}%)
                    </span>
                  ))}
                </p>
              )}
            </>
          ) : current?.status === 'failed' ? (
            <p role="alert" className="text-sm text-red-700">
              Phân tích thất bại: {current.error_message ?? 'lỗi không xác định'}
            </p>
          ) : current ? (
            <LoadingMessage message="Đang phân tích kiểu chữ…" />
          ) : (
            <p className="text-sm text-muted-foreground">
              Chưa có phân tích. Chọn một mặt nạ chữ rồi bấm Phân tích kiểu chữ.
            </p>
          )}
          {warnings.map((code) => (
            <p
              key={code}
              role="status"
              className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900"
            >
              {warningLabel[code] ?? code}
            </p>
          ))}
        </div>

        <aside
          aria-label="Bảng kiểu chữ"
          className="grid grid-cols-[minmax(0,1fr)] content-start gap-5 rounded-lg border border-border bg-white p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto"
        >
          <section aria-labelledby="source-title" className="grid gap-2">
            <h3 id="source-title" className="text-sm font-semibold">
              Vùng cần phân tích
            </h3>
            {regions.length > 0 && (
              <ul className="grid max-h-32 gap-1 overflow-auto" aria-label="Danh sách vùng chữ">
                {regions.map((region) => (
                  <li key={region.id}>
                    <button
                      type="button"
                      aria-pressed={region.id === regionId}
                      className={cn(
                        'w-full truncate rounded border border-border px-2 py-1 text-left text-sm hover:bg-muted',
                        region.id === regionId && 'border-blue-600 bg-blue-50',
                      )}
                      onClick={() => chooseRegion(region.id)}
                    >
                      {region.reading_order + 1}. {effectiveText(region) || '(trống)'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {masks.state.status === 'success' && visibleMasks.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Chưa có mặt nạ chữ cho lựa chọn này.{' '}
                <a href={textMaskHref(projectId, assetId)} className="underline">
                  Tạo mặt nạ chữ
                </a>
                .
              </p>
            ) : (
              <label className="grid gap-1 text-xs font-medium">
                Mặt nạ
                <select
                  className="rounded-md border border-border bg-white px-2 py-1.5 text-sm font-normal"
                  value={selectedMask?.id ?? ''}
                  onChange={(event) => setMaskId(event.target.value)}
                >
                  {[...visibleMasks].reverse().map((mask) => (
                    <option key={mask.id} value={mask.id}>
                      r{mask.revision} · {mask.selected_pixels.toLocaleString('vi-VN')} px ·{' '}
                      {formatDateTime(mask.created_at)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="grid gap-1 text-xs font-medium">
              Văn bản (mỗi dòng chữ trong ảnh là một dòng ở đây)
              <textarea
                className="min-h-16 rounded-md border border-border px-2 py-1 text-sm font-normal"
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </label>
            <button
              type="button"
              className={buttonClass}
              disabled={busy || !selectedMask || text.trim() === ''}
              onClick={() => void analyse()}
            >
              {busy ? 'Đang gửi…' : 'Phân tích kiểu chữ'}
            </button>
            {analysisList.length > 1 && (
              <label className="grid gap-1 text-xs font-medium">
                Các lần phân tích
                <select
                  className="rounded-md border border-border bg-white px-2 py-1.5 text-sm font-normal"
                  value={current?.id ?? ''}
                  onChange={(event) => setChosenId(event.target.value)}
                >
                  {analysisList.map((analysis) => (
                    <option key={analysis.id} value={analysis.id}>
                      {formatDateTime(analysis.created_at)} · {analysis.status} ·{' '}
                      {analysis.text.split('\n')[0]?.slice(0, 24)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </section>

          {succeeded && current && (
            <>
              <section aria-labelledby="font-title" className="grid gap-2">
                <h3 id="font-title" className="text-sm font-semibold">
                  Font gợi ý (xếp hạng độ giống)
                </h3>
                <p className="text-xs text-muted-foreground">
                  Đã so với {current.observations.fonts_considered} font chứa đủ ký tự.
                </p>
                {current.candidates.length === 0 && (
                  <p className="text-sm text-muted-foreground">Chưa có font gợi ý.</p>
                )}
                <ul className="grid gap-2" aria-label="Font gợi ý">
                  {current.candidates.map((candidate, index) => (
                    <li
                      key={candidate.font_ref}
                      className={cn(
                        'grid gap-1 rounded border border-border p-2 text-xs',
                        candidate.font_ref === effectiveFontRef && 'border-blue-600 bg-blue-50',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">
                          {index + 1}. {candidate.family} · {candidate.style}
                        </span>
                        <span title="Độ giống hình dạng chữ so với mặt nạ">
                          {Math.round(candidate.score * 100)}%
                        </span>
                      </div>
                      <img
                        src={fontPreviewUrl(candidate.font_ref, previewText)}
                        alt={`Xem trước ${candidate.family} ${candidate.style}`}
                        className="h-9 w-auto max-w-full object-contain object-left"
                      />
                      <div className="flex items-center justify-between gap-2 text-muted-foreground">
                        <span>
                          cỡ {candidate.size_px.toFixed(1)} px · nguồn: {candidate.source}
                        </span>
                        <button
                          type="button"
                          className="rounded border border-border px-2 py-0.5 text-foreground hover:bg-muted disabled:opacity-50"
                          disabled={locked}
                          onClick={() => void applyCandidate(candidate)}
                        >
                          {candidate.font_ref === effectiveFontRef ? 'Đang dùng' : 'Dùng font này'}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>

              {ROWS.map((group) => (
                <section key={group.title} className="grid gap-3" aria-label={group.title}>
                  <h3 className="text-sm font-semibold">{group.title}</h3>
                  {group.title === 'Chữ' && (
                    <p className="text-xs text-muted-foreground" data-testid="font-summary">
                      Font: {effective.font_family?.value ?? 'chưa có'}{' '}
                      {effective.font_family && (
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] font-medium',
                            statusStyle[effective.font_family.status],
                          )}
                        >
                          {statusLabel[effective.font_family.status]}
                        </span>
                      )}
                    </p>
                  )}
                  {group.rows.map((row) => (
                    <PropertyRow
                      key={`${current.id}:${row.key}`}
                      row={row}
                      effective={effective[row.key]}
                      overridden={overridden(row.key)}
                      disabled={locked}
                      onCommit={(value) => void override({ [row.key]: value })}
                      onReset={() => void override({ [row.key]: null })}
                    />
                  ))}
                </section>
              ))}

              <section aria-labelledby="confirm-title" className="grid gap-2">
                <h3 id="confirm-title" className="text-sm font-semibold">
                  Xác nhận
                </h3>
                {current.confirmed_at ? (
                  <p className="text-xs" data-testid="confirmed">
                    Bạn đã xác nhận kiểu chữ này lúc {formatDateTime(current.confirmed_at)}.
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Chưa xác nhận. Các giá trị chưa sửa vẫn là ước đoán.
                  </p>
                )}
                <button
                  type="button"
                  className={buttonClass}
                  disabled={locked}
                  onClick={() => void confirm(current.confirmed_at === null)}
                >
                  {current.confirmed_at ? 'Bỏ xác nhận' : 'Xác nhận kiểu chữ'}
                </button>
              </section>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
