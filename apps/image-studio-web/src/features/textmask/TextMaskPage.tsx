import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ErrorMessage, LoadingMessage } from '@/components/ui/StatusMessage';
import { useRequest } from '@/hooks/use-request';
import { projectHref, reviewHref } from '@/hooks/use-hash-route';
import { assetContentUrl, getAsset } from '@/lib/api/assets';
import { apiUrl, errorMessage } from '@/lib/api/client';
import { listOcrRuns, listRegions, type BoundingBox, type TextRegion } from '@/lib/api/ocr';
import {
  combineTextMasks,
  createSoftMask,
  generateTextMask,
  listTextMasks,
  noRefinement,
  refineTextMask,
  saveTextMaskRevision,
  type ExtractionMethod,
  type RefineParams,
  type TextMask,
} from '@/lib/api/text-masks';
import { cn } from '@/lib/utils';
import { formatDateTime } from '@/lib/utils/format';
import { effectiveBox, effectivePolygon, effectiveText } from '../ocr/regions';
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
} from '../segmentation/mask-editing';
import { encodeMaskPng, loadMaskPixels } from '../segmentation/mask-io';
import { TextMaskCanvas, type TextTool, type TextViewMode } from './TextMaskCanvas';

const buttonClass =
  'rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted disabled:opacity-50';

const maskUrl = (mask: TextMask) => new URL(mask.content_url, apiUrl).href;

const operationLabel: Record<TextMask['operation'], string> = {
  generate: 'Tạo tự động',
  refine: 'Tinh chỉnh',
  edit: 'Chỉnh tay',
  combine: 'Gộp',
  soften: 'Mask mềm',
};

const methodLabel: Record<ExtractionMethod, string> = {
  local_contrast: 'Theo nền cục bộ (khuyên dùng, chịu được nền chuyển sắc)',
  color_distance: 'Khoảng cách màu (nền đơn sắc)',
  adaptive_threshold: 'Ngưỡng thích nghi (ảnh xám, tương phản thấp)',
};

const warningLabel: Record<string, string> = {
  low_contrast:
    'Tương phản quá thấp nên không tìm thấy điểm ảnh chữ. Thử phương pháp khác, bật ngưỡng thấp hoặc dùng cọ.',
  no_text_pixels_found: 'Mask đang trống: chưa có điểm ảnh nào được chọn.',
};

export function maskLabel(mask: TextMask): string {
  const origin = mask.origin === 'user_edit' ? ' · đã sửa tay' : '';
  return `r${mask.revision} · ${operationLabel[mask.operation]}${origin} · ${formatDateTime(mask.created_at)}`;
}

