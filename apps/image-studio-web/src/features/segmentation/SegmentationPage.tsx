import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ErrorMessage, LoadingMessage } from '@/components/ui/StatusMessage';
import { useRequest } from '@/hooks/use-request';
import { projectHref, reviewHref } from '@/hooks/use-hash-route';
import { assetContentUrl, getAsset } from '@/lib/api/assets';
import { apiUrl, errorMessage } from '@/lib/api/client';
import {
  generateForeground,
  getSegmentationProvider,
  listAssetMasks,
  listSegmentationRuns,
  saveMaskRevision,
  startSegmentationRun,
  type BoxPrompt,
  type Mask,
  type PointPrompt,
  type Prompts,
} from '@/lib/api/segmentation';
import type { Asset } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import { formatDateTime } from '@/lib/utils/format';
import {
  canRedo,
  canUndo,
  commitStroke,
  countSelected,
  emptyHistory,
  redo,
  renderMask,
  stampDisc,
  stampSegment,
  undo,
  type EditHistory,
  type Stroke,
} from './mask-editing';
import { encodeMaskPng, loadImagePixels, loadMaskPixels, type DecodedImage } from './mask-io';
import { SegmentationCanvas, type Tool, type ViewMode } from './SegmentationCanvas';

const POLL_INTERVAL_MS = 1500;
const emptyPrompts: Prompts = { points: [], box: null };
const buttonClass =
  'rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted disabled:opacity-50';

const maskUrl = (mask: Mask) => new URL(mask.content_url, apiUrl).href;

export function maskLabel(mask: Mask): string {
  const kind = mask.origin === 'provider' ? 'Tự động' : 'Đã chỉnh sửa';
  return `r${mask.revision} · ${kind} · ${formatDateTime(mask.created_at)}`;
}

function ToolButton(props: {
  label: string;
  tool: Tool;
  current: Tool;
  disabled?: boolean;
  onSelect: (tool: Tool) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={props.current === props.tool}
      disabled={props.disabled}
      className={cn(
        buttonClass,
        props.current === props.tool && 'border-blue-600 bg-blue-50 text-blue-900',
      )}
      onClick={() => props.onSelect(props.tool)}
    >
      {props.label}
    </button>
  );
}

