import { useCallback, useEffect, useMemo, useState } from 'react';
import { ErrorMessage, LoadingMessage } from '@/components/ui/StatusMessage';
import { useRequest } from '@/hooks/use-request';
import { projectHref, textMaskHref } from '@/hooks/use-hash-route';
import { assetContentUrl, getAsset } from '@/lib/api/assets';
import { apiUrl, errorMessage } from '@/lib/api/client';
import { listOcrRuns, listRegions, type BoundingBox } from '@/lib/api/ocr';
import {
  compareReconstructions,
  defaultConfig,
  listReconstructionProviders,
  listReconstructionRuns,
  startReconstruction,
  type ReconstructionConfig,
  type ReconstructionProvider,
  type ReconstructionRun,
} from '@/lib/api/reconstruction';
import { listTextMasks, type TextMask } from '@/lib/api/text-masks';
import { cn } from '@/lib/utils';
import { formatDateTime } from '@/lib/utils/format';
import { effectiveText } from '../ocr/regions';
import { CompareCanvas, type CompareMode } from './CompareCanvas';

const POLL_INTERVAL_MS = 1500;
const buttonClass =
  'rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted disabled:opacity-50';

export const methodLabel: Record<string, string> = {
  telea: 'OpenCV Telea (nhanh, hợp nền phẳng)',
  navier_stokes: 'OpenCV Navier-Stokes (nhanh, hợp nền chuyển sắc)',
  shiftmap: 'Patch-based ShiftMap (họa tiết lặp, đường kẻ)',
  fsr_fast: 'Patch-based FSR (vá theo mảng, tương đối nhanh)',
  lama: 'LaMa AI (nền phức tạp, chậm trên CPU)',
};
const shortMethod = (run: { method: string }) =>
  methodLabel[run.method]?.split(' (')[0] ?? run.method;

const statusLabel: Record<ReconstructionRun['status'], string> = {
  queued: 'Đang chờ',
  running: 'Đang xử lý',
  succeeded: 'Xong',
  failed: 'Thất bại',
};

function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="grid gap-1 text-xs font-medium">
      {props.label}: {props.value}
      {props.unit ?? ''}
      <input
        type="range"
        min={props.min}
        max={props.max}
        value={props.value}
        onChange={(event) => props.onChange(Number(event.target.value))}
      />
    </label>
  );
}

type Pending = { kind: 'single' } | { kind: 'compare' } | null;

