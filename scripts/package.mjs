import { cp,mkdir,rm } from 'node:fs/promises';
await mkdir('.next/standalone/.next',{recursive:true});
await cp('.next/static','.next/standalone/.next/static',{recursive:true});
await cp('fixtures','.next/standalone/fixtures',{recursive:true});
// Playwright loads browser metadata and driver assets dynamically. Next's
// static tracer does not capture all of them, so retain the complete packages.
for(const pkg of ['@playwright/test','playwright','playwright-core'])await cp(`node_modules/${pkg}`,`.next/standalone/node_modules/${pkg}`,{recursive:true});
try{await cp('tools','.next/standalone/tools',{recursive:true});}catch(e){if(e.code!=='ENOENT')throw e;}
for(const path of ['.env','.env.production','.env.local','.proof','.git'])await rm(`.next/standalone/${path}`,{recursive:true,force:true});
console.log('Standalone app packaged with static assets and owned fixture. Runtime secrets and run data excluded.');
