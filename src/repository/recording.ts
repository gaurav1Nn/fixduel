import {mkdir,mkdtemp,copyFile,writeFile,rename,stat,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {command} from '../core/process';

export interface RecordingScene {startMs:number;title:string;description:string}
export interface RecordingMetadata {durationMs:number;scenes:RecordingScene[];[key:string]:unknown}

export function recordingCaptions(scenes:RecordingScene[],durationMs:number):string{
  const stamp=(ms:number)=>{
    const seconds=Math.floor(ms/1000);
    return `${String(Math.floor(seconds/3600)).padStart(2,'0')}:${String(Math.floor(seconds/60)%60).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}.${String(ms%1000).padStart(3,'0')}`;
  };
  return 'WEBVTT\n\n'+scenes.map((scene,index)=>`${stamp(scene.startMs)} --> ${stamp(scenes[index+1]?.startMs??durationMs)}\n${scene.title}\n${scene.description}\n`).join('\n');
}

async function encodeMp4(source:string,target:string){
  const result=await command('ffmpeg',['-y','-loglevel','error','-i',source,'-an','-c:v','libx264','-preset','fast','-crf','24','-pix_fmt','yuv420p','-movflags','+faststart',target],{timeout:120000});
  if(result.code!==0)throw new Error('Video encoding failed. The previous recording was preserved.');
}

/** Stage both formats and captions before replacing any published recording files. */
export async function publishLocalRecording(source:string,output:string,metadata:RecordingMetadata,encode:(source:string,target:string)=>Promise<void>=encodeMp4){
  await mkdir(output,{recursive:true});const temporary=await mkdtemp(join(output,'.recording-'));
  const base='local-repository-walkthrough';
  try{
    const webm=join(temporary,base+'.webm'),mp4=join(temporary,base+'.mp4');
    await copyFile(source,webm);await encode(webm,mp4);
    if((await stat(mp4)).size===0)throw new Error('Video encoder produced an empty recording.');
    await writeFile(join(temporary,base+'.vtt'),recordingCaptions(metadata.scenes,metadata.durationMs));
    await writeFile(join(temporary,base+'.json'),JSON.stringify(metadata,null,2));
    for(const extension of ['webm','mp4','vtt','json'])await rename(join(temporary,base+'.'+extension),join(output,base+'.'+extension));
  }finally{await rm(temporary,{recursive:true,force:true});}
}
