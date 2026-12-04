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
