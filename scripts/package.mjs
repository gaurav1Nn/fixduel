import { cp,mkdir,rm } from 'node:fs/promises';
await mkdir('.next/standalone/.next',{recursive:true});
await cp('.next/static','.next/standalone/.next/static',{recursive:true});
await cp('fixtures','.next/standalone/fixtures',{recursive:true});
for(const path of ['.env','.env.production','.env.local','.proof','.git'])await rm(`.next/standalone/${path}`,{recursive:true,force:true});
console.log('Standalone app packaged with static assets and owned fixture. Runtime secrets and run data excluded.');
