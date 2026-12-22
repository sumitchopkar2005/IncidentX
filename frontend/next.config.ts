import fs from 'fs';
import path from 'path';
import type { NextConfig } from 'next';

const backendUrl = process.env.BACKEND_INTERNAL_URL ?? 'http://127.0.0.1:5000';
// Local development has a root package.json; the Docker image contains only the frontend.
const workspaceRoot = fs.existsSync(path.resolve(__dirname, '..', 'package.json')) ? path.resolve(__dirname, '..') : __dirname;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  outputFileTracingRoot: workspaceRoot,
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${backendUrl}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
