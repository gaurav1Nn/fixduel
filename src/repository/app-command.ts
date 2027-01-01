import {existsSync} from 'node:fs';
import {readFile,realpath} from 'node:fs/promises';
import {homedir,tmpdir} from 'node:os';
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {command} from '../core/process';
import {safeCommandEnv} from './profile';
import type {AppCheckInput} from './app-check-types';

// This extra layer constrains trusted local checks. Never use the host for
// downloaded pull requests or take executables or arguments from the browser.
const policy=`(version 1)
(allow default)
(deny network*)
(deny file-write*)
(allow file-write* (subpath (param "SCRATCH")) (literal "/dev/null"))
(deny file-read-data (subpath (param "OWNER")) (subpath (param "CHECKOUT")))
(allow file-read-data (subpath (param "SCRATCH")) (subpath (param "STAGED"))
  (subpath (param "DEPS")) (subpath (param "CUSTOMER_DEPS"))
  (subpath (param "CONVEX_DEPS")) (literal (param "BACKEND")))`;
const local=`
(allow file-read-data (literal (param "CHECKOUT")) (literal (param "MANIFEST")))
(allow network-bind network-inbound network-outbound (subpath (param "SCRATCH")))
(allow network-outbound (remote tcp "localhost:*"))
(allow network-bind (local tcp "localhost:*"))
(allow network-inbound (local tcp "localhost:*"))`;

// Foundation uses Darwin's per-user temporary directory even with TMPDIR set.
// Point it at the sandbox's private subdirectory for this run.
export async function appTempRoot(){
  if(process.platform!=='darwin')return realpath(tmpdir());
  const result=await command('/usr/bin/getconf',['DARWIN_USER_TEMP_DIR'],{env:safeCommandEnv('/private/tmp'),timeout:5000});
  if(result.code!==0||!isAbsolute(result.stdout.trim()))throw Error('Cannot locate Darwin temporary directory.');
  return realpath(result.stdout.trim());
}
export function darwinSuffix(base:string,home:string){
  const suffix=relative(base,home);
  if(!suffix||isAbsolute(suffix)||suffix.startsWith('..')||home!==resolve(home))throw Error('Invalid temporary directory.');
  return suffix;
}

// The local Convex runtime uses Node 24 for its action executor even if
// Fixduel itself is running on a newer Node release.
export function convexNode(){
  return process.versions.node.startsWith('24.')?process.execPath:
    ['/opt/homebrew/opt/node@24/bin/node','/usr/local/opt/node@24/bin/node'].find(path=>existsSync(path))??process.execPath;
}

export function appInvocation(input:AppCheckInput,binary:string,argv:string[],cwd:string,timeout:number,extra:Record<string,string>={},loopback=false){
  const {home,root,checkout,backend}=input;
  const inside=(dir:string,path:string)=>resolve(path)===dir||resolve(path).startsWith(dir+sep);
  if(!checkout||![home,root,checkout,backend,binary,cwd].every(path=>isAbsolute(path)&&path===resolve(path)&&path!=='/')||
    !(inside(home,cwd)||inside(root,cwd))||!Number.isSafeInteger(timeout)||timeout<1||timeout>240000)
    throw new Error('Invalid local check paths or deadline.');
  for(const [key,value] of Object.entries(extra)){
    if(['HOME','TMPDIR','TMP','TEMP','CLANG_MODULE_CACHE_PATH','SWIFT_MODULECACHE_PATH','XDG_CACHE_HOME'].includes(key)&&!inside(home,value)
      ||key.startsWith('CONVEX_')&&(key!=='CONVEX_TEST_BACKEND_BINARY'||value!==backend||!loopback)
      ||['PATH','NODE_OPTIONS','NODE_PATH','DYLD_INSERT_LIBRARIES'].includes(key))throw new Error('Invalid local test environment.');
  }
  const params={SCRATCH:home,CHECKOUT:checkout,MANIFEST:join(checkout,'package.json'),STAGED:root,OWNER:homedir(),BACKEND:backend,
    DEPS:join(checkout,'node_modules'),CUSTOMER_DEPS:join(checkout,'apps/customer/node_modules'),
    CONVEX_DEPS:join(checkout,'packages/convex/node_modules')};
  const env:NodeJS.ProcessEnv={...safeCommandEnv(home),DISABLE_BEACON:'true',EXPO_NO_TELEMETRY:'1',...extra};
  if(loopback)env.PATH=dirname(convexNode())+':'+env.PATH;
  return {binary:'/usr/bin/sandbox-exec',
    args:[...Object.entries(params).map(([key,value])=>'-D'+key+'='+value),'-p',policy+(loopback?local:''),binary,...argv],
    env,timeout,cwd};
}

export async function appCommand(input:AppCheckInput,binary:string,argv:string[],cwd:string,timeout:number,extra?:Record<string,string>,loopback=false){
  input.signal.throwIfAborted();
  if(process.platform!=='darwin')throw new Error('This local app adapter requires macOS.');
  const call=appInvocation(input,binary,argv,cwd,timeout,extra,loopback);
  if(binary==='/usr/bin/swiftc'||binary===join(input.home,'notification-service-test')){
    call.env.DIRHELPER_USER_DIR_SUFFIX=darwinSuffix(await appTempRoot(),input.home);
  }
  // esbuild resolves dependency peers through the enclosing workspace manifest.
  // Permit that single file for Convex only if it matches the pinned copy.
  async function verifyManifest(){
    const path=join(input.checkout!,'package.json');
    if(await realpath(path)!==path||!(await readFile(path)).equals(await readFile(join(input.root,'package.json'))))
      throw new Error('Workspace manifest differs from the approved revision.');
  }
  if(loopback)await verifyManifest();
  const result=await command(call.binary,call.args,{cwd,env:call.env,timeout,signal:input.signal});
  if(loopback)await verifyManifest();
  return result;
}
