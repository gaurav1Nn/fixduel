import {readFile,readdir,lstat,symlink,mkdir} from 'node:fs/promises';
import {join,dirname,resolve,extname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import ts from '/private/tmp/proof-repository-adapter/node_modules/typescript/lib/typescript.js';
const [stage,requested]=process.argv.slice(2),root=requested||process.cwd();
try{await lstat(join(root,'node_modules'));}catch{await symlink('/private/tmp/proof-currencyconverter-source/node_modules',join(root,'node_modules'),'dir');}
if(stage==='syntax'){
 const files=[];async function walk(dir){for(const name of await readdir(dir)){const file=join(dir,name),stat=await lstat(file);if(stat.isDirectory())await walk(file);else if(/\.(js|jsx)$/.test(file))files.push(file);}}await walk(join(root,'src'));
 for(const file of files){const code=await readFile(file,'utf8'),result=ts.transpileModule(code,{fileName:file,reportDiagnostics:true,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}});
  const errors=(result.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error);if(errors.length)throw new Error(ts.formatDiagnosticsWithColorAndContext(errors,{getCurrentDirectory:()=>root,getCanonicalFileName:f=>f,getNewLine:()=>"\n"}));
  for(const match of code.matchAll(/(?:from\s*|import\s*)['"](\.[^'"]+)['"]/g)){
   const path=resolve(dirname(file),match[1]),possibilities=[path,path+'.js',path+'.jsx',join(path,'index.js'),join(path,'index.jsx')];let found=false;
   for(const candidate of possibilities){try{const names=await readdir(dirname(candidate));if(names.includes(candidate.split('/').at(-1))&&(await lstat(candidate)).isFile()){found=true;break;}}catch{}}
   if(!found)throw new Error('Import does not resolve with exact filename casing: '+match[1]+' in '+file.slice(root.length+1));
  }
 }
 console.log('JavaScript/JSX syntax and exact-case imports passed. No semantic type-checking contract exists in this JavaScript project.');
}else if(stage==='unit'){
 const result=spawnSync(process.execPath,[join(dirname(fileURLToPath(import.meta.url)),'accept.mjs'),root,'--hook-only'],{cwd:root,env:process.env,encoding:'utf8'});process.stdout.write(result.stdout||'');process.stderr.write(result.stderr||'');process.exitCode=result.status??1;
}else if(stage==='build'){
 const result=spawnSync(process.execPath,['/private/tmp/proof-currencyconverter-source/node_modules/vite/bin/vite.js','build'],{cwd:root,env:process.env,encoding:'utf8'});process.stdout.write(result.stdout||'');process.stderr.write(result.stderr||'');process.exitCode=result.status??1;
}else throw new Error('Unknown check stage');
