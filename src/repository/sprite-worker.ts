import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import type {Store} from '../core/store';
import {containsCredential} from '../core/policy';
import {SpriteApi,SpritesSandbox} from '../platform/sprites';
import {Inconclusive,suiteFiles,type freezeSuite} from './acceptance';
import type {RepoProfile} from './profile';
import type {RepoSnapshot} from './workspace';

type Suite=Awaited<ReturnType<typeof freezeSuite>>;
type Stage='accept'|'qa'|'typecheck'|'unit'|'build';
export type RemoteCommand=(stage:Stage)=>Promise<{stdout:string;stderr:string;code:number}>;
export type Worker=<T>(snapshot:RepoSnapshot,suite:Suite,signal:AbortSignal,work:(run?:RemoteCommand)=>Promise<T>)=>Promise<T>;

function portableChecks(profile:RepoProfile){
  return profile.checks.map(check=>{
    const argv=check.argv.slice();
    if(argv[0]===process.execPath||/^\/.*\/node$/.test(argv[0]))argv[0]='node';
    let typeRoots:number|undefined;
    if(argv[0]==='node'&&argv[1]?.endsWith('/node_modules/typescript/bin/tsc')){
      argv.splice(0,2,'tsc');
      const i=argv.indexOf('--typeRoots');
      if(i!==-1&&argv[i+1]?.endsWith('/node_modules/@types')){
        typeRoots=i+1;argv[typeRoots]='';
      }
    }
    if(argv.some(a=>a.startsWith('/')))throw new Inconclusive('Sprite checks require portable commands and relative paths.');
    return {argv,cwd:check.cwd&&check.cwd!=='.'?'source/'+check.cwd:'source',typeRoots};
  });
}
async function bundle(profile:RepoProfile,snapshot:RepoSnapshot,suite:Suite){
  await suite.assertFrozen();
  const files:[string,string,number][]=[];
  for(const [path,file] of Object.entries(snapshot.files)){
    files.push(['source/'+path,await readFile(join(snapshot.root,path),'utf8'),file.executable?0o700:0o600]);
  }
  for(const [path,content] of Object.entries(await suiteFiles(suite.directory)))files.push(['suite/'+path,content,0o400]);
  await suite.assertFrozen();
  const commands=[
    ...portableChecks(profile),
    {argv:['node','./'+profile.acceptance.entry,''],cwd:'suite',workspaceIndex:2},
    {argv:['node','--input-type=module','-','',JSON.stringify(suite.qa?.cases.map(c=>c.input)??[])],cwd:'suite',workspaceIndex:3,input:suite.runner},
  ].map(job=>({...job,timeout:profile.budgets.commandTimeMs}));
  const exposed=files.find(([,text])=>containsCredential(text))?.[0]??(containsCredential(JSON.stringify(commands))?'the registered commands':undefined);
  if(exposed)throw new Inconclusive(`Remove the credential from ${exposed} before sending this snapshot to a Sprite.`);
  const content=JSON.stringify({files,commands});
  const archive=gzipSync(content);
  if(archive.byteLength>2_000_000)throw new Inconclusive('Sprite upload exceeds the 2 MB compressed transfer limit.');
  return {hash:createHash('sha256').update(archive).digest('hex'),chunks:archive.toString('base64').match(/.{1,6000}/g)!};
}

const upload="require('node:fs').writeFileSync('.fixduel-upload',Buffer.from(process.argv[1],'base64'),{flag:process.argv[2],mode:0o600})";
const indexes:Record<Stage,number>={typecheck:0,unit:1,build:2,accept:3,qa:4};

// Called only under a claimed repository execution. Never delete previews
// or another workflow's resources while retrying a failed cleanup.
export async function cleanRepositoryWorkers(store:Store,api=new SpriteApi()){
  for(const {runId,prefix,resourceId} of store.pendingResources('sprites')){
    const prior=store.require(runId);
    if(prior.fixture!=='repository'||!prior.resources.includes(resourceId))continue;
    if(!/^proof-[a-f0-9]{10}-repo-[a-f0-9]{8}$/.test(resourceId)||!resourceId.startsWith(prefix+'-'))throw new Error('Unexpected repository worker name.');
    try{
      await new SpritesSandbox(prefix,api).deleteById(resourceId);
      store.releaseResource(runId,resourceId);
      store.event(runId,'cleanup','Removed the pending repository Sprite.');
    }catch{throw new Error('Could not release the previous repository Sprite. No new worker was started.');}
  }
}

export function spriteWorker(store:Store,id:string,profile:RepoProfile,api=new SpriteApi()):Worker {
  const prefix='proof-'+id.replaceAll('-','').slice(0,10);
  const sandbox=new SpritesSandbox(prefix,api);
  return async (snapshot,suite,signal,work)=>{
    const runner=await readFile(resolve('fixtures/repository/sprite-worker.cjs'),'utf8');
    const {hash,chunks}=await bundle(profile,snapshot,suite);
    signal.throwIfAborted();
    const name=prefix+'-repo-'+randomUUID().slice(0,8);
    let recorded=false;
    try{
      // Record the name first. A lost response must not leave an unknown Sprite running.
      store.trackResource(id,name);recorded=true;
      await api.json('/v1/sprites','POST',{name,labels:['fixduel-worker'],config:{max_cpus:2,max_ram_gb:2,idle_timeout_ms:60000}});
      const exec=async (argv:string[],timeout=30000)=>{
        signal.throwIfAborted();
        const result=await api.exec(name,argv,timeout,signal);
        signal.throwIfAborted();
        return result.stdout;
      };
      for(const [i,chunk] of chunks.entries())await exec(['node','-e',upload,chunk,i?'a':'wx']);
      if(await exec(['node','-e',runner,hash,'setup'])!==hash)throw new Inconclusive('Sprite upload could not be verified.');
      return await work(async stage=>{
        const raw=await exec(['node','-e',runner,hash,stage,String(indexes[stage])],profile.budgets.commandTimeMs+12000);
        const result=JSON.parse(raw);
        if(!Number.isSafeInteger(result?.code)||typeof result.stdout!=='string'||typeof result.stderr!=='string')throw new Inconclusive('Incomplete Sprite result.');
        return result;
      });
    }catch(error){
      signal.throwIfAborted();
      if(error instanceof Inconclusive)throw error;
      throw new Inconclusive('Sprite check could not complete. Check capacity, authentication, toolchain and source integrity.');
    }finally{
      if(recorded){
        try{await sandbox.deleteById(name);store.releaseResource(id,name);}
        catch{
          store.event(id,'cleanup','The repository Sprite still needs cleanup.','warning');
          throw new Inconclusive('Sprite cleanup could not be confirmed. Resolve the pending worker before trying again.');
        }
      }
    }
  };
}