export function SegmentationPage({ projectId, assetId }: { projectId: string; assetId: string }) {
  const loadAsset = useCallback(
    (signal: AbortSignal) => getAsset(projectId, assetId, signal),
    [projectId, assetId],
  );
  const loadProvider = useCallback((signal: AbortSignal) => getSegmentationProvider(signal), []);
  const loadRuns = useCallback(
    (signal: AbortSignal) => listSegmentationRuns(projectId, assetId, signal),
    [projectId, assetId],
  );
  const loadMasks = useCallback(
    (signal: AbortSignal) => listAssetMasks(projectId, assetId, signal),
    [projectId, assetId],
  );
  const asset = useRequest(loadAsset);
  const provider = useRequest(loadProvider);
  const runs = useRequest(loadRuns);
  const masks = useRequest(loadMasks);

  const [tool, setTool] = useState<Tool>('box');
  const [brushRadius, setBrushRadius] = useState(12);
  const [viewMode, setViewMode] = useState<ViewMode>('overlay');
  const [overlayOpacity, setOverlayOpacity] = useState(0.5);
  const [compareSplit, setCompareSplit] = useState(0.5);
  const [prompts, setPrompts] = useState<Prompts>(emptyPrompts);
  const [chosenMaskId, setChosenMaskId] = useState<string | null>(null);
  const [awaitedRunId, setAwaitedRunId] = useState<string | null>(null);
  const reloadedMasksFor = useRef<string | null>(null);
  const [busy, setBusy] = useState<'run' | 'save' | 'foreground' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [foreground, setForeground] = useState<Asset | null>(null);
  const [source, setSource] = useState<DecodedImage | null>(null);

  // --- mask under edit: immutable base + stroke history, live pixels mutated in place ---
  const [base, setBase] = useState<Uint8Array | null>(null);
  const [history, setHistory] = useState<EditHistory>(emptyHistory);
  const [version, setVersion] = useState(0);
  const live = useRef<Uint8Array | null>(null);
  const activeStroke = useRef<Stroke | null>(null);
  const frame = useRef<number | null>(null);

  const maskList = useMemo(
    () => (masks.state.status === 'success' ? masks.state.data : []),
    [masks.state],
  );
  const runList = useMemo(
    () => (runs.state.status === 'success' ? runs.state.data : []),
    [runs.state],
  );
  const selectedMask = maskList.find((mask) => mask.id === chosenMaskId) ?? maskList.at(-1) ?? null;
  const selectedMaskId = selectedMask?.id ?? null;
  const imageSize =
    asset.state.status === 'success'
      ? { width: asset.state.data.width, height: asset.state.data.height }
      : null;

  const scheduleRedraw = useCallback(() => {
    if (frame.current !== null) return;
    frame.current = window.requestAnimationFrame(() => {
      frame.current = null;
      setVersion((v) => v + 1);
    });
  }, []);
  useEffect(
    () => () => {
      if (frame.current !== null) window.cancelAnimationFrame(frame.current);
    },
    [],
  );

  // Load the pixels of the selected mask; it becomes the base of the edit session.
  useEffect(() => {
    if (!selectedMask) {
      setBase(null);
      live.current = null;
      return;
    }
    const controller = new AbortController();
    loadMaskPixels(maskUrl(selectedMask), controller.signal).then(
      (pixels) => {
        if (controller.signal.aborted) return;
        setBase(pixels);
        live.current = pixels.slice();
        setHistory(emptyHistory);
        setVersion((v) => v + 1);
      },
      (failure: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(failure));
      },
    );
    return () => controller.abort();
    // Reload only when another mask is selected, not on every list refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMaskId]);

  // Source pixels, needed for the transparent preview.
  const imageUrl = asset.state.status === 'success' ? assetContentUrl(asset.state.data) : null;
  useEffect(() => {
    if (!imageUrl) return;
    const controller = new AbortController();
    loadImagePixels(imageUrl, controller.signal).then(
      (pixels) => {
        if (!controller.signal.aborted) setSource(pixels);
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [imageUrl]);

  // Follow the runs: poll while one is active, then pick up the new mask.
  const hasActiveRun = runList.some((run) => run.status === 'queued' || run.status === 'running');
  const reloadRuns = runs.reload;
  const reloadMasks = masks.reload;
  useEffect(() => {
    if (!hasActiveRun) return;
    const timer = window.setTimeout(reloadRuns, POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [hasActiveRun, runList, reloadRuns]);

  useEffect(() => {
    if (!awaitedRunId) return;
    const run = runList.find((candidate) => candidate.id === awaitedRunId);
    if (run?.status === 'succeeded') {
      const created = maskList.find((mask) => mask.run_id === awaitedRunId && mask.revision === 0);
      if (created) {
        setChosenMaskId(created.id);
        setAwaitedRunId(null);
      } else if (reloadedMasksFor.current !== awaitedRunId) {
        // The mask list was fetched before the run finished: refresh it once.
        reloadedMasksFor.current = awaitedRunId;
        reloadMasks();
      } else if (masks.state.status === 'success') {
        // Refreshed and still missing: stop waiting instead of polling forever.
        setError('Lượt tách nền đã xong nhưng chưa thấy mask. Hãy tải lại trang.');
        setAwaitedRunId(null);
      }
    } else if (run?.status === 'failed') {
      setError(`Tách nền thất bại: ${run.error_message ?? 'lỗi không xác định'}`);
      setAwaitedRunId(null);
    }
  }, [awaitedRunId, runList, maskList, masks.state.status, reloadMasks]);

  // --- editing -------------------------------------------------------------------------
  const size = imageSize;
  const beginStroke = (point: [number, number]) => {
    if (!live.current || !size || (tool !== 'add' && tool !== 'subtract')) return;
    activeStroke.current = { mode: tool, radius: brushRadius, points: [point] };
    stampDisc(live.current, size, point[0], point[1], brushRadius, tool === 'add' ? 255 : 0);
    scheduleRedraw();
  };
  const moveStroke = (point: [number, number]) => {
    const stroke = activeStroke.current;
    if (!stroke || !live.current || !size) return;
    const previous = stroke.points.at(-1) ?? point;
    stroke.points.push(point);
    stampSegment(
      live.current,
      size,
      previous,
      point,
      stroke.radius,
      stroke.mode === 'add' ? 255 : 0,
    );
    scheduleRedraw();
  };
  const endStroke = () => {
    const stroke = activeStroke.current;
    activeStroke.current = null;
    if (stroke) setHistory((current) => commitStroke(current, stroke));
  };
  const applyHistory = useCallback(
    (next: EditHistory) => {
      if (!base || !size) return;
      setHistory(next);
      live.current = renderMask(base, size, next.strokes);
      setVersion((v) => v + 1);
    },
    [base, size],
  );
  const undoEdit = useCallback(() => applyHistory(undo(history)), [applyHistory, history]);
  const redoEdit = useCallback(() => applyHistory(redo(history)), [applyHistory, history]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        undoEdit();
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        redoEdit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undoEdit, redoEdit]);

  // --- actions -------------------------------------------------------------------------
  const info = provider.state.status === 'success' ? provider.state.data : null;
  const canBox = info?.capabilities.supports_box_prompt ?? false;
  const canPoints = info?.capabilities.supports_point_prompts ?? false;
  const hasPrompts = prompts.box !== null || prompts.points.length > 0;
  const dirty = history.strokes.length > 0;

  async function runSegmentation() {
    setBusy('run');
    setError(null);
    try {
      const run = await startSegmentationRun(projectId, assetId, prompts);
      setAwaitedRunId(run.id);
      runs.reload();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  }

  async function saveRevision() {
    if (!selectedMask || !live.current || !size) return;
    setBusy('save');
    setError(null);
    try {
      const png = await encodeMaskPng(live.current, size.width, size.height);
      const revision = await saveMaskRevision(projectId, selectedMask.id, png);
      setChosenMaskId(revision.id);
      masks.reload();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  }

  async function makeForeground() {
    if (!selectedMask) return;
    setBusy('foreground');
    setError(null);
    try {
      setForeground(await generateForeground(projectId, selectedMask.id));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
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
  const selectedPixels = live.current && version >= 0 ? countSelected(live.current) : null;
  const latestRun = runList[0] ?? null;

  return (
    <section aria-labelledby="segment-title">
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <a href={backHref} className="text-muted-foreground hover:underline">
          ← Về dự án
        </a>
        <a href={reviewHref(projectId, assetId)} className="text-muted-foreground hover:underline">
          Rà soát OCR
        </a>
      </div>
      <h2 id="segment-title" className="mt-2 mb-4 text-xl font-semibold">
        Tách nền · {image.original_filename}
      </h2>
      {error && (
        <div className="mb-3">
          <ErrorMessage message={error} />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_24rem] lg:items-start">
        <div className="h-[70vh] min-h-96 overflow-hidden rounded-lg border border-border bg-white lg:sticky lg:top-4">
          <SegmentationCanvas
            imageUrl={assetContentUrl(image)}
            imageSize={{ width: image.width, height: image.height }}
            source={source}
            mask={live.current}
            maskVersion={version}
            viewMode={viewMode}
            overlayOpacity={overlayOpacity}
            compareSplit={compareSplit}
            tool={tool}
            brushRadius={brushRadius}
            prompts={prompts}
            onBoxChange={(box: BoxPrompt | null) => setPrompts((p) => ({ ...p, box }))}
            onPointAdd={(point: PointPrompt) =>
              setPrompts((p) => ({ ...p, points: [...p.points, point] }))
            }
            onStrokeStart={beginStroke}
            onStrokeMove={moveStroke}
            onStrokeEnd={endStroke}
          />
        </div>

        <aside
          aria-label="Công cụ tách nền"
          className="grid grid-cols-[minmax(0,1fr)] content-start gap-5 rounded-lg border border-border bg-white p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto"
        >
          {info && !info.ready && (
            <p
              role="status"
              className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900"
            >
              {info.installed
                ? 'Lần tách nền đầu tiên sẽ tải mô hình (khoảng 45 MB) nên cần kết nối mạng và lâu hơn bình thường.'
                : "Engine tách nền chưa được cài. Chạy pip install -e '.[sam]' trong apps/image-studio-api rồi khởi động lại API."}
            </p>
          )}

          <section aria-labelledby="tools-title" className="grid gap-2">
            <h3 id="tools-title" className="text-sm font-semibold">
              Công cụ
            </h3>
            <div className="flex flex-wrap gap-2">
              <ToolButton label="Di chuyển" tool="pan" current={tool} onSelect={setTool} />
              <ToolButton
                label="Hộp bao"
                tool="box"
                current={tool}
                disabled={!canBox}
                onSelect={setTool}
              />
              <ToolButton
                label="Điểm nền trước"
                tool="fg"
                current={tool}
                disabled={!canPoints}
                onSelect={setTool}
              />
              <ToolButton
                label="Điểm nền sau"
                tool="bg"
                current={tool}
                disabled={!canPoints}
                onSelect={setTool}
              />
              <ToolButton
                label="Cọ thêm"
                tool="add"
                current={tool}
                disabled={!base}
                onSelect={setTool}
              />
              <ToolButton
                label="Cọ bớt"
                tool="subtract"
                current={tool}
                disabled={!base}
                onSelect={setTool}
              />
            </div>
            <label className="grid gap-1 text-xs font-medium">
              Cỡ cọ: {brushRadius * 2} px
              <input
                type="range"
                min={1}
                max={100}
                value={brushRadius}
                onChange={(event) => setBrushRadius(Number(event.target.value))}
              />
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                className={buttonClass}
                disabled={!canUndo(history)}
                onClick={undoEdit}
              >
                Hoàn tác
              </button>
              <button
                type="button"
                className={buttonClass}
                disabled={!canRedo(history)}
                onClick={redoEdit}
              >
                Làm lại
              </button>
            </div>
          </section>

          <section aria-labelledby="run-title" className="grid gap-2">
            <h3 id="run-title" className="text-sm font-semibold">
              Tách nền tự động
            </h3>
            <p className="text-xs text-muted-foreground" data-testid="prompt-summary">
              {prompts.box ? 'Có 1 hộp bao' : 'Chưa có hộp bao'} · {prompts.points.length} điểm
              {info?.capabilities.requires_prompt ? ' (cần ít nhất một prompt)' : ''}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={buttonClass}
                disabled={
                  busy !== null ||
                  awaitedRunId !== null ||
                  (info?.capabilities.requires_prompt === true && !hasPrompts)
                }
                onClick={() => void runSegmentation()}
              >
                {busy === 'run' || awaitedRunId ? 'Đang tách nền…' : 'Chạy tách nền'}
              </button>
              <button
                type="button"
                className={buttonClass}
                disabled={prompts.points.length === 0}
                onClick={() => setPrompts((p) => ({ ...p, points: p.points.slice(0, -1) }))}
              >
                Bỏ điểm cuối
              </button>
              <button
                type="button"
                className={buttonClass}
                disabled={!hasPrompts}
                onClick={() => setPrompts(emptyPrompts)}
              >
                Xóa prompt
              </button>
            </div>
            {latestRun?.status === 'failed' && awaitedRunId === null && (
              <p
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-800"
              >
                Lượt gần nhất thất bại: {latestRun.error_message ?? 'lỗi không xác định'}
              </p>
            )}
          </section>

          <section aria-labelledby="mask-title" className="grid gap-2">
            <h3 id="mask-title" className="text-sm font-semibold">
              Mask
            </h3>
            {masks.state.status === 'loading' && <LoadingMessage message="Đang tải mask…" />}
            {masks.state.status === 'error' && (
              <ErrorMessage message={errorMessage(masks.state.error)} onRetry={masks.reload} />
            )}
            {masks.state.status === 'success' &&
              (maskList.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Chưa có mask. Vẽ hộp bao hoặc chấm điểm rồi bấm Chạy tách nền.
                </p>
              ) : (
                <label className="grid gap-1 text-xs font-medium">
                  Chọn mask (kể cả các lượt trước)
                  <select
                    className="rounded-md border border-border bg-white px-2 py-1.5 text-sm font-normal"
                    value={selectedMaskId ?? ''}
                    onChange={(event) => {
                      setChosenMaskId(event.target.value);
                      setForeground(null);
                    }}
                  >
                    {[...maskList].reverse().map((mask) => (
                      <option key={mask.id} value={mask.id}>
                        {maskLabel(mask)}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            {selectedPixels !== null && selectedMask && (
              <p className="text-xs text-muted-foreground">
                Vùng chọn: {((selectedPixels / (image.width * image.height)) * 100).toFixed(1)}% ảnh
                {dirty ? ' · chưa lưu' : ''}
                {selectedMask.score !== null && selectedMask.origin === 'provider'
                  ? ` · điểm dự đoán ${selectedMask.score.toFixed(2)}`
                  : ''}
              </p>
            )}
            <button
              type="button"
              className={buttonClass}
              disabled={busy !== null || !dirty || !selectedMask}
              onClick={() => void saveRevision()}
            >
              {busy === 'save' ? 'Đang lưu…' : 'Lưu thành phiên bản mới'}
            </button>
          </section>

          <section aria-labelledby="view-title" className="grid gap-2">
            <h3 id="view-title" className="text-sm font-semibold">
              Hiển thị
            </h3>
            <div role="radiogroup" aria-label="Chế độ hiển thị" className="flex flex-wrap gap-2">
              {(
                [
                  ['overlay', 'Phủ mask'],
                  ['cutout', 'Nền trong suốt'],
                  ['compare', 'Trước / sau'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={viewMode === mode}
                  className={cn(
                    buttonClass,
                    viewMode === mode && 'border-blue-600 bg-blue-50 text-blue-900',
                  )}
                  onClick={() => setViewMode(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
            {viewMode === 'overlay' && (
              <label className="grid gap-1 text-xs font-medium">
                Độ mờ lớp phủ: {Math.round(overlayOpacity * 100)}%
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(overlayOpacity * 100)}
                  onChange={(event) => setOverlayOpacity(Number(event.target.value) / 100)}
                />
              </label>
            )}
            {viewMode === 'compare' && (
              <label className="grid gap-1 text-xs font-medium">
                Vị trí đường chia: {Math.round(compareSplit * 100)}%
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(compareSplit * 100)}
                  onChange={(event) => setCompareSplit(Number(event.target.value) / 100)}
                />
              </label>
            )}
          </section>

          <section aria-labelledby="export-title" className="grid gap-2">
            <h3 id="export-title" className="text-sm font-semibold">
              Ảnh nền trong suốt
            </h3>
            <button
              type="button"
              className={buttonClass}
              disabled={busy !== null || !selectedMask || dirty}
              onClick={() => void makeForeground()}
            >
              {busy === 'foreground' ? 'Đang tạo…' : 'Tạo ảnh nền trong suốt'}
            </button>
            {dirty && (
              <p className="text-xs text-muted-foreground">Lưu phiên bản mask trước khi tạo ảnh.</p>
            )}
            {foreground && (
              <p className="text-sm">
                <a
                  href={assetContentUrl(foreground)}
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                >
                  {foreground.original_filename}
                </a>{' '}
                ({foreground.width} × {foreground.height} px)
              </p>
            )}
          </section>
        </aside>
      </div>
    </section>
  );
}
