import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@docchat/shared'],
  output: 'standalone',
};

export default nextConfig;