function ToolButton(props: {
  label: string;
  tool: TextTool;
  current: TextTool;
  disabled?: boolean;
  onSelect: (tool: TextTool) => void;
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

export function TextMaskPage({ projectId, assetId }: { projectId: string; assetId: string }) {
  const loadAsset = useCallback(
    (signal: AbortSignal) => getAsset(projectId, assetId, signal),
    [projectId, assetId],
  );
  const loadRuns = useCallback(
    (signal: AbortSignal) => listOcrRuns(projectId, assetId, signal),
    [projectId, assetId],
  );
  const loadMasks = useCallback(
    (signal: AbortSignal) => listTextMasks(projectId, assetId, signal),
    [projectId, assetId],
  );
  const asset = useRequest(loadAsset);
  const runs = useRequest(loadRuns);
  const masks = useRequest(loadMasks);

  const latestRunId = useMemo(() => {
    if (runs.state.status !== 'success') return null;
    return runs.state.data.find((run) => run.status === 'succeeded')?.id ?? null;
  }, [runs.state]);
  const loadRegions = useCallback(
    (signal: AbortSignal) =>
      latestRunId ? listRegions(projectId, latestRunId, signal) : Promise.resolve([]),
    [projectId, latestRunId],
  );
  const regionsRequest = useRequest(loadRegions);
  const regions = useMemo<TextRegion[]>(
    () => (regionsRequest.state.status === 'success' ? regionsRequest.state.data : []),
    [regionsRequest.state],
  );

  const [tool, setTool] = useState<TextTool>('pan');
  const [brushRadius, setBrushRadius] = useState(3);
  const [viewMode, setViewMode] = useState<TextViewMode>('overlay');
  const [overlayOpacity, setOverlayOpacity] = useState(0.6);
  const [compareSplit, setCompareSplit] = useState(0.5);
  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null);
  const [customRegion, setCustomRegion] = useState<BoundingBox | null>(null);
  const [focus, setFocus] = useState<{ box: BoundingBox; nonce: number } | null>(null);
  const [chosenMaskId, setChosenMaskId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // extraction and refinement settings
  const [method, setMethod] = useState<ExtractionMethod>('local_contrast');
  const [padding, setPadding] = useState(2);
  const [lowThreshold, setLowThreshold] = useState(false);
  const [refine, setRefine] = useState<RefineParams>(noRefinement);
  const [feather, setFeather] = useState(2);
  const [combineIds, setCombineIds] = useState<string[]>([]);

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
  const binaryMasks = useMemo(() => maskList.filter((mask) => mask.kind === 'binary'), [maskList]);
  const softMasks = useMemo(() => maskList.filter((mask) => mask.kind === 'soft'), [maskList]);
  const visibleMasks = useMemo(
    () =>
      selectedRegionId
        ? binaryMasks.filter((mask) => mask.text_region_id === selectedRegionId)
        : binaryMasks,
    [binaryMasks, selectedRegionId],
  );
  const selectedMask =
    visibleMasks.find((mask) => mask.id === chosenMaskId) ?? visibleMasks.at(-1) ?? null;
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
  const dirty = history.strokes.length > 0;
  const selectedRegion = regions.find((region) => region.id === selectedRegionId) ?? null;
  const canGenerate = selectedRegion !== null || customRegion !== null;

  async function perform<T extends TextMask>(name: string, action: () => Promise<T>) {
    setBusy(name);
    setError(null);
    try {
      const created = await action();
      masks.reload();
      return created;
    } catch (failure) {
      setError(errorMessage(failure));
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function generate() {
    const params = {
      method,
      padding_px: padding,
      threshold: lowThreshold ? 15 : null,
      refine: noRefinement,
    };
    const created = await perform('generate', () =>
      selectedRegion
        ? generateTextMask(projectId, assetId, { text_region_id: selectedRegion.id, params })
        : generateTextMask(projectId, assetId, {
            custom_region: { bounding_box: customRegion! },
            params,
          }),
    );
    if (created) selectMask(created);
  }

  function selectMask(mask: TextMask) {
    // A mask of another region (or a custom one) is shown with that region's filter lifted.
    if (mask.text_region_id !== selectedRegionId) setSelectedRegionId(mask.text_region_id);
    setChosenMaskId(mask.id);
  }

  async function applyRefinement() {
    if (!selectedMask) return;
    const created = await perform('refine', () =>
      refineTextMask(projectId, selectedMask.id, refine),
    );
    if (created) selectMask(created);
  }

  async function saveRevision() {
    if (!selectedMask || !live.current || !size) return;
    const pixels = live.current;
    const created = await perform('save', async () =>
      saveTextMaskRevision(
        projectId,
        selectedMask.id,
        await encodeMaskPng(pixels, size.width, size.height),
      ),
    );
    if (created) selectMask(created);
  }

  async function combine() {
    const created = await perform('combine', () =>
      combineTextMasks(projectId, assetId, combineIds),
    );
    if (created) {
      setCombineIds([]);
      selectMask(created);
    }
  }

  async function makeSoft() {
    if (!selectedMask) return;
    await perform('soft', () => createSoftMask(projectId, selectedMask.id, feather));
  }

  function resetToGenerated() {
    if (!selectedMask) return;
    if (selectedMask.root_mask_id === selectedMask.id) {
      applyHistory(emptyHistory); // already the generated mask: drop the unsaved strokes
    } else if (binaryMasks.some((mask) => mask.id === selectedMask.root_mask_id)) {
      setChosenMaskId(selectedMask.root_mask_id);
    }
  }

  function chooseRegion(id: string | null) {
    setSelectedRegionId(id);
    setChosenMaskId(null);
    const region = regions.find((candidate) => candidate.id === id);
    if (region)
      setFocus((current) => ({ box: effectiveBox(region), nonce: (current?.nonce ?? 0) + 1 }));
  }

  function toggleCombine(id: string) {
    setCombineIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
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
  const canvasRegions = regions.map((region) => ({
    id: region.id,
    polygon: effectivePolygon(region),
  }));
  const readOnly = busy !== null || dirty;

  return (
    <section aria-labelledby="textmask-title">
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <a href={backHref} className="text-muted-foreground hover:underline">
          ← Về dự án
        </a>
        <a href={reviewHref(projectId, assetId)} className="text-muted-foreground hover:underline">
          Rà soát OCR
        </a>
      </div>
      <h2 id="textmask-title" className="mt-2 mb-4 text-xl font-semibold">
        Mặt nạ chữ · {image.original_filename}
      </h2>
      {error && (
        <div className="mb-3">
          <ErrorMessage message={error} />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_24rem] lg:items-start">
        <div className="h-[70vh] min-h-96 overflow-hidden rounded-lg border border-border bg-white lg:sticky lg:top-4">
          <TextMaskCanvas
            imageUrl={assetContentUrl(image)}
            imageSize={{ width: image.width, height: image.height }}
            mask={live.current}
            maskVersion={version}
            viewMode={viewMode}
            overlayOpacity={overlayOpacity}
            compareSplit={compareSplit}
            tool={tool}
            brushRadius={brushRadius}
            regions={canvasRegions}
            selectedRegionId={selectedRegionId}
            customRegion={customRegion}
            focus={focus}
            onSelectRegion={chooseRegion}
            onCustomRegionChange={(box) => {
              setCustomRegion(box);
              if (box) setSelectedRegionId(null);
            }}
            onStrokeStart={beginStroke}
            onStrokeMove={moveStroke}
            onStrokeEnd={endStroke}
          />
        </div>

        <aside
          aria-label="Công cụ mặt nạ chữ"
          className="grid grid-cols-[minmax(0,1fr)] content-start gap-5 rounded-lg border border-border bg-white p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto"
        >
          <section aria-labelledby="region-title" className="grid gap-2">
            <h3 id="region-title" className="text-sm font-semibold">
              Vùng chữ
            </h3>
            {runs.state.status === 'success' && latestRunId === null && (
              <p className="text-sm text-muted-foreground">
                Chưa có kết quả OCR. Hãy{' '}
                <a href={reviewHref(projectId, assetId)} className="underline">
                  chạy OCR
                </a>{' '}
                hoặc vẽ một vùng tùy chọn trên ảnh.
              </p>
            )}
            {regionsRequest.state.status === 'error' && (
              <ErrorMessage
                message={errorMessage(regionsRequest.state.error)}
                onRetry={regionsRequest.reload}
              />
            )}
            {regions.length > 0 && (
              <ul className="grid max-h-40 gap-1 overflow-auto" aria-label="Danh sách vùng chữ">
                {regions.map((region) => (
                  <li key={region.id}>
                    <button
                      type="button"
                      aria-pressed={region.id === selectedRegionId}
                      className={cn(
                        'w-full truncate rounded border border-border px-2 py-1 text-left text-sm hover:bg-muted',
                        region.id === selectedRegionId && 'border-blue-600 bg-blue-50',
                      )}
                      onClick={() => chooseRegion(region.id)}
                    >
                      {region.reading_order + 1}. {effectiveText(region) || '(trống)'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-muted-foreground" data-testid="region-summary">
              {selectedRegion
                ? `Vùng đã chọn: ${effectiveText(selectedRegion) || '(trống)'}`
                : customRegion
                  ? `Vùng tùy chọn: ${customRegion.width} × ${customRegion.height} px tại (${customRegion.x}, ${customRegion.y})`
                  : 'Chọn một vùng chữ hoặc dùng công cụ Vẽ vùng.'}
            </p>
          </section>

          <section aria-labelledby="tools-title" className="grid gap-2">
            <h3 id="tools-title" className="text-sm font-semibold">
              Công cụ
            </h3>
            <div className="flex flex-wrap gap-2">
              <ToolButton label="Di chuyển / chọn" tool="pan" current={tool} onSelect={setTool} />
              <ToolButton label="Vẽ vùng" tool="region" current={tool} onSelect={setTool} />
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
            <Slider
              label="Cỡ cọ"
              value={brushRadius * 2}
              min={1}
              max={100}
              unit=" px"
              onChange={(diameter) => setBrushRadius(diameter / 2)}
            />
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

          <section aria-labelledby="generate-title" className="grid gap-2">
            <h3 id="generate-title" className="text-sm font-semibold">
              Tạo mask tự động
            </h3>
            <label className="grid gap-1 text-xs font-medium">
              Phương pháp
              <select
                className="rounded-md border border-border bg-white px-2 py-1.5 text-sm font-normal"
                value={method}
                onChange={(event) => setMethod(event.target.value as ExtractionMethod)}
              >
                {(Object.keys(methodLabel) as ExtractionMethod[]).map((key) => (
                  <option key={key} value={key}>
                    {methodLabel[key]}
                  </option>
                ))}
              </select>
            </label>
            <Slider
              label="Nới vùng"
              value={padding}
              min={0}
              max={20}
              unit=" px"
              onChange={setPadding}
            />
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={lowThreshold}
                onChange={(event) => setLowThreshold(event.target.checked)}
              />
              Gồm cả viền và bóng đổ (ngưỡng thấp, dễ lẫn nhiễu nền)
            </label>
            <button
              type="button"
              className={buttonClass}
              disabled={busy !== null || !canGenerate}
              onClick={() => void generate()}
            >
              {busy === 'generate' ? 'Đang tạo…' : 'Tạo mask cho vùng này'}
            </button>
          </section>

          <section aria-labelledby="mask-title" className="grid gap-2">
            <h3 id="mask-title" className="text-sm font-semibold">
              Mask và các phiên bản
            </h3>
            {masks.state.status === 'loading' && <LoadingMessage message="Đang tải mask…" />}
            {masks.state.status === 'error' && (
              <ErrorMessage message={errorMessage(masks.state.error)} onRetry={masks.reload} />
            )}
            {masks.state.status === 'success' &&
              (visibleMasks.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Chưa có mask cho lựa chọn này. Bấm Tạo mask cho vùng này.
                </p>
              ) : (
                <label className="grid gap-1 text-xs font-medium">
                  Phiên bản (kể cả mask gốc)
                  <select
                    className="rounded-md border border-border bg-white px-2 py-1.5 text-sm font-normal"
                    value={selectedMaskId ?? ''}
                    onChange={(event) => setChosenMaskId(event.target.value)}
                  >
                    {[...visibleMasks].reverse().map((mask) => (
                      <option key={mask.id} value={mask.id}>
                        {maskLabel(mask)}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            {selectedMask?.warnings.map((code) => (
              <p
                key={code}
                role="status"
                className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900"
              >
                {warningLabel[code] ?? code}
              </p>
            ))}
            {selectedPixels !== null && selectedMask && (
              <p className="text-xs text-muted-foreground" data-testid="mask-summary">
                Vùng chọn: {selectedPixels.toLocaleString('vi-VN')} px (
                {((selectedPixels / (image.width * image.height)) * 100).toFixed(2)}% ảnh)
                {dirty ? ' · chưa lưu' : ''}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={buttonClass}
                disabled={busy !== null || !dirty || !selectedMask}
                onClick={() => void saveRevision()}
              >
                {busy === 'save' ? 'Đang lưu…' : 'Lưu thành phiên bản mới'}
              </button>
              <button
                type="button"
                className={buttonClass}
                disabled={
                  !selectedMask || (selectedMask.root_mask_id === selectedMask.id && !dirty)
                }
                onClick={resetToGenerated}
              >
                Về mask gốc
              </button>
            </div>
          </section>

          <section aria-labelledby="refine-title" className="grid gap-2">
            <h3 id="refine-title" className="text-sm font-semibold">
              Tinh chỉnh (tạo phiên bản mới)
            </h3>
            <Slider
              label="Mở (bỏ đốm nhỏ)"
              value={refine.open_px}
              min={0}
              max={10}
              unit=" px"
              onChange={(value) => setRefine((r) => ({ ...r, open_px: value }))}
            />
            <Slider
              label="Đóng (lấp khe hở)"
              value={refine.close_px}
              min={0}
              max={10}
              unit=" px"
              onChange={(value) => setRefine((r) => ({ ...r, close_px: value }))}
            />
            <Slider
              label="Co"
              value={refine.erode_px}
              min={0}
              max={10}
              unit=" px"
              onChange={(value) => setRefine((r) => ({ ...r, erode_px: value }))}
            />
            <Slider
              label="Nở"
              value={refine.dilate_px}
              min={0}
              max={10}
              unit=" px"
              onChange={(value) => setRefine((r) => ({ ...r, dilate_px: value }))}
            />
            <Slider
              label="Bỏ thành phần nhỏ hơn"
              value={refine.min_component_area}
              min={0}
              max={200}
              unit=" px²"
              onChange={(value) => setRefine((r) => ({ ...r, min_component_area: value }))}
            />
            <Slider
              label="Lấp lỗ nhỏ hơn"
              value={refine.fill_holes_max_area}
              min={0}
              max={200}
              unit=" px²"
              onChange={(value) => setRefine((r) => ({ ...r, fill_holes_max_area: value }))}
            />
            <Slider
              label="Nở viền (có thể vượt vùng)"
              value={refine.expand_px}
              min={0}
              max={10}
              unit=" px"
              onChange={(value) => setRefine((r) => ({ ...r, expand_px: value }))}
            />
            <button
              type="button"
              className={buttonClass}
              disabled={readOnly || !selectedMask}
              onClick={() => void applyRefinement()}
            >
              {busy === 'refine' ? 'Đang áp dụng…' : 'Áp dụng tinh chỉnh'}
            </button>
            {dirty && (
              <p className="text-xs text-muted-foreground">
                Lưu hoặc hoàn tác nét cọ trước khi tinh chỉnh.
              </p>
            )}
          </section>

          <section aria-labelledby="soft-title" className="grid gap-2">
            <h3 id="soft-title" className="text-sm font-semibold">
              Mask mềm (để hòa trộn)
            </h3>
            <Slider
              label="Độ nhòe"
              value={feather}
              min={0}
              max={20}
              unit=" px"
              onChange={setFeather}
            />
            <button
              type="button"
              className={buttonClass}
              disabled={readOnly || !selectedMask}
              onClick={() => void makeSoft()}
            >
              {busy === 'soft' ? 'Đang tạo…' : 'Tạo mask mềm'}
            </button>
            {softMasks.length > 0 && (
              <ul className="grid gap-1 text-xs" aria-label="Mask mềm">
                {softMasks.map((mask) => (
                  <li key={mask.id}>
                    <a href={maskUrl(mask)} target="_blank" rel="noreferrer" className="underline">
                      Mask mềm · độ nhòe {String(mask.parameters.feather_px)} px ·{' '}
                      {formatDateTime(mask.created_at)}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="combine-title" className="grid gap-2">
            <h3 id="combine-title" className="text-sm font-semibold">
              Gộp mask đã chọn
            </h3>
            {binaryMasks.length < 2 ? (
              <p className="text-xs text-muted-foreground">Cần ít nhất hai mask để gộp.</p>
            ) : (
              <ul
                className="grid max-h-32 gap-1 overflow-auto text-xs"
                aria-label="Chọn mask để gộp"
              >
                {binaryMasks.map((mask) => (
                  <li key={mask.id}>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={combineIds.includes(mask.id)}
                        onChange={() => toggleCombine(mask.id)}
                      />
                      {maskLabel(mask)}
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <button
              type="button"
              className={buttonClass}
              disabled={busy !== null || combineIds.length < 2}
              onClick={() => void combine()}
            >
              {busy === 'combine' ? 'Đang gộp…' : `Gộp ${combineIds.length} mask`}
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
                  ['mask', 'Chỉ mask'],
                  ['compare', 'Ảnh / mask'],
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
              <Slider
                label="Độ mờ lớp phủ"
                value={Math.round(overlayOpacity * 100)}
                min={0}
                max={100}
                unit="%"
                onChange={(value) => setOverlayOpacity(value / 100)}
              />
            )}
            {viewMode === 'compare' && (
              <Slider
                label="Vị trí đường chia"
                value={Math.round(compareSplit * 100)}
                min={0}
                max={100}
                unit="%"
                onChange={(value) => setCompareSplit(value / 100)}
              />
            )}
          </section>
        </aside>
      </div>
    </section>
  );
}
