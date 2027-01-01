import {pathToFileURL} from 'node:url';
import {chromium,expect} from '@playwright/test';

export function target(args){
  const local=args[0]==='--local';
  if(args.length!==(local?2:1))throw new Error('One origin is required.');
  const raw=args.at(-1);
  const url=new URL(raw);
  const loopback=['127.0.0.1','localhost','[::1]'].includes(url.hostname);
  if((raw!==url.origin&&raw!==url.origin+'/')||
     (local?url.protocol!=='http:'||!loopback:url.protocol!=='https:'||loopback)){
    throw new Error('Invalid verification origin.');
  }
  return {local,origin:url.origin};
}

export async function verifyApi({origin,local},token){
  if(!local&&!token?.trim())throw new Error('Owner authentication required.');
  const read=(path,headers={})=>fetch(origin+path,{
    method:'GET',headers,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30_000),
  });
  const health=await read('/api/health');
  const data=await health.json();
  if(!health.ok||data?.ok!==true||data.service!=='proof')throw new Error('Health check failed.');
  for(const path of ['/api/hosted','/api/inbox','/api/usage']){
    const response=await read(path);
    await response.body?.cancel();
    if(response.status!==401)throw new Error('Missing owner protection.');
  }
  if(local)return;
  const access=await read('/api/hosted',{Authorization:'Bearer '+token});
  const proof=await access.json();
  if(!access.ok||proof?.sprite!==true||proof.github!==true)throw new Error('Incomplete hosted evidence.');
}

async function demo(browser,origin,mobile){
  const context=await browser.newContext({
    viewport:mobile?{width:390,height:844}:{width:1440,height:1000},
    isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',
  });
  try{
    let rejected=false;
    // No login, API calls, redirects or third-party traffic in the public replay.
    await context.route('**/*',async route=>{
      const request=route.request();
      const url=new URL(request.url());
      const asset=url.pathname.startsWith('/_next/static/')||['/demo','/icon.svg','/favicon.ico'].includes(url.pathname);
      if(url.origin===origin&&asset&&request.method()==='GET'){
        const response=await route.fetch({maxRedirects:0,timeout:15_000}).catch(()=>null);
        if(response?.ok())return route.fulfill({response});
      }
      rejected=true;
      return route.abort();
    });
    await context.routeWebSocket('**/*',socket=>{rejected=true;void socket.close();});
    const page=await context.newPage();
    page.setDefaultTimeout(12_000);
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const fits=async()=>expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.goto(origin+'/demo',{timeout:30_000});
    const checkout=page.getByRole('region',{name:'Recorded checkout'});
    await expect(checkout).toContainText('$30');
    await expect(checkout).toContainText('$20');
    await fits();
    await click('Receipt label');
    await expect(checkout).toContainText('USD 21');
    await click('Compare fixes');
    const rows=page.getByRole('table',{name:'Measured outputs'}).getByRole('row');
    await expect(rows).toHaveCount(9);
    await fits();
    await click('Failures only');
    await expect(rows).toHaveCount(8);
    await click('Inspect patch');
    for(const path of ['src/price.mjs','src/receipt.mjs'])await expect(page.getByText(path,{exact:true})).toBeVisible();
    await fits();
    await click('Start over');
    await expect(checkout).toContainText('$30');
    if(rejected)throw new Error('Unexpected demo request.');
  }finally{await context.close();}
}

async function main(){
  let step='Use one HTTPS origin or --local http://127.0.0.1:3317.';
  try{
    const config=target(process.argv.slice(2));
    step=config.local?'Check the local production server and anonymous access restrictions.':
      'Check health, access restrictions, PROOF_OWNER_TOKEN, the Sprite runtime and its direct GitHub connector.';
    await verifyApi(config,process.env.PROOF_OWNER_TOKEN);
    step='Check the Playwright Chromium installation.';
    const env=Object.fromEntries(['PATH','HOME','TMPDIR','LANG'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
    const browser=await chromium.launch({env});
    try{
      for(const mobile of [false,true]){
        step='Check the '+(mobile?'mobile':'desktop')+' public demo and its same-origin assets.';
        await demo(browser,config.origin,mobile);
      }
    }finally{await browser.close();}
    console.log(JSON.stringify({mode:config.local?'local rehearsal':'hosted validation',health:true,
      anonymousDenials:true,desktopDemo:true,mobileDemo:true,
      spriteRuntime:config.local?'untested':true,directGitHubConnector:config.local?'untested':true}));
  }catch{
    console.error('Verification failed. '+step);
    process.exitCode=1;
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