export function ReconstructionPage({ projectId, assetId }: { projectId: string; assetId: string }) {
  const loadAsset = useCallback(
    (signal: AbortSignal) => getAsset(projectId, assetId, signal),
    [projectId, assetId],
  );
  const loadMasks = useCallback(
    (signal: AbortSignal) => listTextMasks(projectId, assetId, signal),
    [projectId, assetId],
  );
  const loadRuns = useCallback(
    (signal: AbortSignal) => listReconstructionRuns(projectId, assetId, signal),
    [projectId, assetId],
  );
  const loadProviders = useCallback(
    (signal: AbortSignal) => listReconstructionProviders(signal),
    [],
  );
  const loadOcrRuns = useCallback(
    (signal: AbortSignal) => listOcrRuns(projectId, assetId, signal),
    [projectId, assetId],
  );
  const asset = useRequest(loadAsset);
  const masks = useRequest(loadMasks);
  const runs = useRequest(loadRuns);
  const providers = useRequest(loadProviders);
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
  const regionText = useMemo(() => {
    const map = new Map<string, string>();
    if (regionsRequest.state.status === 'success') {
      for (const region of regionsRequest.state.data) map.set(region.id, effectiveText(region));
    }
    return map;
  }, [regionsRequest.state]);

  const [selectedMaskIds, setSelectedMaskIds] = useState<string[]>([]);
  const [config, setConfig] = useState<ReconstructionConfig>(defaultConfig);
  const [pending, setPending] = useState<Pending>(null);
  const [chosenRunId, setChosenRunId] = useState<string | null>(null);
  const [mode, setMode] = useState<CompareMode>('split');
  const [split, setSplit] = useState(0.5);
  const [showRegion, setShowRegion] = useState(true);
  const [focus, setFocus] = useState<{ box: BoundingBox; nonce: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const maskList = useMemo(
    () =>
      masks.state.status === 'success'
        ? masks.state.data.filter((mask) => mask.kind === 'binary')
        : [],
    [masks.state],
  );
  const runList = useMemo(
    () => (runs.state.status === 'success' ? runs.state.data : []),
    [runs.state],
  );
  const providerList = useMemo<ReconstructionProvider[]>(
    () => (providers.state.status === 'success' ? providers.state.data : []),
    [providers.state],
  );
  const currentProvider = providerList.find((provider) => provider.name === config.provider);
  const hasActiveRun = runList.some((run) => run.status === 'queued' || run.status === 'running');
  const reloadRuns = runs.reload;
  useEffect(() => {
    if (!hasActiveRun) return;
    const timer = window.setTimeout(reloadRuns, POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [hasActiveRun, runList, reloadRuns]);

  const selectedRun =
    runList.find((run) => run.id === chosenRunId) ??
    runList.find((run) => run.status === 'succeeded') ??
    null;

  const maskLabel = (mask: TextMask) => {
    const text = mask.text_region_id ? regionText.get(mask.text_region_id) : null;
    const where = text ? `“${text}”` : mask.text_region_id ? 'vùng OCR' : 'vùng tùy chọn';
    return `${where} · r${mask.revision} · ${mask.selected_pixels.toLocaleString('vi-VN')} px · ${formatDateTime(mask.created_at)}`;
  };

  function toggleMask(id: string) {
    setSelectedMaskIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }

  const options = providerList.flatMap((provider) =>
    provider.methods.map((method) => ({ provider, method })),
  );
  const compareConfigs = (): ReconstructionConfig[] =>
    options
      .filter(({ provider }) => provider.installed && provider.ready)
      .map(({ provider, method }) => ({ ...config, provider: provider.name, method }));

  async function confirm() {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      if (pending.kind === 'single') {
        const run = await startReconstruction(projectId, assetId, selectedMaskIds, config);
        setChosenRunId(run.id);
      } else {
        const started = await compareReconstructions(
          projectId,
          assetId,
          selectedMaskIds,
          compareConfigs(),
        );
        setChosenRunId(started[0]?.id ?? null);
      }
      setPending(null);
      runs.reload();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  function selectRun(run: ReconstructionRun) {
    setChosenRunId(run.id);
    if (run.effective_region) {
      setFocus((current) => ({ box: run.effective_region!, nonce: (current?.nonce ?? 0) + 1 }));
    }
  }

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
  const canStart = selectedMaskIds.length > 0 && !busy && pending === null;
  const lamaNotReady =
    config.provider === 'lama' && currentProvider !== undefined && !currentProvider.ready;
  const compareCount = compareConfigs().length;

  return (
    <section aria-labelledby="recon-title">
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
      </div>
      <h2 id="recon-title" className="mt-2 mb-2 text-xl font-semibold">
        Xóa chữ · {image.original_filename}
      </h2>
      <p className="mb-4 text-xs text-muted-foreground">
        Phần nền bị chữ che là <strong>ước đoán</strong>, không phải dữ liệu thật. Ảnh gốc không bị
        thay đổi; mỗi lần xử lý tạo một ảnh kết quả mới.
      </p>
      {error && (
        <div className="mb-3">
          <ErrorMessage message={error} />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_24rem] lg:items-start">
        <div className="h-[70vh] min-h-96 overflow-hidden rounded-lg border border-border bg-white lg:sticky lg:top-4">
          <CompareCanvas
            beforeUrl={assetContentUrl(image)}
            afterUrl={selectedRun?.result_url ? new URL(selectedRun.result_url, apiUrl).href : null}
            imageSize={{ width: image.width, height: image.height }}
            mode={mode}
            split={split}
            region={selectedRun?.effective_region ?? null}
            showRegion={showRegion}
            focus={focus}
          />
        </div>

        <aside
          aria-label="Công cụ xóa chữ"
          className="grid grid-cols-[minmax(0,1fr)] content-start gap-5 rounded-lg border border-border bg-white p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto"
        >
          <section aria-labelledby="mask-title" className="grid gap-2">
            <h3 id="mask-title" className="text-sm font-semibold">
              Mặt nạ cần xóa
            </h3>
            {masks.state.status === 'loading' && <LoadingMessage message="Đang tải mask…" />}
            {masks.state.status === 'error' && (
              <ErrorMessage message={errorMessage(masks.state.error)} onRetry={masks.reload} />
            )}
            {masks.state.status === 'success' &&
              (maskList.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Chưa có mặt nạ chữ.{' '}
                  <a href={textMaskHref(projectId, assetId)} className="underline">
                    Tạo mặt nạ chữ
                  </a>{' '}
                  trước.
                </p>
              ) : (
                <ul
                  className="grid max-h-44 gap-1 overflow-auto text-xs"
                  aria-label="Chọn mặt nạ để xóa"
                >
                  {maskList.map((mask) => (
                    <li key={mask.id}>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selectedMaskIds.includes(mask.id)}
                          onChange={() => toggleMask(mask.id)}
                        />
                        {maskLabel(mask)}
                      </label>
                    </li>
                  ))}
                </ul>
              ))}
            <p className="text-xs text-muted-foreground" data-testid="mask-count">
              Đã chọn {selectedMaskIds.length} mặt nạ (gộp lại nếu chọn nhiều).
            </p>
          </section>

          <section aria-labelledby="method-title" className="grid gap-2">
            <h3 id="method-title" className="text-sm font-semibold">
              Phương pháp dựng nền
            </h3>
            {providers.state.status === 'error' && (
              <ErrorMessage
                message={errorMessage(providers.state.error)}
                onRetry={providers.reload}
              />
            )}
            <label className="grid gap-1 text-xs font-medium">
              Phương pháp
              <select
                className="rounded-md border border-border bg-white px-2 py-1.5 text-sm font-normal"
                value={`${config.provider}:${config.method}`}
                onChange={(event) => {
                  const [provider, method] = event.target.value.split(':');
                  setConfig((c) => ({
                    ...c,
                    provider: provider ?? c.provider,
                    method: method ?? c.method,
                  }));
                }}
              >
                {options.map(({ provider, method }) => (
                  <option
                    key={`${provider.name}:${method}`}
                    value={`${provider.name}:${method}`}
                    disabled={!provider.installed}
                  >
                    {methodLabel[method] ?? method}
                    {provider.installed ? '' : ' — chưa cài'}
                  </option>
                ))}
              </select>
            </label>
            {currentProvider && !currentProvider.installed && (
              <p
                role="status"
                className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900"
              >
                Engine này chưa được cài. Chạy pip install -e &apos;.[sam]&apos; trong
                apps/image-studio-api rồi khởi động lại API.
              </p>
            )}
            {lamaNotReady && currentProvider?.installed && (
              <p
                role="status"
                className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900"
              >
                Lần chạy LaMa đầu tiên sẽ tải mô hình (khoảng 208 MB) nên cần mạng và lâu hơn.
              </p>
            )}
            {(config.method === 'telea' || config.method === 'navier_stokes') && (
              <Slider
                label="Bán kính vá"
                value={config.inpaint_radius}
                min={1}
                max={20}
                unit=" px"
                onChange={(value) => setConfig((c) => ({ ...c, inpaint_radius: value }))}
              />
            )}
            <Slider
              label="Nở mặt nạ"
              value={config.mask_expand_px}
              min={0}
              max={20}
              unit=" px"
              onChange={(value) => setConfig((c) => ({ ...c, mask_expand_px: value }))}
            />
            <Slider
              label="Vùng ngữ cảnh quanh mặt nạ"
              value={config.region_padding_px}
              min={0}
              max={200}
              unit=" px"
              onChange={(value) => setConfig((c) => ({ ...c, region_padding_px: value }))}
            />
            <Slider
              label="Làm mềm viền ghép"
              value={config.feather_px}
              min={0}
              max={10}
              unit=" px"
              onChange={(value) => setConfig((c) => ({ ...c, feather_px: value }))}
            />
          </section>

          <section aria-labelledby="run-title" className="grid gap-2">
            <h3 id="run-title" className="text-sm font-semibold">
              Thực hiện
            </h3>
            {pending === null ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={buttonClass}
                  disabled={!canStart}
                  onClick={() => setPending({ kind: 'single' })}
                >
                  Xóa chữ…
                </button>
                <button
                  type="button"
                  className={buttonClass}
                  disabled={!canStart || compareCount < 2}
                  onClick={() => setPending({ kind: 'compare' })}
                >
                  So sánh {compareCount} phương pháp…
                </button>
              </div>
            ) : (
              <div
                role="alertdialog"
                aria-label="Xác nhận xóa chữ"
                className="grid gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
              >
                <p>
                  {pending.kind === 'single'
                    ? `Xóa chữ dưới ${selectedMaskIds.length} mặt nạ bằng “${methodLabel[config.method] ?? config.method}”?`
                    : `Chạy ${compareCount} phương pháp trên ${selectedMaskIds.length} mặt nạ để so sánh?`}{' '}
                  Ảnh gốc được giữ nguyên, kết quả lưu thành ảnh mới.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={busy}
                    onClick={() => void confirm()}
                  >
                    {busy ? 'Đang gửi…' : 'Xác nhận'}
                  </button>
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={busy}
                    onClick={() => setPending(null)}
                  >
                    Hủy
                  </button>
                </div>
              </div>
            )}
            {selectedMaskIds.length === 0 && (
              <p className="text-xs text-muted-foreground">Chọn ít nhất một mặt nạ.</p>
            )}
          </section>

          <section aria-labelledby="history-title" className="grid gap-2">
            <h3 id="history-title" className="text-sm font-semibold">
              Lịch sử và kết quả
            </h3>
            {runs.state.status === 'error' && (
              <ErrorMessage message={errorMessage(runs.state.error)} onRetry={runs.reload} />
            )}
            {runs.state.status === 'success' && runList.length === 0 && (
              <p className="text-sm text-muted-foreground">Chưa có lượt xử lý nào.</p>
            )}
            {hasActiveRun && (
              <p role="status" className="text-xs text-muted-foreground">
                Đang xử lý… {runList.filter((r) => r.status === 'succeeded').length}/
                {runList.length} xong
              </p>
            )}
            <ul className="grid max-h-60 gap-1 overflow-auto" aria-label="Các lượt xử lý">
              {runList.map((run) => (
                <li key={run.id}>
                  <label
                    className={cn(
                      'flex cursor-pointer items-start gap-2 rounded border border-border p-2 text-xs',
                      run.id === selectedRun?.id && 'border-blue-600 bg-blue-50',
                    )}
                  >
                    <input
                      type="radio"
                      name="result"
                      checked={run.id === selectedRun?.id}
                      disabled={run.status !== 'succeeded'}
                      onChange={() => selectRun(run)}
                    />
                    <span className="grid gap-0.5">
                      <span className="font-medium">
                        {shortMethod(run)} · {statusLabel[run.status]}
                        {run.duration_ms !== null && run.status !== 'queued'
                          ? ` · ${(run.duration_ms / 1000).toFixed(1)} s`
                          : ''}
                      </span>
                      <span className="text-muted-foreground">
                        {formatDateTime(run.created_at)} · {run.mask_asset_ids.length} mặt nạ
                        {run.group_id ? ' · so sánh' : ''}
                      </span>
                      {run.status === 'failed' && (
                        <span role="alert" className="text-red-700">
                          {run.error_message ?? 'Lỗi không xác định'}
                        </span>
                      )}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="view-title" className="grid gap-2">
            <h3 id="view-title" className="text-sm font-semibold">
              So sánh với ảnh gốc
            </h3>
            <div role="radiogroup" aria-label="Chế độ xem" className="flex flex-wrap gap-2">
              {(
                [
                  ['split', 'Chia đôi'],
                  ['before', 'Trước'],
                  ['after', 'Sau'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={mode === value}
                  className={cn(
                    buttonClass,
                    mode === value && 'border-blue-600 bg-blue-50 text-blue-900',
                  )}
                  onClick={() => setMode(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            {mode === 'split' && (
              <Slider
                label="Vị trí đường chia"
                value={Math.round(split * 100)}
                min={0}
                max={100}
                unit="%"
                onChange={(value) => setSplit(value / 100)}
              />
            )}
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={showRegion}
                onChange={(event) => setShowRegion(event.target.checked)}
              />
              Viền vùng engine xử lý
            </label>
            <button
              type="button"
              className={buttonClass}
              disabled={!selectedRun?.effective_region}
              onClick={() =>
                selectedRun?.effective_region &&
                setFocus((current) => ({
                  box: selectedRun.effective_region!,
                  nonce: (current?.nonce ?? 0) + 1,
                }))
              }
            >
              Phóng vào vùng xử lý
            </button>
            {selectedRun && (
              <p className="text-xs text-muted-foreground" data-testid="result-summary">
                {shortMethod(selectedRun)} · đã thay{' '}
                {selectedRun.masked_pixels?.toLocaleString('vi-VN')} px · vùng xử lý{' '}
                {selectedRun.effective_region?.width}×{selectedRun.effective_region?.height}
                {selectedRun.diagnostics.downscaled === true
                  ? ' · vùng lớn nên LaMa xử lý ở độ phân giải thấp hơn'
                  : ''}
              </p>
            )}
          </section>
        </aside>
      </div>
    </section>
  );
}
