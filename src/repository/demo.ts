import {mkdir,writeFile,readFile,copyFile} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {createRequire} from 'node:module';
import {createTwoFilesPatch} from 'diff';
import {git} from './workspace';
import type {RepairAgent} from './engine';
export const demoCases=['quantity-receipt','rounding','zero-quantity'] as const;
export type DemoCase=typeof demoCases[number];
const priceDoc='/** @param {number} price @param {number} qty */\n',receiptDoc='/** @param {number} amount */\n';
const corrected={'src/price.mjs':priceDoc+'export const total = (price, qty) => Math.round(price * qty * 100) / 100;\n','src/receipt.mjs':receiptDoc+'export const label = amount => `USD ${amount}`;\n'};
export async function prepareDemo(directory:string,kind:DemoCase){
 await mkdir(directory,{mode:0o700});const repo=join(directory,'source'),suite=join(directory,'acceptance');await mkdir(join(repo,'src'),{recursive:true});await mkdir(join(repo,'tests'));await mkdir(join(repo,'scripts'));await mkdir(suite);
 const expressions={
  'quantity-receipt':['price * (qty + 1)','amount + 1'],
  rounding:['Math.round(price) * qty','Math.round(amount)'],
  'zero-quantity':['price * (qty || 1)','amount || 1'],
 }[kind];
 await writeFile(join(repo,'src/price.mjs'),priceDoc+`export const total = (price, qty) => ${expressions[0]};\n`);
 await writeFile(join(repo,'src/receipt.mjs'),receiptDoc+'export const label = amount => `USD ${'+expressions[1]+'}`;\n');
 await writeFile(join(repo,'package.json'),JSON.stringify({name:'proof-owned-synthetic-fixture',private:true,type:'module'}));
 await writeFile(join(repo,'jsconfig.json'),JSON.stringify({compilerOptions:{checkJs:true,allowJs:true,noEmit:true,skipLibCheck:true,types:[],target:'ES2022',module:'NodeNext',moduleResolution:'NodeNext'},include:['src/**/*.mjs']}));
 await writeFile(join(repo,'tests/unit.mjs'),`import assert from 'node:assert/strict';import {test} from 'node:test';import {total} from '../src/price.mjs';import {label} from '../src/receipt.mjs';test('quantity and receipt contract',()=>{assert.equal(total(10,2),20);assert.equal(label(20),'USD 20');assert.equal(total(10,0),0);});`);
 await writeFile(join(repo,'scripts/build.mjs'),`import {mkdir,copyFile} from 'node:fs/promises';await mkdir('dist',{recursive:true});for(const f of ['price.mjs','receipt.mjs'])await copyFile('src/'+f,'dist/'+f);`);
 await copyFile(resolve('fixtures/repository/accept.mjs'),join(suite,'accept.mjs'));
 await git(repo,['init','-q']);await git(repo,['add','.']);await git(repo,['-c','user.name=Proof Synthetic','-c','user.email=proof@example.invalid','commit','-qm',`Synthetic regression: ${kind}`]);
 const revision=(await git(repo,['rev-parse','HEAD'])).trim();
 const compiler=createRequire(import.meta.url).resolve('typescript/bin/tsc');
 const profile={version:1,id:kind,repository:{path:repo,revision},allowedPaths:['src/**'],protectedPaths:['tests/**','scripts/**','jsconfig.json'],checks:[{name:'typecheck',argv:[process.execPath,compiler,'--project','jsconfig.json']},{name:'unit',argv:[process.execPath,'--test','tests/unit.mjs']},{name:'build',argv:[process.execPath,'scripts/build.mjs']}],acceptance:{directory:suite,entry:'accept.mjs'},budgets:{attempts:3,wallTimeMs:600000,commandTimeMs:10000,maxTokens:200000,maxDiffBytes:30000,maxFiles:8,maxSnapshotBytes:1000000}};
 const file=join(directory,'profile.json');await writeFile(file,JSON.stringify(profile,null,2));return {file,repo};
}
export const scriptedDemoAgent:RepairAgent=async input=>{
 const diffs=[];for(const [path,content] of Object.entries(corrected)){const source=await readFile(join(input.workspace,path),'utf8');if(source!==content)diffs.push(`diff --git a/${path} b/${path}\n`+createTwoFilesPatch('a/'+path,'b/'+path,source,content));}
 return {diff:diffs.join('\n'),summary:'Scripted integration proposal: correct quantity calculations and receipt amounts.',tokens:1,model:'Scripted integration test (no model call)'};
};
