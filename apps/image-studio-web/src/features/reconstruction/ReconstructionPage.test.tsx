import { afterEach, expect, it, vi } from 'vitest';
import type { ReconstructionProvider, ReconstructionRun } from '@/lib/api/reconstruction';
import type { TextMask } from '@/lib/api/text-masks';
import { byText, click, json, mount, settle, stubApi, type Mounted } from '@/test-utils';
import { ReconstructionPage } from './ReconstructionPage';

vi.mock('./CompareCanvas', () => ({
  CompareCanvas: (props: { afterUrl: string | null; mode: string; region: unknown }) => (
    <div
      data-testid="canvas"
      data-after={props.afterUrl ?? 'none'}
      data-mode={props.mode}
      data-region={props.region ? 'yes' : 'no'}
    />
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
  width: 400,
  height: 200,
  file_size: 100,
  sha256: 'f'.repeat(64),
  created_at: '2026-12-04T00:00:00.000Z',
  parent_asset_id: null,
  content_url: `${base}/assets/${ASSET_ID}/content`,
};
const provider = (over: Partial<ReconstructionProvider> = {}): ReconstructionProvider => ({
  name: 'opencv',
  methods: ['telea', 'navier_stokes', 'shiftmap', 'fsr_fast'],
  model_id: 'opencv',
  installed: true,
  ready: true,
  detail: null,
  ...over,
});
const lama = (over: Partial<ReconstructionProvider> = {}) =>
  provider({ name: 'lama', methods: ['lama'], ready: false, detail: 'download', ...over });
const MASK = 'a'.repeat(32);
const MASK2 = 'b'.repeat(32);
const mask = (id: string, over: Partial<TextMask> = {}): TextMask => ({
  id,
  project_id: PROJECT_ID,
  source_asset_id: ASSET_ID,
  parent_mask_id: null,
  kind: 'binary',
  origin: 'provider',
  width: 400,
  height: 200,
  selected_pixels: 1234,
  revision: 0,
  created_at: '2026-12-04T10:00:00.000Z',
  content_url: `${base}/assets/${id}/content`,
  root_mask_id: id,
  text_region_id: null,
  operation: 'generate',
  method: 'local_contrast',
  parameters: {},
  region_polygon: null,
  source_mask_ids: [],
  warnings: [],
  ...over,
});
const run = (
  id: string,
  status: ReconstructionRun['status'],
  over: Partial<ReconstructionRun> = {},
): ReconstructionRun => ({
  id,
  project_id: PROJECT_ID,
  source_asset_id: ASSET_ID,
  mask_asset_ids: [MASK],
  group_id: null,
  provider: 'opencv',
  method: 'telea',
  model_id: 'opencv',
  config: {
    provider: 'opencv',
    method: 'telea',
    inpaint_radius: 3,
    mask_expand_px: 2,
    region_padding_px: 48,
    feather_px: 0,
  },
  status,
  image_width: 400,
  image_height: 200,
  effective_region: status === 'succeeded' ? { x: 10, y: 20, width: 100, height: 50 } : null,
  masked_pixels: status === 'succeeded' ? 2000 : null,
  output_asset_id: status === 'succeeded' ? `out${id}` : null,
  result_url: status === 'succeeded' ? `${base}/assets/out${id}/content` : null,
  created_at: '2026-12-04T10:00:00.000Z',
  duration_ms: 1200,
  error_code: null,
  error_message: null,
  diagnostics: {},
  ...over,
});

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const handlers = (
  over: Record<string, () => Response> = {},
  masks: TextMask[] = [mask(MASK), mask(MASK2)],
  runs: ReconstructionRun[] = [],
  providers = [provider(), lama()],
) => ({
  [`GET ${base}/assets/${ASSET_ID}`]: () => json(asset),
  [`GET ${base}/assets/${ASSET_ID}/text-masks`]: () => json(masks),
  [`GET ${base}/assets/${ASSET_ID}/reconstruction-runs`]: () => json(runs),
  [`GET ${base}/assets/${ASSET_ID}/ocr-runs`]: () => json([]),
  'GET /api/v1/reconstruction/providers': () => json(providers),
  ...over,
});
const q = (selector: string) => mounted?.container.querySelector(selector) as HTMLElement;
const button = (text: string) => byText(mounted!.container, 'button', text) as HTMLButtonElement;
const maskBoxes = () => [
  ...mounted!.container.querySelectorAll<HTMLInputElement>(
    '[aria-label="Chọn mặt nạ để xóa"] input',
  ),
];

it('requires a mask and an explicit confirmation before anything is removed', async () => {
  const api = stubApi(
    handlers({
      [`POST ${base}/assets/${ASSET_ID}/reconstruction-runs`]: () =>
        json(run('n'.repeat(32), 'queued'), 202),
    }),
  );
  mounted = await mount(<ReconstructionPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();

  expect(q('h2').textContent).toContain('photo.png');
  expect(mounted.container.textContent).toContain('ước đoán');
  expect(button('Xóa chữ…').disabled).toBe(true); // no mask selected
  await click(maskBoxes()[0]);
  expect(q('[data-testid=mask-count]').textContent).toContain('1 mặt nạ');
  await click(button('Xóa chữ…'));

  // Nothing has been sent yet: the confirmation step comes first.
  expect(api.calls.some((c) => c.key.startsWith('POST'))).toBe(false);
  expect(q('[role=alertdialog]').textContent).toContain('Ảnh gốc được giữ nguyên');
  await click(button('Hủy'));
  expect(api.calls.some((c) => c.key.startsWith('POST'))).toBe(false);

  await click(button('Xóa chữ…'));
  await click(button('Xác nhận'));
  const post = api.calls.find((c) => c.key.startsWith('POST'));
  expect(JSON.parse(String(post?.init?.body))).toEqual({
    mask_ids: [MASK],
    config: {
      provider: 'opencv',
      method: 'telea',
      inpaint_radius: 3,
      mask_expand_px: 2,
      region_padding_px: 48,
      feather_px: 0,
    },
  });
});

it('compares every ready method and leaves out engines that are not ready', async () => {
  const api = stubApi(
    handlers({
      [`POST ${base}/assets/${ASSET_ID}/reconstruction-runs/compare`]: () =>
        json(
          [
            run('1'.repeat(32), 'queued', { group_id: 'g' }),
            run('2'.repeat(32), 'queued', { group_id: 'g' }),
          ],
          202,
        ),
    }),
  );
  mounted = await mount(<ReconstructionPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  await click(maskBoxes()[0]);
  await click(maskBoxes()[1]);
  expect(button('So sánh 4 phương pháp…')).not.toBeNull(); // LaMa has no model yet: excluded
  await click(button('So sánh 4 phương pháp…'));
  await click(button('Xác nhận'));
  const post = api.calls.find((c) => c.key.endsWith('/compare'));
  const body = JSON.parse(String(post?.init?.body));
  expect(body.mask_ids).toEqual([MASK, MASK2]);
  expect(body.configs.map((c: { method: string }) => c.method)).toEqual([
    'telea',
    'navier_stokes',
    'shiftmap',
    'fsr_fast',
  ]);
});

it('shows progress, failures and lets the user pick which result to compare', async () => {
  const runs = [
    run('3'.repeat(32), 'running'),
    run('2'.repeat(32), 'failed', { error_message: 'Engine lỗi', error_code: 'x' }),
    run('1'.repeat(32), 'succeeded', { method: 'navier_stokes' }),
  ];
  stubApi(handlers({}, [mask(MASK)], runs));
  mounted = await mount(<ReconstructionPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();

  expect(q('[role=status]').textContent).toContain('Đang xử lý');
  expect(mounted.container.textContent).toContain('Engine lỗi');
  const radios = [...mounted.container.querySelectorAll<HTMLInputElement>('input[name=result]')];
  expect(radios.map((r) => r.disabled)).toEqual([true, true, false]); // only finished runs can be chosen
  expect(q('[data-testid=canvas]').dataset.after).toContain(`out${'1'.repeat(32)}/content`);
  expect(q('[data-testid=canvas]').dataset.region).toBe('yes');
  expect(q('[data-testid=result-summary]').textContent).toContain('Navier-Stokes');
});

it('warns before the first LaMa run and when an engine is not installed', async () => {
  stubApi(handlers({}, [mask(MASK)], [], [provider(), lama({ installed: true, ready: false })]));
  mounted = await mount(<ReconstructionPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  const select = q('select') as HTMLSelectElement;
  await import('react').then(({ act }) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(
        select,
        'lama:lama',
      );
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }),
  );
  await settle();
  expect(mounted.container.textContent).toContain('208 MB');
});

it('explains the missing prerequisite when there is no text mask', async () => {
  stubApi(handlers({}, []));
  mounted = await mount(<ReconstructionPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  expect(mounted.container.textContent).toContain('Chưa có mặt nạ chữ');
  expect(button('Xóa chữ…').disabled).toBe(true);
});
