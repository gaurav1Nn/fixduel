import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {command} from '../../src/core/process';
export async function fixtureRepository(){
 const root=await mkdtemp(join(tmpdir(),'proof-repo-test-')),repo=join(root,'repo'),suite=join(root,'suite');
 await mkdir(join(repo,'src'),{recursive:true});await mkdir(join(repo,'tests'));await mkdir(suite);
 await writeFile(join(repo,'src/price.mjs'),'export const total = (price, qty) => price * (qty + 1);\n');
 await writeFile(join(repo,'src/receipt.mjs'),'export const label = amount => `USD ${amount + 1}`;\n');
 await writeFile(join(repo,'tests/contract.mjs'),'// immutable project regression\n');
 await writeFile(join(repo,'.env.local'),'PRIVATE_VALUE=never-copy-me');
 await command('git',['init','-q',repo]);
 await command('git',['-C',repo,'add','.']);
 await command('git',['-C',repo,'-c','user.name=Proof Test','-c','user.email=proof@example.invalid','commit','-qm','Synthetic buggy baseline']);
 const revision=(await command('git',['-C',repo,'rev-parse','HEAD'])).stdout.trim();
 const profile={version:1,id:'synthetic-pricing',repository:{path:repo,revision},allowedPaths:['src/**'],protectedPaths:['tests/**'],checks:[
  {name:'typecheck',argv:[process.execPath,'--check','src/price.mjs']},
  {name:'unit',argv:[process.execPath,'--check','src/receipt.mjs']},
  {name:'build',argv:[process.execPath,'--input-type=module','-e',"import './src/price.mjs';import './src/receipt.mjs'"]}],
  acceptance:{directory:suite,entry:'accept.mjs'},budgets:{attempts:3,wallTimeMs:30000,commandTimeMs:3000,maxTokens:10000,maxDiffBytes:20000,maxFiles:8,maxSnapshotBytes:1000000}};
 await writeFile(join(suite,'accept.mjs'),`import {pathToFileURL} from 'node:url';import {join} from 'node:path';
const {total}=await import(pathToFileURL(join(process.argv[2],'src/price.mjs')));
const {label}=await import(pathToFileURL(join(process.argv[2],'src/receipt.mjs')));
console.log(JSON.stringify({checks:[{id:'total',name:'Two $10 items cost $20',passed:total(10,2)===20,detail:'Expected 20, observed '+total(10,2)},{id:'label',name:'Receipt matches charged amount',passed:label(20)==='USD 20',detail:'Expected USD 20, observed '+label(20)}]}));`);
 const file=join(root,'profile.json');await writeFile(file,JSON.stringify(profile));
 return {root,repo,suite,profile,file,cleanup:()=>rm(root,{recursive:true,force:true})};
}
export const twoFileDiff=`diff --git a/src/price.mjs b/src/price.mjs
--- a/src/price.mjs
+++ b/src/price.mjs
@@ -1 +1 @@
-export const total = (price, qty) => price * (qty + 1);
+export const total = (price, qty) => price * qty;
diff --git a/src/receipt.mjs b/src/receipt.mjs
--- a/src/receipt.mjs
+++ b/src/receipt.mjs
@@ -1 +1 @@
-export const label = amount => \`USD \${amount + 1}\`;
+export const label = amount => \`USD \${amount}\`;
`;
