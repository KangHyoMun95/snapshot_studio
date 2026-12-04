import { afterEach, expect, it, vi } from 'vitest';
import type { Mask, ProviderInfo, SegmentationRun } from '@/lib/api/segmentation';
import { apiError, byText, click, json, mount, settle, stubApi, type Mounted } from '@/test-utils';
import { SegmentationPage } from './SegmentationPage';
import { encodeMaskPng, loadMaskPixels } from './mask-io';

// Konva needs a real canvas and the mask decoder needs createImageBitmap; both are replaced by
// stand-ins. Pixel logic is tested in mask-editing/mask-image tests, geometry in view-transform.
vi.mock('./mask-io', () => ({
  loadImagePixels: vi.fn(async () => ({ width: 4, height: 2, rgba: new Uint8ClampedArray(32) })),
  loadMaskPixels: vi.fn(async () => new Uint8Array(8)),
  encodeMaskPng: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
}));
vi.mock('./SegmentationCanvas', () => ({
  SegmentationCanvas: (props: {
    mask: Uint8Array | null;
    tool: string;
    onBoxChange: (box: { x: number; y: number; width: number; height: number } | null) => void;
    onPointAdd: (point: { x: number; y: number; foreground: boolean }) => void;
    onStrokeStart: (p: [number, number]) => void;
    onStrokeMove: (p: [number, number]) => void;
    onStrokeEnd: () => void;
  }) => (
    <div
      data-testid="canvas"
      data-tool={props.tool}
      data-selected={props.mask?.filter((v) => v === 255).length ?? 'none'}
    >
      <button
        type="button"
        data-act="box"
        onClick={() => props.onBoxChange({ x: 1, y: 0, width: 2, height: 2 })}
      />
      <button
        type="button"
        data-act="point"
        onClick={() => props.onPointAdd({ x: 1.5, y: 1, foreground: true })}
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
const provider = (over: Partial<ProviderInfo> = {}): ProviderInfo => ({
  name: 'mobile-sam',
  model_id: 'm',
  capabilities: {
    supports_point_prompts: true,
    supports_box_prompt: true,
    supports_soft_mask: false,
    requires_prompt: true,
    max_points: 16,
  },
  installed: true,
  ready: true,
  detail: null,
  ...over,
});
const mask = (
  id: string,
  revision: number,
  origin: Mask['origin'] = 'provider',
  runId = 'r'.repeat(32),
): Mask => ({
  id,
  project_id: PROJECT_ID,
  source_asset_id: ASSET_ID,
  run_id: runId,
  parent_mask_id: revision ? 'm'.repeat(32) : null,
  kind: 'binary',
  origin,
  width: 4,
  height: 2,
  selected_pixels: 4,
  score: 0.9,
  revision,
  created_at: `2026-12-04T10:0${revision}:00.000Z`,
  content_url: `${base}/assets/${id}/content`,
});
const run = (
  id: string,
  status: SegmentationRun['status'],
  extra: Partial<SegmentationRun> = {},
): SegmentationRun => ({
  id,
  source_asset_id: ASSET_ID,
  provider: 'mobile-sam',
  model_id: 'm',
  prompts: { points: [], box: null },
  status,
  created_at: '2026-12-04T10:00:00.000Z',
  duration_ms: 500,
  error_code: null,
  error_message: null,
  mask_count: 1,
  ...extra,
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

const handlers = (
  over: Record<string, () => Response> = {},
  masks: Mask[] = [mask(M0, 0)],
  runs: SegmentationRun[] = [],
  info = provider(),
) => ({
  [`GET ${base}/assets/${ASSET_ID}`]: () => json(asset),
  'GET /api/v1/segmentation/provider': () => json(info),
  [`GET ${base}/assets/${ASSET_ID}/segmentation-runs`]: () => json(runs),
  [`GET ${base}/assets/${ASSET_ID}/masks`]: () => json(masks),
  ...over,
});
const q = (selector: string) => mounted?.container.querySelector(selector) as HTMLElement;
const button = (text: string) => byText(mounted!.container, 'button', text) as HTMLButtonElement;
const act = (name: string) => q(`[data-act=${name}]`);

it('loads the latest mask, gates tools by provider capabilities and warns when not ready', async () => {
  stubApi(
    handlers(
      {},
      [mask(M0, 0), mask(M1, 1, 'user_edit')],
      [],
      provider({
        capabilities: {
          supports_point_prompts: false,
          supports_box_prompt: true,
          supports_soft_mask: false,
          requires_prompt: true,
          max_points: 0,
        },
        ready: false,
        detail: 'Model files (about 45 MB) are downloaded on first use',
      }),
    ),
  );
  mounted = await mount(<SegmentationPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();

  expect(q('h2').textContent).toContain('photo.png');
  expect(button('Hộp bao').disabled).toBe(false);
  expect(button('Điểm nền trước').disabled).toBe(true); // unsupported -> disabled, not emulated
  expect(q('[role=status]').textContent).toContain('khoảng 45 MB');
  const select = q('select') as HTMLSelectElement;
  expect([...select.options].map((o) => o.textContent)).toEqual([
    expect.stringContaining('r1'),
    expect.stringContaining('r0'),
  ]);
  expect(select.value).toBe(M1); // newest revision is shown first
  expect(vi.mocked(loadMaskPixels).mock.calls[0]?.[0]).toContain(`${M1}/content`);
});

it('runs segmentation only with a prompt and then shows the new mask', async () => {
  let runs: SegmentationRun[] = [];
  let masks: Mask[] = [];
  const api = stubApi(
    handlers(
      {
        [`POST ${base}/assets/${ASSET_ID}/segmentation-runs`]: () => {
          runs = [run('n'.repeat(32), 'succeeded')];
          masks = [mask(M0, 0, 'provider', 'n'.repeat(32))];
          return json({ ...runs[0], status: 'queued' }, 202);
        },
        [`GET ${base}/assets/${ASSET_ID}/segmentation-runs`]: () => json(runs),
        [`GET ${base}/assets/${ASSET_ID}/masks`]: () => json(masks),
      },
      [],
    ),
  );
  mounted = await mount(<SegmentationPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  expect(button('Chạy tách nền').disabled).toBe(true);
  expect(q('[data-testid=prompt-summary]').textContent).toContain('Chưa có hộp bao');

  await click(act('box'));
  await click(act('point'));
  expect(q('[data-testid=prompt-summary]').textContent).toContain('Có 1 hộp bao · 1 điểm');
  await click(button('Chạy tách nền'));
  await vi.waitFor(() => expect((q('select') as HTMLSelectElement | null)?.value).toBe(M0), {
    timeout: 4000,
  });

  const post = api.calls.find((call) => call.key.startsWith('POST'));
  expect(JSON.parse(String(post?.init?.body))).toEqual({
    points: [{ x: 1.5, y: 1, foreground: true }],
    box: { x: 1, y: 0, width: 2, height: 2 },
  });
  expect(vi.mocked(loadMaskPixels)).toHaveBeenCalled();

  await click(button('Xóa prompt'));
  expect(q('[data-testid=prompt-summary]').textContent).toContain('0 điểm');
});

it('reports a failed run', async () => {
  stubApi(
    handlers(
      {},
      [],
      [
        run('f'.repeat(32), 'failed', {
          error_message: 'The segmentation engine failed on this image',
          mask_count: 0,
        }),
      ],
    ),
  );
  mounted = await mount(<SegmentationPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  expect(q('[role=alert]').textContent).toContain('Lượt gần nhất thất bại');
});

it('edits the mask with undo/redo and saves a new revision', async () => {
  let masks = [mask(M0, 0)];
  const api = stubApi(
    handlers({
      [`POST ${base}/masks/${M0}/revisions`]: () => {
        masks = [...masks, mask(M1, 1, 'user_edit')];
        return json(masks[1], 201);
      },
      [`GET ${base}/assets/${ASSET_ID}/masks`]: () => json(masks),
    }),
  );
  mounted = await mount(<SegmentationPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  expect(q('[data-testid=canvas]').dataset.selected).toBe('0');
  expect(button('Lưu thành phiên bản mới').disabled).toBe(true);
  expect(button('Hoàn tác').disabled).toBe(true);

  await click(button('Cọ thêm'));
  expect(q('[data-testid=canvas]').dataset.tool).toBe('add');
  await click(act('stroke'));
  await vi.waitFor(() =>
    expect(Number(q('[data-testid=canvas]').dataset.selected)).toBeGreaterThan(0),
  );
  const painted = q('[data-testid=canvas]').dataset.selected;
  expect(button('Hoàn tác').disabled).toBe(false);
  expect(button('Tạo ảnh nền trong suốt').disabled).toBe(true); // unsaved edits first
  expect(q('[aria-labelledby=mask-title]').textContent).toContain('chưa lưu');

  await click(button('Hoàn tác'));
  expect(q('[data-testid=canvas]').dataset.selected).toBe('0');
  expect(button('Làm lại').disabled).toBe(false);
  await click(button('Làm lại'));
  expect(q('[data-testid=canvas]').dataset.selected).toBe(painted);

  await click(button('Lưu thành phiên bản mới'));
  expect(vi.mocked(encodeMaskPng)).toHaveBeenCalledTimes(1);
  const [pixels, width, height] = vi.mocked(encodeMaskPng).mock.calls[0]!;
  expect([width, height, pixels.length]).toEqual([4, 2, 8]);
  expect(pixels.every((v) => v === 0 || v === 255)).toBe(true);
  expect(api.calls.some((call) => call.key === `POST ${base}/masks/${M0}/revisions`)).toBe(true);
  await vi.waitFor(() => expect((q('select') as HTMLSelectElement).value).toBe(M1));
  expect(button('Lưu thành phiên bản mới').disabled).toBe(true); // clean after saving
});

it('switches between previous masks and creates the transparent foreground', async () => {
  const api = stubApi(
    handlers(
      {
        [`POST ${base}/masks/${M0}/foreground`]: () =>
          json(
            {
              ...asset,
              id: 'e'.repeat(32),
              kind: 'intermediate',
              original_filename: 'photo-foreground.png',
              content_url: `${base}/assets/${'e'.repeat(32)}/content`,
            },
            201,
          ),
      },
      [mask(M0, 0), mask(M1, 1, 'user_edit')],
    ),
  );
  mounted = await mount(<SegmentationPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  const select = q('select') as HTMLSelectElement;
  const { act: reactAct } = await import('react');
  await reactAct(async () => {
    select.value = M0;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
  expect(vi.mocked(loadMaskPixels).mock.calls.at(-1)?.[0]).toContain(`${M0}/content`);

  await click(button('Tạo ảnh nền trong suốt'));
  expect(api.calls.some((call) => call.key === `POST ${base}/masks/${M0}/foreground`)).toBe(true);
  expect(q('[aria-labelledby=export-title] a').textContent).toBe('photo-foreground.png');
  expect(q('[aria-labelledby=export-title]').textContent).toContain('4 × 2 px');
});

it('switches the view mode and shows its controls', async () => {
  stubApi(handlers());
  mounted = await mount(<SegmentationPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  expect(q('[aria-labelledby=view-title]').textContent).toContain('Độ mờ lớp phủ');
  await click(byText(mounted.container, '[role=radio]', 'Trước / sau'));
  expect(q('[aria-labelledby=view-title]').textContent).toContain('Vị trí đường chia');
  await click(byText(mounted.container, '[role=radio]', 'Nền trong suốt'));
  expect(q('[aria-labelledby=view-title]').textContent).not.toContain('Độ mờ');
});

it('reports a missing asset', async () => {
  stubApi({
    [`GET ${base}/assets/${ASSET_ID}`]: () => apiError(404, 'asset_not_found'),
    'GET /api/v1/segmentation/provider': () => json(provider()),
    [`GET ${base}/assets/${ASSET_ID}/segmentation-runs`]: () => json([]),
    [`GET ${base}/assets/${ASSET_ID}/masks`]: () => json([]),
  });
  mounted = await mount(<SegmentationPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  expect(q('[role=alert]').textContent).toContain('Không tìm thấy ảnh');
});

it('stops waiting instead of reloading forever when a finished run has no mask', async () => {
  let runs: SegmentationRun[] = [];
  let maskRequests = 0;
  stubApi(
    handlers(
      {
        [`POST ${base}/assets/${ASSET_ID}/segmentation-runs`]: () => {
          runs = [run('n'.repeat(32), 'succeeded')];
          return json({ ...runs[0], status: 'queued' }, 202);
        },
        [`GET ${base}/assets/${ASSET_ID}/segmentation-runs`]: () => json(runs),
        [`GET ${base}/assets/${ASSET_ID}/masks`]: () => {
          maskRequests += 1;
          return json([]);
        },
      },
      [],
    ),
  );
  mounted = await mount(<SegmentationPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  await click(act('box'));
  await click(button('Chạy tách nền'));
  await vi.waitFor(() => expect(q('[role=alert]')?.textContent).toContain('chưa thấy mask'), {
    timeout: 4000,
  });
  expect(maskRequests).toBeLessThanOrEqual(3); // initial load + one refresh, no endless loop
});
