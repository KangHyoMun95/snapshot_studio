import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { byText, click, json, mount, settle, stubApi, type Mounted } from '@/test-utils';
import { App } from './App';

const PROJECT_ID = 'a'.repeat(32);
let mounted: Mounted | undefined;

beforeEach(() => {
  window.location.hash = '';
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

const health = () => json({ status: 'ok', service: 'image-studio-api' });
const project = {
  id: PROJECT_ID,
  name: 'Poster',
  description: null,
  schema_version: 1,
  created_at: '2026-12-04T00:00:00.000Z',
  updated_at: '2026-12-04T00:00:00.000Z',
};

it('renders the shell, confirms API connectivity and lists projects', async () => {
  const api = stubApi({
    'GET /api/v1/health': health,
    'GET /api/v1/projects': () => json([project]),
  });
  mounted = await mount(<App />);
  const { container } = mounted;

  expect(container.querySelector('h1')?.textContent).toBe('Xưởng tái tạo ảnh');
  await settle();

  expect(container.querySelector('[role=status]')?.textContent).toBe('Đã kết nối máy chủ');
  expect(container.querySelector('main h2')?.textContent).toBe('Dự án');
  expect(container.querySelector('main li a')?.textContent).toBe('Poster');
  expect(api.calls.map((call) => call.key)).toContain('GET /api/v1/health');
});

it('shows a retry action and recovers from a failed connection', async () => {
  let healthCalls = 0;
  stubApi({
    'GET /api/v1/health': () => {
      healthCalls += 1;
      if (healthCalls === 1) throw new TypeError('Network error');
      return health();
    },
    'GET /api/v1/projects': () => json([]),
  });
  mounted = await mount(<App />);
  await settle();

  const status = () => mounted?.container.querySelector('header [role=status]')?.textContent;
  expect(status()).toBe('Không thể kết nối máy chủ');
  await click(byText(mounted.container, 'header button', 'Thử lại'));

  expect(healthCalls).toBe(2);
  expect(status()).toBe('Đã kết nối máy chủ');
});

it('opens a project from the hash route', async () => {
  window.location.hash = `#/projects/${PROJECT_ID}`;
  stubApi({
    'GET /api/v1/health': health,
    [`GET /api/v1/projects/${PROJECT_ID}`]: () => json(project),
    [`GET /api/v1/projects/${PROJECT_ID}/assets`]: () => json([]),
  });
  mounted = await mount(<App />);
  await settle();

  expect(mounted.container.querySelector('main h2')?.textContent).toBe('Poster');
  expect(mounted.container.textContent).toContain('Chưa có ảnh nào');
});
