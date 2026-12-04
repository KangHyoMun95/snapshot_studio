import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TextMask } from '@/lib/api/text-masks';
import type { TypographyAnalysis, TypographyProperty } from '@/lib/api/typography';
import { byText, click, json, mount, settle, stubApi, type Mounted } from '@/test-utils';
import { TypographyPage } from './TypographyPage';

const PROJECT_ID = 'c'.repeat(32);
const ASSET_ID = 'd'.repeat(32);
const base = `/api/v1/projects/${PROJECT_ID}`;
const MASK = 'a'.repeat(32);
const ANALYSIS = 'e'.repeat(32);
const asset = {
  id: ASSET_ID,
  project_id: PROJECT_ID,
  kind: 'original',
  original_filename: 'poster.png',
  mime_type: 'image/png',
  image_format: 'PNG',
  width: 520,
  height: 200,
  file_size: 100,
  sha256: 'f'.repeat(64),
  created_at: '2026-12-04T00:00:00.000Z',
  parent_asset_id: null,
  content_url: `${base}/assets/${ASSET_ID}/content`,
};
const mask: TextMask = {
  id: MASK,
  project_id: PROJECT_ID,
  source_asset_id: ASSET_ID,
  parent_mask_id: null,
  kind: 'binary',
  origin: 'provider',
  width: 520,
  height: 200,
  selected_pixels: 9000,
  revision: 0,
  created_at: '2026-12-04T10:00:00.000Z',
  content_url: `${base}/assets/${MASK}/content`,
  root_mask_id: MASK,
  text_region_id: null,
  operation: 'generate',
  method: 'color_distance',
  parameters: {},
  region_polygon: null,
  source_mask_ids: [],
  warnings: [],
};
const prop = (
  value: TypographyProperty['value'],
  status: TypographyProperty['status'] = 'estimated',
  confidence: number | null = 0.8,
  evidence: Record<string, unknown> = {},
): TypographyProperty => ({ value, status, confidence, evidence });

const estimated: Record<string, TypographyProperty> = {
  fill_color: prop('#ffe132', 'observed', 0.9, { method: 'median_of_interior_pixels' }),
  font_ref: prop('serifbold', 'candidate', 0.93, { note: 'similarity ranking' }),
  font_family: prop('DejaVu Serif', 'candidate', 0.93),
  font_weight: prop(700, 'candidate', 0.93),
  font_style: prop('normal', 'candidate', 0.93),
  font_size_px: prop(55.5),
  letter_spacing_px: prop(0.3),
  line_height_px: prop(80),
  text_alignment: prop(null, 'estimated', null, { note: 'needs at least two lines' }),
  rotation_deg: prop(0, 'observed', 0.9),
  stroke_color: prop('#141428'),
  stroke_width_px: prop(2),
  shadow_color: prop(null, 'estimated', null, { detected: false }),
  shadow_offset_x: prop(null),
  shadow_offset_y: prop(null),
  shadow_blur_px: prop(null),
  shadow_opacity: prop(null),
};
const candidates = [
  {
    font_ref: 'serifbold',
    family: 'DejaVu Serif',
    style: 'Bold',
    weight: 700,
    italic: false,
    source: 'configured',
    license: null,
    score: 0.93,
    size_px: 55.5,
    letter_spacing_px: 0.3,
    refined: true,
  },
  {
    font_ref: 'sansbold',
    family: 'DejaVu Sans',
    style: 'Bold',
    weight: 700,
    italic: false,
    source: 'system',
    license: null,
    score: 0.71,
    size_px: 56.2,
    letter_spacing_px: 0.1,
    refined: true,
  },
];
const analysis = (over: Partial<TypographyAnalysis> = {}): TypographyAnalysis => ({
  id: ANALYSIS,
  source_asset_id: ASSET_ID,
  text_region_id: null,
  mask_asset_id: MASK,
  text: 'Grand Sale\nToday only',
  status: 'succeeded',
  analysis_version: 1,
  estimated,
  effective: estimated,
  overrides: {},
  candidates,
  observations: {
    text_width_px: 340,
    text_height_px: 150,
    line_count: 2,
    expected_line_count: 2,
    lines: [],
    palette: [['#ffe132', 0.8]],
    background_color: '#285aaa',
    notes: [],
    warnings: [],
    fonts_considered: 12,
  },
  confirmed_at: null,
  created_at: '2026-12-04T10:05:00.000Z',
  duration_ms: 500,
  error_code: null,
  error_message: null,
  crop: { x: 20, y: 20, width: 360, height: 160 },
  ...over,
});

