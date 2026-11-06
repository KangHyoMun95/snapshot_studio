import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // monorepo: để standalone trace được cả packages/shared
  outputFileTracingRoot: path.join(here, '../../'),
  transpilePackages: ['@snapshot/shared'],
  reactStrictMode: true,
};

export default nextConfig;
