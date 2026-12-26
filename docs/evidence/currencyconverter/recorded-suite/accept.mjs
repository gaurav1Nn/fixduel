import {createServer} from '/private/tmp/proof-currencyconverter-source/node_modules/vite/dist/node/index.js';
import {chromium} from '/private/tmp/proof-repository-adapter/node_modules/playwright/index.mjs';
import {mkdir,symlink,lstat} from 'node:fs/promises';
import {join} from 'node:path';
const root=process.argv[2],hookOnly=process.argv.includes('--hook-only');
if(!root)throw new Error('Candidate path required');
try{await lstat(join(root,'node_modules'));}catch{await symlink('/private/tmp/proof-currencyconverter-source/node_modules',join(root,'node_modules'),'dir');}
const cache=join(process.env.HOME||'/private/tmp','proof-vite-cache');await mkdir(cache,{recursive:true});
const hookModule=`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import useCurrencyInfo from '/src/hooks/usecurrencyinfo.js';function Harness(){const [base,setBase]=useState('usd');window.__proofSetBase=setBase;const state=useCurrencyInfo(base);window.__proofState={...state,error:state.error?String(state.error.message||state.error):null};return React.createElement('output',{id:'proof-hook-state'},JSON.stringify(window.__proofState));}createRoot(document.getElementById('proof-root')).render(React.createElement(Harness));`;
const plugin={name:'proof-external-hook-checks',resolveId(id){if(id==='virtual:proof-hook')return '\0virtual:proof-hook';},load(id){if(id==='\0virtual:proof-hook')return hookModule;},configureServer(server){server.middlewares.use((req,res,next)=>{if(req.url==='/__proof_hook'){res.setHeader('Content-Type','text/html');res.end('<div id="proof-root"></div><script type="module" src="/@id/__x00__virtual:proof-hook"></script>');}else next();});}};
const server=await createServer({root,cacheDir:cache,logLevel:'silent',plugins:[plugin],server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false}});
const rates={usd:{usd:1,eur:.8,inr:83,gbp:.7},eur:{usd:1.25,eur:1,inr:100,gbp:.9},inr:{usd:1/83,eur:.01,inr:1,gbp:.009}};
const checks=[];let browser;
const expect=(ok,detail)=>{if(!ok)throw new Error(detail);};
const settle=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
const state=page=>page.evaluate(()=>window.__proofState);
async function scenario(id,name,mode,fn,handler){
 const page=await browser.newPage();page.setDefaultTimeout(1500);let requests=0;
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());if(url.hostname==='127.0.0.1')return route.continue();
  if(url.hostname!=='cdn.jsdelivr.net')return route.abort();
  requests++;const base=/\/([a-z]{3})\.json/.exec(url.pathname)?.[1]||'unknown';
  if(handler&&await handler({route,base,number:requests})===true)return;
  return route.fulfill({json:{date:'controlled-fixture',[base]:rates[base]||{}}}).catch(()=>{});
 });
 try{await page.goto(origin+(mode==='hook'?'/__proof_hook':''));if(mode==='hook')await page.waitForFunction(()=>typeof window.__proofSetBase==='function');await fn(page);checks.push({id,name,passed:true,detail:'Passed against controlled exchange-rate responses.'});}
 catch(e){checks.push({id,name,passed:false,detail:e.message.slice(0,1800)});}
 finally{await page.close();}
}
let origin;
try{
 await server.listen();origin=`http://127.0.0.1:${server.httpServer.address().port}`;browser=await chromium.launch({headless:true,executablePath:'/Users/gauravnilawar/Library/Caches/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-mac-arm64/chrome-headless-shell'});
 if(!hookOnly){
 await scenario('currency-options','Selectors contain currency codes rather than hook metadata','app',async page=>{
  await page.getByLabel('From',{exact:true}).waitFor();await settle(page);const options=await page.locator('select').first().locator('option').allTextContents();expect(['usd','eur','inr','gbp'].every(x=>options.includes(x))&&!options.includes('loading'),'Expected usd/eur/inr/gbp; observed '+JSON.stringify(options));
 });
 await scenario('usd-conversion','USD conversions use the supplied rate for different amounts','app',async page=>{
  await page.locator('select').nth(1).selectOption('inr');for(const [amount,want] of [[10,830],[7,581]]){await page.getByLabel('From',{exact:true}).fill(String(amount));await page.getByRole('button',{name:'Convert USD to INR'}).click();const got=Number(await page.getByLabel('To',{exact:true}).inputValue());expect(got===want,`Expected ${want}, observed ${got}`);}
 });
 await scenario('change-base','Changing the source currency recalculates using that base','app',async page=>{
  await page.locator('select').first().selectOption('eur');await page.locator('select').nth(1).selectOption('usd');await page.getByLabel('From',{exact:true}).fill('8');await page.waitForFunction(()=>document.querySelector('select')?.value==='eur');await settle(page);await page.getByRole('button',{name:'Convert EUR to USD'}).click();const got=Number(await page.getByLabel('To',{exact:true}).inputValue());expect(got===10,`Expected 10 USD from 8 EUR at 1.25; observed ${got}`);
 });
 }
 await scenario('hook-usd','The data hook loads the requested USD rate table','hook',async page=>{await page.waitForFunction(()=>window.__proofState?.loading===false&&window.__proofState?.data?.inr===83);});
 await scenario('hook-eur','The data hook fetches EUR rates when its input changes','hook',async page=>{await page.waitForFunction(()=>window.__proofState?.data?.inr===83);await page.evaluate(()=>window.__proofSetBase('eur'));await page.waitForFunction(()=>window.__proofState?.loading===false&&window.__proofState?.data?.usd===1.25);});
 await scenario('http-error','A non-success HTTP response produces an error state','hook',async page=>{await page.waitForFunction(()=>window.__proofState?.loading===false&&Boolean(window.__proofState?.error));},async({route})=>{await route.fulfill({status:503,json:{error:'Controlled temporary failure'}});return true;});
 await scenario('retry','A successful retry clears an earlier request error','hook',async page=>{await page.waitForFunction(()=>Boolean(window.__proofState?.error));await page.evaluate(()=>window.__proofSetBase('eur'));await page.waitForFunction(()=>window.__proofState?.loading===false&&window.__proofState?.data?.usd===1.25&&window.__proofState?.error===null);},async({route,number})=>{if(number===1){await route.abort('failed');return true;}return false;});
 let release,received;const held=new Promise(r=>release=r),started=new Promise(r=>received=r);
 try{await scenario('latest-request','A late previous response cannot overwrite the latest currency','hook',async page=>{await started;await page.evaluate(()=>window.__proofSetBase('eur'));await page.waitForFunction(()=>window.__proofState?.data?.usd===1.25);release();await settle(page);expect((await state(page)).data?.usd===1.25,'An older request replaced the EUR rate table.');},async({route,base})=>{if(base==='usd'){received();await held;await route.fulfill({json:{usd:rates.usd}}).catch(()=>{});return true;}return false;});}finally{release();}
}finally{await browser?.close();await server.close();}
console.log(JSON.stringify({checks}));if(hookOnly&&checks.some(c=>!c.passed))process.exitCode=1;
