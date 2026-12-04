import { useCallback, useEffect, useMemo, useState } from 'react';
import { ErrorMessage, LoadingMessage } from '@/components/ui/StatusMessage';
import { useRequest } from '@/hooks/use-request';
import { projectHref } from '@/hooks/use-hash-route';
import { assetContentUrl, getAsset } from '@/lib/api/assets';
import { errorMessage } from '@/lib/api/client';
import {
  correctRegion,
  listOcrRuns,
  listRegions,
  startOcrRun,
  type OcrLanguage,
  type PolygonPoints,
  type TextRegion,
} from '@/lib/api/ocr';
import { ImageCanvas } from './ImageCanvas';
import { RegionDetail } from './RegionDetail';
import { RegionList } from './RegionList';
import { RunPanel } from './RunPanel';

const POLL_INTERVAL_MS = 1500;

export function OcrReviewPage({ projectId, assetId }: { projectId: string; assetId: string }) {
  const loadAsset = useCallback(
    (signal: AbortSignal) => getAsset(projectId, assetId, signal),
    [projectId, assetId],
  );
  const loadRuns = useCallback(
    (signal: AbortSignal) => listOcrRuns(projectId, assetId, signal),
    [projectId, assetId],
  );
  const asset = useRequest(loadAsset);
  const runs = useRequest(loadRuns);

  const [chosenRunId, setChosenRunId] = useState<string | null>(null);
  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null);
  const [draftPolygon, setDraftPolygon] = useState<PolygonPoints | null>(null);
  const [showPolygons, setShowPolygons] = useState(true);
  const [showBoxes, setShowBoxes] = useState(true);
  const [starting, setStarting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const runList = useMemo(
    () => (runs.state.status === 'success' ? runs.state.data : []),
    [runs.state],
  );
  // Default to the newest run that finished successfully.
  const selectedRun =
    runList.find((run) => run.id === chosenRunId) ??
    runList.find((run) => run.status === 'succeeded') ??
    runList[0] ??
    null;

  const hasActiveRun = runList.some((run) => run.status === 'queued' || run.status === 'running');
  const reloadRuns = runs.reload;
  useEffect(() => {
    if (!hasActiveRun) return;
    const timer = window.setTimeout(reloadRuns, POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [hasActiveRun, runList, reloadRuns]);

  const regionsRunId = selectedRun?.status === 'succeeded' ? selectedRun.id : null;
  const loadRegions = useCallback(
    (signal: AbortSignal) =>
      regionsRunId ? listRegions(projectId, regionsRunId, signal) : Promise.resolve([]),
    [projectId, regionsRunId],
  );
  const regionsRequest = useRequest(loadRegions);
  const regions = regionsRequest.state.status === 'success' ? regionsRequest.state.data : [];
  const selectedRegion = regions.find((region) => region.id === selectedRegionId) ?? null;

  const selectRegion = (regionId: string | null) => {
    setSelectedRegionId(regionId);
    setDraftPolygon(null);
  };

  const selectRun = (runId: string) => {
    setChosenRunId(runId);
    selectRegion(null);
  };

  async function startRun(language: OcrLanguage) {
    setStarting(true);
    setActionError(null);
    try {
      const run = await startOcrRun(projectId, assetId, language);
      setChosenRunId(run.id);
      selectRegion(null);
      runs.reload();
    } catch (failure) {
      setActionError(errorMessage(failure));
    } finally {
      setStarting(false);
    }
  }

  async function saveChanges(
    region: TextRegion,
    changes: { text?: string | null; polygon?: PolygonPoints | null },
  ) {
    setSaving(true);
    setActionError(null);
    try {
      await correctRegion(projectId, region.run_id, region.id, changes);
      setDraftPolygon(null);
      regionsRequest.reload();
    } catch (failure) {
      setActionError(errorMessage(failure));
    } finally {
      setSaving(false);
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

  return (
    <section aria-labelledby="review-title">
      <a href={backHref} className="text-sm text-muted-foreground hover:underline">
        ← Về dự án
      </a>
      <h2 id="review-title" className="mt-2 mb-4 text-xl font-semibold">
        Rà soát OCR · {image.original_filename}
      </h2>
      {actionError && (
        <div className="mb-3">
          <ErrorMessage message={actionError} />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_24rem] lg:items-start">
        <div className="h-[70vh] min-h-96 overflow-hidden rounded-lg border border-border bg-white lg:sticky lg:top-4">
          <ImageCanvas
            imageUrl={assetContentUrl(image)}
            imageSize={{ width: image.width, height: image.height }}
            regions={regions}
            selectedId={selectedRegionId}
            draftPolygon={draftPolygon}
            showPolygons={showPolygons}
            showBoxes={showBoxes}
            onSelect={selectRegion}
            onDraftChange={setDraftPolygon}
          />
        </div>
        <aside
          aria-label="Kết quả OCR"
          className="grid grid-cols-[minmax(0,1fr)] content-start gap-5 rounded-lg border border-border bg-white p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto"
        >
          {runs.state.status === 'error' ? (
            <ErrorMessage message={errorMessage(runs.state.error)} onRetry={runs.reload} />
          ) : (
            <RunPanel
              runs={runList}
              selectedRunId={selectedRun?.id ?? null}
              starting={starting}
              onSelect={selectRun}
              onStart={(language) => void startRun(language)}
            />
          )}

          {selectedRun?.status === 'succeeded' && (
            <section aria-labelledby="regions-title" className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="regions-title" className="text-sm font-semibold">
                  Vùng chữ ({regions.length})
                </h3>
                <div className="flex gap-3 text-xs">
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={showPolygons}
                      onChange={(event) => setShowPolygons(event.target.checked)}
                    />
                    Đa giác
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={showBoxes}
                      onChange={(event) => setShowBoxes(event.target.checked)}
                    />
                    Hộp bao
                  </label>
                </div>
              </div>
              {regionsRequest.state.status === 'loading' && (
                <LoadingMessage message="Đang tải vùng chữ…" />
              )}
              {regionsRequest.state.status === 'error' && (
                <ErrorMessage
                  message={errorMessage(regionsRequest.state.error)}
                  onRetry={regionsRequest.reload}
                />
              )}
              {regionsRequest.state.status === 'success' &&
                (regions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Không phát hiện chữ nào trong ảnh.
                  </p>
                ) : (
                  <RegionList
                    regions={regions}
                    selectedId={selectedRegionId}
                    onSelect={selectRegion}
                  />
                ))}
            </section>
          )}

          {selectedRegion && (
            <RegionDetail
              key={`${selectedRegion.id}:${selectedRegion.corrected_at ?? ''}`}
              region={selectedRegion}
              draftPolygon={draftPolygon}
              busy={saving}
              onSaveText={(text) => void saveChanges(selectedRegion, { text })}
              onRestoreText={() => void saveChanges(selectedRegion, { text: null })}
              onSaveGeometry={() =>
                draftPolygon && void saveChanges(selectedRegion, { polygon: draftPolygon })
              }
              onDiscardGeometry={() => setDraftPolygon(null)}
              onRestoreGeometry={() => void saveChanges(selectedRegion, { polygon: null })}
            />
          )}
          {selectedRun === null && runs.state.status === 'success' && (
            <p className="text-sm text-muted-foreground">
              Chưa có lượt OCR nào. Bấm Chạy OCR để bắt đầu.
            </p>
          )}
        </aside>
      </div>
    </section>
  );
}
