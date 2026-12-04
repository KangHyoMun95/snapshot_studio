import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OcrRun, TextRegion } from '@/lib/api/ocr';
import { apiError, byText, click, json, mount, settle, stubApi, type Mounted } from '@/test-utils';
import { OcrReviewPage } from './OcrReviewPage';
import { region } from './fixtures';

// Konva needs a real canvas, which jsdom lacks: replace the canvas by a minimal stand-in
// that exposes the same props. Coordinate math is covered by view-transform tests.
vi.mock('./ImageCanvas', () => ({
  ImageCanvas: (props: {
    regions: TextRegion[];
    selectedId: string | null;
    draftPolygon: [number, number][] | null;
    onSelect: (id: string | null) => void;
    onDraftChange: (polygon: [number, number][]) => void;
  }) => (
    <div data-testid="canvas" data-draft={JSON.stringify(props.draftPolygon)}>
      {props.regions.map((r) => (
        <button
          key={r.id}
          type="button"
          data-canvas-region={r.id}
          onClick={() => props.onSelect(r.id)}
        >
          canvas-{r.reading_order}
        </button>
      ))}
      <button
        type="button"
        data-drag
        onClick={() =>
          props.onDraftChange([
            [12, 22],
            [110, 20],
            [110, 50],
            [10, 50],
          ])
        }
      >
        drag
      </button>
    </div>
  ),
}));

const PROJECT_ID = 'c'.repeat(32);
const ASSET_ID = 'd'.repeat(32);
const base = `/api/v1/projects/${PROJECT_ID}`;
const asset = {
  id: ASSET_ID,
  project_id: PROJECT_ID,
  kind: 'original',
  original_filename: 'photo.png',
  mime_type: 'image/png',
  image_format: 'PNG',
  width: 640,
  height: 480,
  file_size: 2048,
  sha256: 'f'.repeat(64),
  created_at: '2026-12-04T00:00:00.000Z',
  parent_asset_id: null,
  content_url: `${base}/assets/${ASSET_ID}/content`,
};
const run = (
  id: string,
  status: OcrRun['status'],
  createdAt: string,
  extra: Partial<OcrRun> = {},
): OcrRun => ({
  id,
  project_id: PROJECT_ID,
  source_asset_id: ASSET_ID,
  provider: 'paddleocr',
  model_id: 'paddleocr:vi',
  config: { language: 'vi' },
  status,
  image_width: 640,
  image_height: 480,
  created_at: createdAt,
  started_at: null,
  finished_at: null,
  duration_ms: 1200,
  error_code: null,
  error_message: null,
  warnings: [],
  region_count: 1,
  ...extra,
});
const RUN_NEW = 'n'.repeat(32);
const RUN_OLD = 'o'.repeat(32);

let mounted: Mounted | undefined;
beforeEach(() => {
  vi.useRealTimers();
});
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

function baseHandlers(runs: OcrRun[], regionsByRun: Record<string, TextRegion[]>) {
  return {
    [`GET ${base}/assets/${ASSET_ID}`]: () => json(asset),
    [`GET ${base}/assets/${ASSET_ID}/ocr-runs`]: () => json(runs),
    ...Object.fromEntries(
      Object.entries(regionsByRun).map(([runId, list]) => [
        `GET ${base}/ocr-runs/${runId}/regions`,
        () => json(list),
      ]),
    ),
  };
}

