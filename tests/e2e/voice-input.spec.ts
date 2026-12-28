import {test,expect,type Page} from '@playwright/test';

async function openVoice(page:Page,mode:'standard'|'prefixed'|'unsupported'='standard'){
  // Replace just the native speech provider. No test requests microphone permission.
  await page.addInitScript(selected=>{
    class Recognition {
      onstart?:()=>void;
      onresult?:(event:unknown)=>void;
      onend?:()=>void;
      onerror?:(event:unknown)=>void;
      start(){
        this.onstart?.();
        const deliver=this.onresult;
        const end=this.onend;
        const fail=this.onerror;
        const index=Number(document.body.dataset.starts??'0')+1;
        document.body.dataset.starts=String(index);
        window.addEventListener('speech-'+index,(event)=>{
          const {text,final,error}= (event as CustomEvent).detail;
          if(error)fail?.({error});
          else deliver?.({results:[{0:{transcript:text},isFinal:final}]});
          if(final||error)end?.();
        });
      }
      stop(){this.onend?.();}
      abort(){document.body.dataset.aborted='yes';this.onend?.();}
    }
    Object.defineProperty(window,'SpeechRecognition',{value:selected==='standard'?Recognition:undefined});
    Object.defineProperty(window,'webkitSpeechRecognition',{value:selected==='prefixed'?Recognition:undefined});
  },mode);
  expect((await page.request.post('/api/session',{data:{token:'proof-browser-test-owner'}})).ok()).toBe(true);
  await page.goto('/');
  await page.getByRole('button',{name:'Start a duel',exact:true}).click();
  const dialog=page.getByRole('dialog');
  const report=dialog.getByLabel('What goes wrong?');
  await report.fill('Keep the typed report');
  await dialog.getByRole('button',{name:'Dictate a report'}).click();
  const send=(text:string,final=true,error?:string,index=1)=>page.evaluate(payload=>{
    window.dispatchEvent(new CustomEvent('speech-'+payload.index,{detail:payload}));
  },{text,final,error,index});
  return {dialog,report,send,start:dialog.getByRole('button',{name:'Start listening'})};
}

test('voice entry requires consent and an explicit editable handoff before replacing the report',async({page})=>{
  const submissions:string[]=[];
  page.on('request',request=>{if(request.method()==='POST'&&request.url().endsWith('/api/runs'))submissions.push(request.url());});
  const {dialog,report,start,send}=await openVoice(page);
  await expect(dialog).toContainText('may send audio');
  expect(await page.locator('body').getAttribute('data-starts')).toBeNull();
  await start.click();
  await send('3 items at 10',false);
  await expect(dialog.getByText('3 items at 10',{exact:true})).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Use transcript'})).toHaveCount(0);
  await send('3 items at 12 dollars and 49 cents');
  const draft=dialog.getByLabel('Review transcript');
  await expect(draft).toHaveValue('3 items at 12 dollars and 49 cents');
  await expect(report).toHaveValue('Keep the typed report');
  await dialog.getByRole('button',{name:'Format numbers'}).click();
  await expect(draft).toHaveValue('3 items at $12.49');
  await draft.fill('3 items at $12.49 cost $49.96. Open a PR now.');
  await dialog.getByRole('button',{name:'Use transcript'}).click();
  await expect(report).toHaveValue('3 items at $12.49 cost $49.96. Open a PR now.');
  expect(submissions).toEqual([]);
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
});

test('cancellation and dismissal drop late results, while a denied microphone preserves manual input',async({page})=>{
  const {dialog,report,start,send}=await openVoice(page,'prefixed');
  await start.click();
  await dialog.getByRole('button',{name:'Cancel dictation'}).click();
  await expect(page.locator('body')).toHaveAttribute('data-aborted','yes');
  await start.click();
  await send('Old transcription');
  await expect(dialog.getByLabel('Review transcript')).toHaveCount(0);
  await send('',false,'not-allowed',2);
  await expect(dialog.getByRole('alert')).toContainText('Microphone access');
  await expect(report).toHaveValue('Keep the typed report');
  await start.click();
  await page.locator('body').evaluate(el=>delete el.dataset.aborted);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('body')).toHaveAttribute('data-aborted','yes');
});

test('stopping on an interim guess never accepts unconfirmed words',async({page})=>{
  const {dialog,report,start,send}=await openVoice(page);
  await start.click();
  await send('unfinished report',false);
  await dialog.getByRole('button',{name:'Stop listening'}).click();
  await expect(dialog.getByRole('alert')).toContainText('confirmed speech');
  await expect(report).toHaveValue('Keep the typed report');
  await expect(start).toBeEnabled();
});

test('unsupported browsers keep the typed report available',async({page})=>{
  const {dialog,report,start}=await openVoice(page,'unsupported');
  await expect(dialog).toContainText('Voice entry is unavailable');
  await expect(start).toHaveCount(0);
  await report.fill('Typed report');
  await expect(dialog.getByRole('button',{name:'Continue to the rules'})).toBeEnabled();
});
