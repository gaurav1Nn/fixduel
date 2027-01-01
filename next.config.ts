import type { NextConfig } from 'next';
const config: NextConfig = {
  output: 'standalone',
  distDir: process.env.NODE_ENV === 'development' ? '.next-dev' : '.next',
  serverExternalPackages: ['playwright', '@playwright/test'],
  outputFileTracingExcludes: {
    '/*': ['./.proof/**/*', './.git/**/*', './.env*', './repository-adapter-delivery/**/*'],
    'next-server': ['./.proof/**/*', './.git/**/*', './.env*', './repository-adapter-delivery/**/*'],
  },
};
export default config;
