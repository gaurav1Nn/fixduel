import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {publishLocalRecording,recordingCaptions} from '../src/repository/recording';

const metadata={recording:'Synthetic encoder-boundary regression fixture',runId:'synthetic-test-only',durationMs:4000,scenes:[{startMs:500,title:'Synthetic scene',description:'Not a real repair recording.'},{startMs:2200,title:'Second scene',description:'Encoding boundary test.'}]};

test('captions retain the initial video delay and end at the measured recording duration',()=>{
  const vtt=recordingCaptions(metadata.scenes,metadata.durationMs);
  assert.ok(vtt.includes('00:00:00.500 --> 00:00:02.200'));
  assert.ok(vtt.includes('00:00:02.200 --> 00:00:04.000'));
});

test('publishing a recording updates both video formats and matching source metadata',async()=>{
  const root=await mkdtemp(join(tmpdir(),'fixduel-recording-publish-'));
  try{
    const output=join(root,'demo'),source=join(root,'captured.webm');await mkdir(output);await writeFile(source,'current synthetic captured bytes');
    await writeFile(join(output,'local-repository-walkthrough.mp4'),'previous footage');
    await publishLocalRecording(source,output,metadata,async(input,target)=>{await writeFile(target,'encoded:'+await readFile(input,'utf8'));});
    assert.equal(await readFile(join(output,'local-repository-walkthrough.webm'),'utf8'),'current synthetic captured bytes');
    assert.equal(await readFile(join(output,'local-repository-walkthrough.mp4'),'utf8'),'encoded:current synthetic captured bytes');
    assert.equal(JSON.parse(await readFile(join(output,'local-repository-walkthrough.json'),'utf8')).runId,'synthetic-test-only');
    assert.ok((await readFile(join(output,'local-repository-walkthrough.vtt'),'utf8')).includes('00:00:00.500'));
    assert.ok((await readdir(output)).every(name=>!name.startsWith('.recording-')));
  }finally{await rm(root,{recursive:true,force:true});}
});

test('encoding failure preserves the previous video and metadata instead of publishing mismatched evidence',async()=>{
  const root=await mkdtemp(join(tmpdir(),'fixduel-recording-fail-'));
  try{
    const source=join(root,'capture.webm');await writeFile(source,'new synthetic capture');
    const old=new Map([['local-repository-walkthrough.mp4','old MP4'],['local-repository-walkthrough.webm','old WebM'],['local-repository-walkthrough.json','old metadata'],['local-repository-walkthrough.vtt','old captions']]);
    for(const [name,bytes] of old)await writeFile(join(root,name),bytes);
    await assert.rejects(publishLocalRecording(source,root,metadata,async()=>{throw new Error('Encoder unavailable');}),/Encoder unavailable/);
    for(const [name,bytes] of old)assert.equal(await readFile(join(root,name),'utf8'),bytes);
    assert.ok((await readdir(root)).every(name=>!name.startsWith('.recording-')));
  }finally{await rm(root,{recursive:true,force:true});}
});
