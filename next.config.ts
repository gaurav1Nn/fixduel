import type { NextConfig } from 'next';
const config: NextConfig = { output: 'standalone', serverExternalPackages: ['playwright', '@playwright/test'] };
export default config;
