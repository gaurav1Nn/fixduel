import {mkdir,writeFile,copyFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {BOOKING_CRITERIA} from '../core/types';
import {git} from './workspace';

export async function prepareBookingProfile(directory:string){
  const root=resolve(/*turbopackIgnore: true*/ directory),source=join(root,'source'),suite=join(root,'acceptance');
  await mkdir(root);await mkdir(source);await mkdir(suite);await mkdir(join(source,'tests'));await mkdir(join(source,'scripts'));
  for(const name of ['booking.mjs','server.mjs'])await copyFile(resolve('fixtures/booking',name),join(source,name));
  await copyFile(resolve('fixtures/repository/booking-acceptance.mjs'),join(suite,'accept.mjs'));
  await writeFile(join(source,'package.json'),JSON.stringify({name:'fixduel-owned-booking',private:true,type:'module'}));
  await writeFile(join(source,'tests/contract.mjs'),`import {test} from 'node:test';import assert from 'node:assert/strict';import {BookingService} from '../booking.mjs';test('reservation and cancellation preserve ownership',async()=>{const service=new BookingService(':memory:');try{const result=await service.reserve('alice','one');assert.equal(result.status,201);assert.equal((await service.cancel('bob',result.booking.id)).status,403);assert.equal((await service.cancel('alice',result.booking.id)).status,200);assert.equal(service.state().available,1);}finally{service.db.close();}});`);
  await writeFile(join(source,'scripts/build.mjs'),`import {mkdir,copyFile} from 'node:fs/promises';import {spawnSync} from 'node:child_process';await mkdir('dist',{recursive:true});for(const file of ['booking.mjs','server.mjs']){await copyFile(file,'dist/'+file);const result=spawnSync(process.execPath,['--check','dist/'+file],{stdio:'inherit'});if(result.status!==0)process.exit(result.status??1);}`);
  await git(source,['init','-q']);await git(source,['add','.']);await git(source,['-c','user.name=Fixduel','-c','user.email=fixduel@example.invalid','commit','-qm','Owned booking baseline']);
  const revision=(await git(source,['rev-parse','HEAD'])).trim();
  const compiler=createRequire(import.meta.url).resolve('typescript/bin/tsc');
  const profile=join(root,'profile.json');
  await writeFile(profile,JSON.stringify({version:1,id:'owned-booking',repository:{path:source,revision},allowedPaths:['booking.mjs'],protectedPaths:['server.mjs','tests/**','scripts/**'],checks:[
    {name:'typecheck',argv:[process.execPath,compiler,'--allowJs','--checkJs','--noEmit','--skipLibCheck','--target','ES2022','--module','NodeNext','--moduleResolution','NodeNext','--typeRoots',resolve('node_modules/@types'),'booking.mjs','server.mjs']},
    {name:'unit',argv:[process.execPath,'--test','tests/contract.mjs']},
    {name:'build',argv:[process.execPath,'scripts/build.mjs']}],acceptance:{directory:suite,entry:'accept.mjs'},budgets:{attempts:3,wallTimeMs:600000,commandTimeMs:30000,maxTokens:200000,maxDiffBytes:150000,maxFiles:4,maxSnapshotBytes:1000000}},null,2),{mode:0o600});
  const catalog=join(root,'catalog.json');await writeFile(catalog,JSON.stringify([{name:'Owned booking repository',profile,criteria:BOOKING_CRITERIA}],null,2),{mode:0o600});
  return {profile,catalog,source,revision};
}
