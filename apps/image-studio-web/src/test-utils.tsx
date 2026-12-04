import type { ReactElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi } from 'vitest';

export interface Mounted {
  container: HTMLDivElement;
  unmount: () => void;
}

export async function mount(element: ReactElement): Promise<Mounted> {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.append(container);
  const root: Root = createRoot(container);
  await act(async () => root.render(element));
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

export async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

export async function click(element: Element | null | undefined): Promise<void> {
  if (!element) throw new Error('Element to click was not found');
  await act(async () => (element as HTMLElement).click());
  await settle();
}

export async function type(input: HTMLInputElement | null, value: string): Promise<void> {
  if (!input) throw new Error('Input was not found');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

export function byText(container: ParentNode, selector: string, text: string): HTMLElement | null {
  return (
    Array.from(container.querySelectorAll<HTMLElement>(selector)).find(
      (element) => element.textContent?.trim() === text,
    ) ?? null
  );
}

type Handler = (url: URL, init?: RequestInit) => Response | Promise<Response>;

/** Stubs fetch. Handlers are matched by `METHOD pathname`; unmatched requests fail the test. */
export function stubApi(handlers: Record<string, Handler>) {
  const calls: { key: string; init?: RequestInit }[] = [];
  const fetchMock = vi.fn(async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    const key = `${init?.method ?? 'GET'} ${url.pathname}`;
    calls.push({ key, init });
    const handler = handlers[key];
    if (!handler) throw new Error(`Unexpected request: ${key}`);
    return handler(url, init);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls };
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const apiError = (status: number, code: string, message = code) =>
  json({ error: { code, message } }, status);

export const noContent = () => new Response(null, { status: 204 });