it('shows the newest successful run with regions, raw text and confidence', async () => {
  stubApi(
    baseHandlers(
      [
        run(RUN_NEW, 'succeeded', '2026-12-04T10:00:00.000Z'),
        run(RUN_OLD, 'succeeded', '2026-12-03T10:00:00.000Z'),
      ],
      {
        [RUN_NEW]: [{ ...region, run_id: RUN_NEW }],
        [RUN_OLD]: [{ ...region, run_id: RUN_OLD, raw_text: 'bản cũ' }],
      },
    ),
  );
  mounted = await mount(<OcrReviewPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  const { container } = mounted;

  expect(container.querySelector('h2')?.textContent).toContain('photo.png');
  expect(container.querySelector('ul[aria-label="Các vùng chữ"]')?.textContent).toContain('raw');
  expect(container.querySelector('ul[aria-label="Các vùng chữ"]')?.textContent).toContain('97%');

  // Selecting an older run loads its own regions: previous runs stay accessible.
  const selectRun = container.querySelectorAll('select')[1] as HTMLSelectElement;
  expect(selectRun.options).toHaveLength(2);
  await vi.waitFor(async () => {
    selectRun.value = RUN_OLD;
    selectRun.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(container.querySelector('ul[aria-label="Các vùng chữ"]')?.textContent).toContain(
      'bản cũ',
    );
  });
});

it('corrects text without touching the raw text and restores it', async () => {
  let current: TextRegion = { ...region, run_id: RUN_NEW };
  const api = stubApi({
    ...baseHandlers([run(RUN_NEW, 'succeeded', '2026-12-04T10:00:00.000Z')], {}),
    [`GET ${base}/ocr-runs/${RUN_NEW}/regions`]: () => json([current]),
    [`PATCH ${base}/ocr-runs/${RUN_NEW}/regions/${region.id}`]: (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { text?: string | null };
      current = {
        ...current,
        corrected_text: body.text ?? null,
        corrected_at: body.text ? '2026-12-04T11:00:00.000Z' : null,
      };
      return json(current);
    },
  });
  mounted = await mount(<OcrReviewPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  const { container } = mounted;

  await click(container.querySelector('ul[aria-label="Các vùng chữ"] button'));
  const detail = container.querySelector('[aria-labelledby="region-title"]') as HTMLElement;
  expect(detail.textContent).toContain('Kết quả OCR gốc');
  expect(detail.textContent).toContain('80%'); // detection confidence

  const textarea = detail.querySelector('textarea') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  const { act } = await import('react');
  await act(async () => {
    setter?.call(textarea, '  văn bản mới  ');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(byText(detail, 'button', 'Lưu văn bản'));

  const patch = api.calls.find((call) => call.key.startsWith('PATCH'));
  expect(JSON.parse(String(patch?.init?.body))).toEqual({ text: 'văn bản mới' });
  const after = container.querySelector('[aria-labelledby="region-title"]') as HTMLElement;
  expect(after.querySelector('p')?.textContent).toBe('raw'); // raw output unchanged
  expect(container.querySelector('ul[aria-label="Các vùng chữ"]')?.textContent).toContain(
    'văn bản mới',
  );

  await click(byText(after, 'button', 'Khôi phục văn bản gốc'));
  expect(
    JSON.parse(String(api.calls.filter((c) => c.key.startsWith('PATCH')).at(-1)?.init?.body)),
  ).toEqual({ text: null });
});

it('saves a dragged polygon in image coordinates and can discard it', async () => {
  const api = stubApi({
    ...baseHandlers([run(RUN_NEW, 'succeeded', '2026-12-04T10:00:00.000Z')], {
      [RUN_NEW]: [{ ...region, run_id: RUN_NEW }],
    }),
    [`PATCH ${base}/ocr-runs/${RUN_NEW}/regions/${region.id}`]: () =>
      json({ ...region, run_id: RUN_NEW }),
  });
  mounted = await mount(<OcrReviewPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  const { container } = mounted;
  await click(container.querySelector('[data-canvas-region]'));

  const detail = () => container.querySelector('[aria-labelledby="region-title"]') as HTMLElement;
  expect((byText(detail(), 'button', 'Lưu hình học') as HTMLButtonElement).disabled).toBe(true);

  await click(container.querySelector('[data-drag]'));
  expect(container.querySelector('[data-testid=canvas]')?.getAttribute('data-draft')).toContain(
    '12,22',
  );
  expect((byText(detail(), 'button', 'Lưu hình học') as HTMLButtonElement).disabled).toBe(false);

  await click(byText(detail(), 'button', 'Hủy thay đổi'));
  expect(container.querySelector('[data-testid=canvas]')?.getAttribute('data-draft')).toBe('null');

  await click(container.querySelector('[data-drag]'));
  await click(byText(detail(), 'button', 'Lưu hình học'));
  const patch = api.calls.find((call) => call.key.startsWith('PATCH'));
  expect(JSON.parse(String(patch?.init?.body))).toEqual({
    polygon: [
      [12, 22],
      [110, 20],
      [110, 50],
      [10, 50],
    ],
  });
});

it('starts a run and follows it until it finishes', async () => {
  let runs: OcrRun[] = [];
  let polls = 0;
  const api = stubApi({
    [`GET ${base}/assets/${ASSET_ID}`]: () => json(asset),
    [`GET ${base}/assets/${ASSET_ID}/ocr-runs`]: () => {
      polls += 1;
      if (runs.length && polls >= 3) runs = [run(RUN_NEW, 'succeeded', '2026-12-04T10:00:00.000Z')];
      return json(runs);
    },
    [`POST ${base}/assets/${ASSET_ID}/ocr-runs`]: () => {
      runs = [run(RUN_NEW, 'queued', '2026-12-04T10:00:00.000Z')];
      return json(runs[0], 202);
    },
    [`GET ${base}/ocr-runs/${RUN_NEW}/regions`]: () => json([{ ...region, run_id: RUN_NEW }]),
  });
  mounted = await mount(<OcrReviewPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  expect(mounted.container.textContent).toContain('Chưa có lượt OCR nào');

  await click(byText(mounted.container, 'button', 'Chạy OCR'));
  expect(JSON.parse(String(api.calls.find((c) => c.key.startsWith('POST'))?.init?.body))).toEqual({
    language: 'vi',
  });
  expect(byText(mounted.container, 'button', 'Đang chạy OCR…')).not.toBeNull();

  await vi.waitFor(
    () => expect(mounted?.container.querySelector('ul[aria-label="Các vùng chữ"]')).not.toBeNull(),
    {
      timeout: 5000,
    },
  );
});

it('shows the failure of a run and API errors in Vietnamese', async () => {
  stubApi({
    ...baseHandlers(
      [
        run(RUN_NEW, 'failed', '2026-12-04T10:00:00.000Z', {
          error_code: 'ocr_provider_unavailable',
          error_message: 'PaddleOCR is not installed',
        }),
      ],
      {},
    ),
    [`POST ${base}/assets/${ASSET_ID}/ocr-runs`]: () => apiError(404, 'asset_not_found'),
  });
  mounted = await mount(<OcrReviewPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  expect(mounted.container.querySelector('[role=alert]')?.textContent).toContain('OCR thất bại');

  await click(byText(mounted.container, 'button', 'Chạy OCR'));
  expect(mounted.container.textContent).toContain('Không tìm thấy ảnh.');
});

it('reports a missing asset', async () => {
  stubApi({
    [`GET ${base}/assets/${ASSET_ID}`]: () => apiError(404, 'asset_not_found'),
    [`GET ${base}/assets/${ASSET_ID}/ocr-runs`]: () => json([]),
  });
  mounted = await mount(<OcrReviewPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  expect(mounted.container.querySelector('[role=alert]')?.textContent).toContain(
    'Không tìm thấy ảnh',
  );
});
