import type { NextConfig } from 'next';
const config: NextConfig = { output: 'standalone',distDir:process.env.NODE_ENV==='development'?'.next-dev':'.next', serverExternalPackages: ['playwright', '@playwright/test'],outputFileTracingExcludes:{'/*':['./.proof/**/*','./.git/**/*','./.env*'],'next-server':['./.proof/**/*','./.git/**/*','./.env*']} };
export default config;
