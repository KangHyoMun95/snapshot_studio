import { expect, it } from 'vitest';
import { parseRoute } from '@/hooks/use-hash-route';
import { formatBytes } from './format';

it('formats byte sizes', () => {
  expect(formatBytes(512)).toBe('512 B');
  expect(formatBytes(2048)).toBe('2.00 KB');
  expect(formatBytes(5 * 1024 * 1024)).toBe('5.00 MB');
  expect(formatBytes(123 * 1024 * 1024)).toBe('123.0 MB');
});

it('parses hash routes and falls back to the project list', () => {
  const id = 'e'.repeat(32);
  expect(parseRoute(`#/projects/${id}`)).toEqual({ name: 'project', projectId: id });
  expect(parseRoute('#/projects/../../etc')).toEqual({ name: 'projects' });
  expect(parseRoute('')).toEqual({ name: 'projects' });
});

it('parses the segmentation and review routes', () => {
  const p = 'e'.repeat(32);
  const a = 'f'.repeat(32);
  expect(parseRoute(`#/projects/${p}/assets/${a}/segment`)).toEqual({
    name: 'segment',
    projectId: p,
    assetId: a,
  });
  expect(parseRoute(`#/projects/${p}/assets/${a}`)).toEqual({
    name: 'review',
    projectId: p,
    assetId: a,
  });
  expect(parseRoute(`#/projects/${p}/assets/${a}/segment/x`)).toEqual({ name: 'projects' });
});

it('parses the text mask route', () => {
  const p = 'e'.repeat(32);
  const a = 'f'.repeat(32);
  expect(parseRoute(`#/projects/${p}/assets/${a}/text-mask`)).toEqual({
    name: 'textmask',
    projectId: p,
    assetId: a,
  });
  expect(parseRoute(`#/projects/${p}/assets/${a}/text-mask/x`)).toEqual({ name: 'projects' });
});

it('parses the reconstruction route', () => {
  const p = 'e'.repeat(32);
  const a = 'f'.repeat(32);
  expect(parseRoute(`#/projects/${p}/assets/${a}/reconstruct`)).toEqual({
    name: 'reconstruct',
    projectId: p,
    assetId: a,
  });
});

it('parses the typography route', () => {
  const p = 'e'.repeat(32);
  const a = 'f'.repeat(32);
  expect(parseRoute(`#/projects/${p}/assets/${a}/typography`)).toEqual({
    name: 'typography',
    projectId: p,
    assetId: a,
  });
});
