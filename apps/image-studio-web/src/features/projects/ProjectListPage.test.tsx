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
  type,
  type Mounted,
} from '@/test-utils';
import { ProjectListPage } from './ProjectListPage';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

const ID = 'b'.repeat(32);
const project = (name: string) => ({
  id: ID,
  name,
  description: null,
  schema_version: 1,
  created_at: '2026-12-04T00:00:00.000Z',
  updated_at: '2026-12-04T00:00:00.000Z',
});

it('shows loading, then the empty state', async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  stubApi({ 'GET /api/v1/projects': async () => (await gate, json([])) });
  mounted = await mount(<ProjectListPage />);
  expect(mounted.container.textContent).toContain('Đang tải dự án…');
  release();
  await settle();
  expect(mounted.container.textContent).toContain('Chưa có dự án nào');
});

it('shows an error with retry when loading fails', async () => {
  let calls = 0;
  stubApi({
    'GET /api/v1/projects': () => {
      calls += 1;
      return calls === 1 ? apiError(500, 'internal_error') : json([project('Poster')]);
    },
  });
  mounted = await mount(<ProjectListPage />);
  await settle();
  expect(mounted.container.querySelector('[role=alert]')?.textContent).toContain('Đã xảy ra lỗi');

  await click(byText(mounted.container, '[role=alert] button', 'Thử lại'));
  expect(mounted.container.textContent).toContain('Poster');
});

it('creates a project and reloads the list', async () => {
  let projects: ReturnType<typeof project>[] = [];
  const api = stubApi({
    'GET /api/v1/projects': () => json(projects),
    'POST /api/v1/projects': (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { name: string };
      projects = [project(body.name)];
      return json(projects[0], 201);
    },
  });
  mounted = await mount(<ProjectListPage />);
  await settle();

  await type(mounted.container.querySelector('input'), '  Banner  ');
  await click(byText(mounted.container, 'button', 'Tạo dự án'));

  const post = api.calls.find((call) => call.key === 'POST /api/v1/projects');
  expect(JSON.parse(String(post?.init?.body))).toMatchObject({ name: 'Banner' });
  expect(mounted.container.textContent).toContain('Banner');
});

it('renames a project', async () => {
  let name = 'Poster';
  const api = stubApi({
    'GET /api/v1/projects': () => json([project(name)]),
    [`PATCH /api/v1/projects/${ID}`]: (_url, init) => {
      name = (JSON.parse(String(init?.body)) as { name: string }).name;
      return json(project(name));
    },
  });
  mounted = await mount(<ProjectListPage />);
  await settle();

  await click(byText(mounted.container, 'button', 'Đổi tên'));
  const input = mounted.container.querySelector<HTMLInputElement>('li input');
  await type(input, 'Banner');
  await click(byText(mounted.container, 'button', 'Lưu'));

  expect(api.calls.some((call) => call.key === `PATCH /api/v1/projects/${ID}`)).toBe(true);
  expect(mounted.container.querySelector('li a')?.textContent).toBe('Banner');
});

it('deletes only after confirmation', async () => {
  let projects = [project('Poster')];
  const api = stubApi({
    'GET /api/v1/projects': () => json(projects),
    [`DELETE /api/v1/projects/${ID}`]: () => {
      projects = [];
      return noContent();
    },
  });
  mounted = await mount(<ProjectListPage />);
  await settle();

  await click(mounted.container.querySelector('button[aria-label="Xóa dự án Poster"]'));
  const dialog = document.querySelector('[role=alertdialog]');
  expect(dialog?.textContent).toContain('Poster');
  expect(api.calls.some((call) => call.key.startsWith('DELETE'))).toBe(false);

  await click(byText(document.body, '[role=alertdialog] button', 'Hủy'));
  expect(document.querySelector('[role=alertdialog]')).toBeNull();
  expect(api.calls.some((call) => call.key.startsWith('DELETE'))).toBe(false);

  await click(mounted.container.querySelector('button[aria-label="Xóa dự án Poster"]'));
  await click(byText(document.body, '[role=alertdialog] button', 'Xóa dự án'));
  expect(api.calls.some((call) => call.key === `DELETE /api/v1/projects/${ID}`)).toBe(true);
  expect(mounted.container.textContent).toContain('Chưa có dự án nào');
});