let mounted: Mounted | undefined;
beforeEach(() => {
  URL.createObjectURL = () => 'blob:render';
  URL.revokeObjectURL = () => undefined;
});
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const handlers = (list: TypographyAnalysis[], over: Record<string, () => Response> = {}) => ({
  [`GET ${base}/assets/${ASSET_ID}`]: () => json(asset),
  [`GET ${base}/assets/${ASSET_ID}/text-masks`]: () => json([mask]),
  [`GET ${base}/assets/${ASSET_ID}/ocr-runs`]: () => json([]),
  [`GET ${base}/assets/${ASSET_ID}/typography-analyses`]: () => json(list),
  [`GET ${base}/typography-analyses/${ANALYSIS}/render`]: () =>
    new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 }),
  ...over,
});
const q = (selector: string) => mounted?.container.querySelector(selector) as HTMLElement;
const button = (text: string) => byText(mounted!.container, 'button', text) as HTMLButtonElement;
const field = (key: string) => q(`#prop-${key}`) as HTMLInputElement & HTMLSelectElement;

async function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    input.blur();
  });
  await settle();
}

it('shows estimates with their status, confidence and a warning that fonts are only ranked', async () => {
  stubApi(handlers([analysis()]));
  mounted = await mount(<TypographyPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();

  expect(q('h2').textContent).toContain('poster.png');
  expect(mounted.container.textContent).toContain('không khẳng định font đã dùng');
  expect(q('[data-testid=prop-fill_color]').textContent).toContain('Đo được');
  expect(q('[data-testid=prop-font_size_px]').textContent).toContain('Ước đoán');
  expect(q('[data-testid=prop-shadow_color]').textContent).toContain('Không phát hiện');
  expect(q('[data-testid=prop-stroke_color]').textContent).toContain('Ước đoán');
  expect(q('[data-testid=font-summary]').textContent).toContain('DejaVu Serif');
  expect(q('[data-testid=font-summary]').textContent).toContain('Ứng viên');
  expect(field('font_size_px').value).toBe('55.5');
  expect(field('text_alignment').value).toBe(''); // single-line text: nothing observed
  const list = q('[aria-label="Font gợi ý"]');
  expect(list.textContent).toContain('1. DejaVu Serif · Bold');
  expect(list.textContent).toContain('93%');
  expect(q('[data-testid=crop-compare] img[alt^="Chữ"]')).not.toBeNull(); // the rendered text
});

it('starts an analysis for the selected mask and text, then follows it', async () => {
  let list: TypographyAnalysis[] = [];
  const api = stubApi(
    handlers([], {
      [`POST ${base}/assets/${ASSET_ID}/typography-analyses`]: () => {
        list = [analysis({ status: 'queued', estimated: {}, effective: {}, candidates: [] })];
        return json(list[0], 202);
      },
      [`GET ${base}/assets/${ASSET_ID}/typography-analyses`]: () => json(list),
    }),
  );
  mounted = await mount(<TypographyPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  expect(button('Phân tích kiểu chữ').disabled).toBe(true); // no text yet
  const area = q('textarea') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(area, 'Grand Sale\nToday only');
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(button('Phân tích kiểu chữ'));
  const post = api.calls.find((c) => c.key.startsWith('POST'));
  expect(JSON.parse(String(post?.init?.body))).toEqual({
    mask_id: MASK,
    text: 'Grand Sale\nToday only',
  });
  expect(mounted.container.textContent).toContain('Đang phân tích kiểu chữ');
});

it('saves a typed value as a user override and marks it confirmed', async () => {
  let current = analysis();
  const api = stubApi(
    handlers([current], {
      [`PATCH ${base}/typography-analyses/${ANALYSIS}/overrides`]: () => {
        current = analysis({
          overrides: { font_size_px: 60 },
          effective: {
            ...estimated,
            font_size_px: prop(60, 'user_confirmed', 1, { source: 'user' }),
          },
        });
        return json(current);
      },
      [`GET ${base}/assets/${ASSET_ID}/typography-analyses`]: () => json([current]),
    }),
  );
  mounted = await mount(<TypographyPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  await typeInto(field('font_size_px'), '60');

  const patch = api.calls.find((c) => c.key.startsWith('PATCH'));
  expect(JSON.parse(String(patch?.init?.body))).toEqual({ overrides: { font_size_px: 60 } });
  expect(q('[data-testid=prop-font_size_px]').textContent).toContain('Bạn đã xác nhận');
  expect(q('[data-testid=prop-font_size_px]').textContent).toContain('Về ước đoán');
  // the estimate is still what the algorithm said, other rows are unchanged
  expect(q('[data-testid=prop-fill_color]').textContent).toContain('Đo được');
});

it('chooses a font candidate (font, size and spacing together) and can drop an override', async () => {
  const api = stubApi(
    handlers(
      [
        analysis({
          overrides: { fill_color: '#ff0000' },
          effective: { ...estimated, fill_color: prop('#ff0000', 'user_confirmed', 1) },
        }),
      ],
      {
        [`PATCH ${base}/typography-analyses/${ANALYSIS}/overrides`]: () => json(analysis()),
      },
    ),
  );
  mounted = await mount(<TypographyPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  const second = [...q('[aria-label="Font gợi ý"]').querySelectorAll('li')][1] as HTMLElement;
  await click(byText(second, 'button', 'Dùng font này'));
  let patch = api.calls.filter((c) => c.key.startsWith('PATCH')).at(-1);
  expect(JSON.parse(String(patch?.init?.body))).toEqual({
    overrides: { font_ref: 'sansbold', font_size_px: 56.2, letter_spacing_px: 0.1 },
  });
  await click(byText(q('[data-testid=prop-fill_color]'), 'button', 'Về ước đoán'));
  patch = api.calls.filter((c) => c.key.startsWith('PATCH')).at(-1);
  expect(JSON.parse(String(patch?.init?.body))).toEqual({ overrides: { fill_color: null } });
});

it('confirms the typography and shows when', async () => {
  let current = analysis();
  const api = stubApi(
    handlers([current], {
      [`PUT ${base}/typography-analyses/${ANALYSIS}/confirmation`]: () => {
        current = analysis({ confirmed_at: '2026-12-04T11:00:00.000Z' });
        return json(current);
      },
      [`GET ${base}/assets/${ASSET_ID}/typography-analyses`]: () => json([current]),
    }),
  );
  mounted = await mount(<TypographyPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  expect(mounted.container.textContent).toContain('Chưa xác nhận');
  await click(button('Xác nhận kiểu chữ'));
  expect(JSON.parse(String(api.calls.find((c) => c.key.startsWith('PUT'))?.init?.body))).toEqual({
    confirmed: true,
  });
  expect(q('[data-testid=confirmed]').textContent).toContain('Bạn đã xác nhận');
});

it('says why nothing could be matched and reports a missing font instead of hiding it', async () => {
  stubApi(
    handlers(
      [
        analysis({
          candidates: [],
          observations: {
            ...analysis().observations,
            warnings: ['line_count_mismatch'],
            fonts_considered: 0,
          },
        }),
      ],
      {
        [`GET ${base}/typography-analyses/${ANALYSIS}/render`]: () =>
          json({ error: { code: 'font_missing', message: 'missing' } }, 409),
      },
    ),
  );
  mounted = await mount(<TypographyPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  expect(mounted.container.textContent).toContain('Số dòng chữ trong ảnh khác');
  expect(mounted.container.textContent).toContain('Font đã chọn không còn trên máy này');
  expect(q('[data-testid=crop-compare] img')).toBeNull(); // no substitute drawing
});

it('shows a failed analysis and asks for a mask when there is none', async () => {
  stubApi({
    ...handlers([
      analysis({
        status: 'failed',
        error_message: 'Lỗi thử',
        estimated: {},
        effective: {},
        candidates: [],
      }),
    ]),
    [`GET ${base}/assets/${ASSET_ID}/text-masks`]: () => json([]),
  });
  mounted = await mount(<TypographyPage projectId={PROJECT_ID} assetId={ASSET_ID} />);
  await settle();
  expect(mounted.container.textContent).toContain('Phân tích thất bại: Lỗi thử');
  expect(mounted.container.textContent).toContain('Chưa có mặt nạ chữ');
});
