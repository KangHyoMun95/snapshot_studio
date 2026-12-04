import { afterEach, expect, it, vi } from 'vitest';
import type { OcrRun, TextRegion } from '@/lib/api/ocr';
import type { TextMask } from '@/lib/api/text-masks';
import { byText, click, json, mount, settle, stubApi, type Mounted } from '@/test-utils';
import { region } from '../ocr/fixtures';
import { encodeMaskPng, loadMaskPixels } from '../segmentation/mask-io';
import { TextMaskPage } from './TextMaskPage';

vi.mock('../segmentation/mask-io', () => ({
  loadMaskPixels: vi.fn(async () => new Uint8Array(8)),
  encodeMaskPng: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
}));
vi.mock('./TextMaskCanvas', () => ({
  TextMaskCanvas: (props: {
    mask: Uint8Array | null;
    viewMode: string;
    onSelectRegion: (id: string | null) => void;
    onCustomRegionChange: (box: { x: number; y: number; width: number; height: number }) => void;
    onStrokeStart: (p: [number, number]) => void;
    onStrokeMove: (p: [number, number]) => void;
    onStrokeEnd: () => void;
  }) => (
    <div
      data-testid="canvas"
      data-mode={props.viewMode}
      data-selected={props.mask?.filter((v) => v === 255).length ?? 'none'}
    >
      <button
        type="button"
        data-act="custom"
        onClick={() => props.onCustomRegionChange({ x: 0, y: 0, width: 2, height: 2 })}
      />
      <button
        type="button"
        data-act="stroke"
        onClick={() => {
          props.onStrokeStart([0.5, 0.5]);
          props.onStrokeMove([1.5, 0.5]);
          props.onStrokeEnd();
        }}
      />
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
  width: 4,
  height: 2,
  file_size: 100,
  sha256: 'f'.repeat(64),
  created_at: '2026-12-04T00:00:00.000Z',
  parent_asset_id: null,
  content_url: `${base}/assets/${ASSET_ID}/content`,
};
const ocrRun: OcrRun = {
  id: 'u'.repeat(32),
  project_id: PROJECT_ID,
  source_asset_id: ASSET_ID,
  provider: 'p',
  model_id: null,
  config: {},
  status: 'succeeded',
  image_width: 4,
  image_height: 2,
  created_at: '2026-12-04T09:00:00.000Z',
  started_at: null,
  finished_at: null,
  duration_ms: 1,
  error_code: null,
  error_message: null,
  warnings: [],
  region_count: 1,
};
const regionRow: TextRegion = { ...region, source_asset_id: ASSET_ID, raw_text: 'Xin chào' };
const textMask = (id: string, revision: number, over: Partial<TextMask> = {}): TextMask => ({
  id,
  project_id: PROJECT_ID,
  source_asset_id: ASSET_ID,
  parent_mask_id: revision ? 'a'.repeat(32) : null,
  kind: 'binary',
  origin: revision ? 'user_edit' : 'provider',
  width: 4,
  height: 2,
  selected_pixels: 3,
  revision,
  created_at: `2026-12-04T10:0${revision}:00.000Z`,
  content_url: `${base}/assets/${id}/content`,
  root_mask_id: 'a'.repeat(32),
  text_region_id: regionRow.id,
  operation: revision ? 'edit' : 'generate',
  method: 'local_contrast',
  parameters: {},
  region_polygon: null,
  source_mask_ids: [],
  warnings: [],
  ...over,
});
const M0 = 'a'.repeat(32);
const M1 = 'b'.repeat(32);

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const handlers = (masks: TextMask[], over: Record<string, () => Response> = {}) => ({
  [`GET ${base}/assets/${ASSET_ID}`]: () => json(asset),
  [`GET ${base}/assets/${ASSET_ID}/ocr-runs`]: () => json([ocrRun]),
  [`GET ${base}/ocr-runs/${ocrRun.id}/regions`]: () => json([regionRow]),
  [`GET ${base}/assets/${ASSET_ID}/text-masks`]: () => json(masks),
  ...over,
});
const q = (selector: string) => mounted?.container.querySelector(selector) as HTMLElement;
const revisionSelect = () =>
  [...mounted!.container.querySelectorAll('select')].find((el) =>
    el.closest('label')?.textContent?.startsWith('Phiên bản'),
  ) as HTMLSelectElement;
const button = (text: string) => byText(mounted!.container, 'button', text) as HTMLButtonElement;

it('lists OCR regions and requires a region before generating', async () => {
  stubApi(handlers([]));
  mounted = await mount(<TextMaskPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();

  expect(q('h2').textContent).toContain('photo.png');
  expect(q('[aria-label="Danh sách vùng chữ"]').textContent).toContain('Xin chào');
  expect(button('Tạo mask cho vùng này').disabled).toBe(true);
  await click(q('[aria-label="Danh sách vùng chữ"] button'));
  expect(q('[data-testid=region-summary]').textContent).toContain('Xin chào');
  expect(button('Tạo mask cho vùng này').disabled).toBe(false);
});

it('generates a mask for the selected region with the chosen parameters and shows it', async () => {
  let masks: TextMask[] = [];
  const api = stubApi(
    handlers([], {
      [`POST ${base}/assets/${ASSET_ID}/text-masks`]: () => {
        masks = [textMask(M0, 0)];
        return json(masks[0], 201);
      },
      [`GET ${base}/assets/${ASSET_ID}/text-masks`]: () => json(masks),
    }),
  );
  mounted = await mount(<TextMaskPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  await click(q('[aria-label="Danh sách vùng chữ"] button'));
  await click(q('input[type=checkbox]')); // include outline and shadow
  await click(button('Tạo mask cho vùng này'));
  await settle();

  const post = api.calls.find((call) => call.key.startsWith('POST'));
  expect(JSON.parse(String(post?.init?.body))).toEqual({
    text_region_id: regionRow.id,
    params: {
      method: 'local_contrast',
      padding_px: 2,
      threshold: 15,
      refine: expect.objectContaining({ dilate_px: 0, expand_px: 0 }),
    },
  });
  expect(revisionSelect().value).toBe(M0);
  expect(vi.mocked(loadMaskPixels).mock.calls.at(-1)?.[0]).toContain(`${M0}/content`);
});

it('generates for a custom region when no OCR region is selected', async () => {
  stubApi(
    handlers([], {
      [`POST ${base}/assets/${ASSET_ID}/text-masks`]: () =>
        json(textMask(M0, 0, { text_region_id: null }), 201),
    }),
  );
  const fetchSpy = vi.mocked(fetch);
  mounted = await mount(<TextMaskPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  await click(q('[data-act=custom]'));
  expect(q('[data-testid=region-summary]').textContent).toContain('2 × 2 px');
  await click(button('Tạo mask cho vùng này'));
  const call = fetchSpy.mock.calls.find(([, init]) => init?.method === 'POST');
  const body: unknown = JSON.parse(String(call?.[1]?.body));
  expect(body).toMatchObject({
    custom_region: { bounding_box: { x: 0, y: 0, width: 2, height: 2 } },
  });
});

it('keeps every revision selectable and can return to the generated mask', async () => {
  stubApi(handlers([textMask(M0, 0), textMask(M1, 1)]));
  mounted = await mount(<TextMaskPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  await click(q('[aria-label="Danh sách vùng chữ"] button'));

  const select = revisionSelect();
  const labels = [...select.options].map((option) => option.textContent ?? '');
  expect(labels[0]).toContain('r1');
  expect(labels[1]).toContain('r0');
  expect(select.value).toBe(M1);
  await click(button('Về mask gốc'));
  expect(revisionSelect().value).toBe(M0);
  expect(button('Về mask gốc').disabled).toBe(true); // already the generated mask
});

it('edits with the brush, undoes, and saves a new revision', async () => {
  const api = stubApi(
    handlers([textMask(M0, 0)], {
      [`POST ${base}/text-masks/${M0}/revisions`]: () => json(textMask(M1, 1), 201),
    }),
  );
  mounted = await mount(<TextMaskPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  await click(q('[aria-label="Danh sách vùng chữ"] button'));
  await click(button('Cọ thêm'));
  await click(q('[data-act=stroke]'));

  expect(q('[data-testid=mask-summary]').textContent).toContain('chưa lưu');
  expect(Number(q('[data-testid=canvas]').dataset.selected)).toBeGreaterThan(0);
  await click(button('Hoàn tác'));
  expect(q('[data-testid=canvas]').dataset.selected).toBe('0');
  await click(button('Làm lại'));
  expect(button('Áp dụng tinh chỉnh').disabled).toBe(true); // unsaved strokes block server-side steps
  await click(button('Lưu thành phiên bản mới'));
  expect(api.calls.some((call) => call.key === `POST ${base}/text-masks/${M0}/revisions`)).toBe(
    true,
  );
  expect(vi.mocked(encodeMaskPng)).toHaveBeenCalledTimes(1);
});

it('refines, creates a soft mask and combines selected masks', async () => {
  const other = 'c'.repeat(32);
  const api = stubApi(
    handlers([textMask(M0, 0), textMask(other, 0, { root_mask_id: other, text_region_id: null })], {
      [`POST ${base}/text-masks/${M0}/refine`]: () =>
        json(textMask(M1, 1, { operation: 'refine' }), 201),
      [`POST ${base}/text-masks/${M1}/soft-mask`]: () =>
        json(
          textMask('e'.repeat(32), 0, {
            kind: 'soft',
            operation: 'soften',
            parameters: { feather_px: 2 },
          }),
          201,
        ),
      [`POST ${base}/assets/${ASSET_ID}/text-masks/combine`]: () =>
        json(textMask('f'.repeat(32), 0, { operation: 'combine' }), 201),
    }),
  );
  mounted = await mount(<TextMaskPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  await click(q('[aria-label="Danh sách vùng chữ"] button'));
  await click(button('Áp dụng tinh chỉnh'));
  const refineCall = api.calls.find((call) => call.key.endsWith('/refine'));
  expect(JSON.parse(String(refineCall?.init?.body))).toEqual({
    refine: expect.objectContaining({ open_px: 0, expand_px: 0 }),
  });

  await click(button('Tạo mask mềm'));
  expect(api.calls.some((call) => call.key.endsWith('/soft-mask'))).toBe(true);

  expect(button('Gộp 0 mask').disabled).toBe(true);
  const boxes = [
    ...mounted.container.querySelectorAll<HTMLInputElement>(
      '[aria-label="Chọn mask để gộp"] input',
    ),
  ];
  await click(boxes[0]);
  await click(boxes[1]);
  await click(button('Gộp 2 mask'));
  const combineCall = api.calls.find((call) => call.key.endsWith('/text-masks/combine'));
  expect(JSON.parse(String(combineCall?.init?.body))).toEqual({
    mask_ids: [M0, other],
    operation: 'union',
  });
});

it('explains an empty mask instead of hiding it', async () => {
  stubApi(
    handlers([
      textMask(M0, 0, { selected_pixels: 0, warnings: ['low_contrast', 'no_text_pixels_found'] }),
    ]),
  );
  mounted = await mount(<TextMaskPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  await click(q('[aria-label="Danh sách vùng chữ"] button'));
  expect(mounted.container.textContent).toContain('Tương phản quá thấp');
});
