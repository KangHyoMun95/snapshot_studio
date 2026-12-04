import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  apiError,
  byText,
  click,
  json,
  mount,
  noContent,
  settle,
  stubApi,
  type Mounted,
} from '@/test-utils';
import { ProjectDetailPage } from './ProjectDetailPage';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

const PROJECT_ID = 'c'.repeat(32);
const ASSET_ID = 'd'.repeat(32);
const project = {
  id: PROJECT_ID,
  name: 'Poster',
  description: 'Mô tả',
  schema_version: 1,
  created_at: '2026-12-04T00:00:00.000Z',
  updated_at: '2026-12-04T00:00:00.000Z',
};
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
  content_url: `/api/v1/projects/${PROJECT_ID}/assets/${ASSET_ID}/content`,
};
const assetsPath = `/api/v1/projects/${PROJECT_ID}/assets`;

async function chooseFiles(input: HTMLInputElement, files: File[]) {
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
}

it('shows gallery, preview and metadata for the selected image', async () => {
  stubApi({
    [`GET /api/v1/projects/${PROJECT_ID}`]: () => json(project),
    [`GET ${assetsPath}`]: () => json([asset]),
  });
  mounted = await mount(<ProjectDetailPage projectId={PROJECT_ID} />);
  await settle();
  const { container } = mounted;

  expect(container.textContent).toContain('Chọn một ảnh để xem chi tiết');
  await click(container.querySelector('button[aria-label="Chọn ảnh photo.png"]'));

  const preview = container.querySelector<HTMLImageElement>('aside img');
  expect(preview?.src).toContain(asset.content_url);
  const details = container.querySelector('aside dl')?.textContent ?? '';
  expect(details).toContain('640 × 480 px');
  expect(details).toContain('2.00 KB');
  expect(details).toContain('f'.repeat(64));
});

it('uploads images and reports a rejected file in Vietnamese', async () => {
  let assets: (typeof asset)[] = [];
  const uploads: File[] = [];
  stubApi({
    [`GET /api/v1/projects/${PROJECT_ID}`]: () => json(project),
    [`GET ${assetsPath}`]: () => json(assets),
    [`POST ${assetsPath}`]: (_url, init) => {
      const file = (init?.body as FormData).get('file') as File;
      uploads.push(file);
      if (file.name === 'broken.png') return apiError(422, 'invalid_image');
      assets = [asset];
      return json(asset, 201);
    },
  });
  mounted = await mount(<ProjectDetailPage projectId={PROJECT_ID} />);
  await settle();
  expect(mounted.container.textContent).toContain('Chưa có ảnh nào');

  const input = mounted.container.querySelector<HTMLInputElement>('input[type=file]');
  await chooseFiles(input as HTMLInputElement, [
    new File(['x'], 'photo.png', { type: 'image/png' }),
    new File(['y'], 'broken.png', { type: 'image/png' }),
  ]);

  expect(uploads.map((file) => file.name)).toEqual(['photo.png', 'broken.png']);
  expect(mounted.container.querySelector('[role=alert]')?.textContent).toBe(
    'broken.png: Tệp không phải ảnh hợp lệ hoặc đã bị hỏng.',
  );
  expect(mounted.container.querySelector('aside dl')?.textContent).toContain('photo.png');
});

it('asks for confirmation before deleting an image', async () => {
  let assets = [asset];
  const api = stubApi({
    [`GET /api/v1/projects/${PROJECT_ID}`]: () => json(project),
    [`GET ${assetsPath}`]: () => json(assets),
    [`DELETE ${assetsPath}/${ASSET_ID}`]: () => {
      assets = [];
      return noContent();
    },
  });
  mounted = await mount(<ProjectDetailPage projectId={PROJECT_ID} />);
  await settle();
  await click(mounted.container.querySelector('button[aria-label="Chọn ảnh photo.png"]'));

  await click(byText(mounted.container, 'aside button', 'Xóa ảnh'));
  expect(api.calls.some((call) => call.key.startsWith('DELETE'))).toBe(false);
  await click(byText(document.body, '[role=alertdialog] button', 'Xóa ảnh'));

  expect(api.calls.some((call) => call.key.startsWith('DELETE'))).toBe(true);
  expect(mounted.container.textContent).toContain('Chưa có ảnh nào');
});

it('reports a missing project', async () => {
  stubApi({ [`GET /api/v1/projects/${PROJECT_ID}`]: () => apiError(404, 'project_not_found') });
  mounted = await mount(<ProjectDetailPage projectId={PROJECT_ID} />);
  await settle();
  expect(mounted.container.querySelector('[role=alert]')?.textContent).toContain(
    'Không tìm thấy dự án',
  );
});
