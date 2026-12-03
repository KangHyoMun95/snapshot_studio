import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from './App';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('renders the workspace and confirms API connectivity', async () => {
  const fetchHealth = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ status: 'ok' }),
  });
  vi.stubGlobal('fetch', fetchHealth);

  act(() => root.render(<App />));

  expect(container.querySelector('h1')?.textContent).toBe('Xưởng tái tạo ảnh');
  expect(container.querySelector('main h2')?.textContent).toBe('Không gian làm việc');
  expect(container.querySelector('[role=status]')?.textContent).toBe('Đang kiểm tra kết nối…');
  await act(async () => {
    await fetchHealth.mock.results[0]?.value;
  });
  expect(fetchHealth.mock.calls[0]?.[0].pathname).toBe('/api/v1/health');
  expect(container.querySelector('[role=status]')?.textContent).toBe('Đã kết nối máy chủ');
});

it('shows a retry action and recovers from a failed connection', async () => {
  const fetchHealth = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('Network error'))
    .mockResolvedValueOnce({ ok: true, json: async () => ({ status: 'ok' }) });
  vi.stubGlobal('fetch', fetchHealth);

  await act(async () => root.render(<App />));

  expect(container.querySelector('[role=status]')?.textContent).toBe('Không thể kết nối máy chủ');
  const retry = container.querySelector('button');
  expect(retry?.textContent).toBe('Thử lại');
  await act(async () => retry?.click());

  expect(fetchHealth).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[role=status]')?.textContent).toBe('Đã kết nối máy chủ');
});
