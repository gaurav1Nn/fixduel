import { spawn } from 'node:child_process';
export async function command(binary:string,args:string[],options:{cwd?:string;input?:string;timeout?:number;signal?:AbortSignal;env?:NodeJS.ProcessEnv}={}) {
 return new Promise<{stdout:string;stderr:string;code:number}>((resolve,reject)=>{
  const p=spawn(binary,args,{cwd:options.cwd,env:options.env??process.env,stdio:['pipe','pipe','pipe'],detached:process.platform!=='win32'});
  let stdout='',stderr='',done=false,closed=false,exitCode=1,failure:Error|undefined,killTimer:ReturnType<typeof setTimeout>|undefined,watchdog:ReturnType<typeof setTimeout>|undefined;
  const kill=(signal:NodeJS.Signals)=>{try{if(p.pid)process.kill(process.platform==='win32'?p.pid:-p.pid,signal);}catch{p.kill(signal);}};
  const stop=(error:Error)=>{if(failure||done)return;failure=error;kill('SIGTERM');killTimer=setTimeout(()=>{kill('SIGKILL');if(closed)finish(failure);else watchdog=setTimeout(()=>finish(failure),1500);},750);};
  const timer=setTimeout(()=>stop(new Error('Command exceeded its time budget.')),options.timeout??60_000);
  const abort=()=>stop(new Error('Run cancelled.'));
  function finish(error?:Error){if(done)return;done=true;clearTimeout(timer);clearTimeout(killTimer);clearTimeout(watchdog);options.signal?.removeEventListener('abort',abort);if(error)reject(error);else resolve({stdout,stderr,code:exitCode});}
  p.stdout.on('data',c=>{stdout+=c;if(stdout.length>4_000_000)stop(new Error('Command output exceeded its limit.'));});
  p.stderr.on('data',c=>{stderr=(stderr+c).slice(-20_000);});p.on('error',e=>finish(e));p.on('close',code=>{closed=true;exitCode=code??1;if(!failure)finish();else if(!killTimer)finish(failure);});
  options.signal?.addEventListener('abort',abort,{once:true});if(options.signal?.aborted)abort();p.stdin.on('error',()=>{});p.stdin.end(options.input??'');
 });
}
