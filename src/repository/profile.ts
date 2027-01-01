import {readFile,realpath} from 'node:fs/promises';
import {resolve,dirname,isAbsolute,matchesGlob} from 'node:path';
export interface RepoCommand {name:'typecheck'|'unit'|'build';argv:string[];cwd?:string}
export interface RepoProfile {
 version:1;id:string;repository:{path:string;revision:string};allowedPaths:string[];protectedPaths:string[];
 checks:RepoCommand[];acceptance:{directory:string;entry:string};
 budgets:{attempts:number;wallTimeMs:number;commandTimeMs:number;maxTokens:number;maxDiffBytes:number;maxFiles:number;maxSnapshotBytes:number};
}
function object(value:unknown,keys:string[],name:string):asserts value is Record<string,any>{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k))||keys.filter(k=>k!=='cwd').some(k=>!(k in value)))throw new Error(`Invalid ${name} fields.`);
}
export function safePath(path:unknown):path is string {
 return typeof path==='string'&&path.length>0&&path.length<=240&&!isAbsolute(path)&&!/[\\\x00-\x1f\x7f]/.test(path)&&!path.split('/').some(p=>!p||p==='.'||p==='..'||p==='.git');
}
export function excluded(path:string){
 return path.split('/').some(p=>p==='.git'||p==='node_modules'||p==='.proof'||p.startsWith('.env')||['.npmrc','.netrc','.git-credentials','credentials.json'].includes(p)||/\.(pem|key|p12|pfx)$/i.test(p));
}
const protectedGlobs=['**/tests/**','tests/**','**/test/**','test/**','**/__tests__/**','**/*.test.*','**/*.spec.*','.github/**','**/.github/**','**/*lock*','**/*config*','**/package.json','package.json','**/migrations/**','migrations/**'];
const protectedFolders=new Set(['test','tests','__tests__','__mocks__','__snapshots__','e2e','spec','specs','cypress','config','configs','.config']);
const testFile=/[._-](?:test|spec)\.[^/]+$|^(?:test|spec)\.[^/]+$|^test_[^/]*\.py$|^conftest\.py$/;
/** Protection ignores case, so src/Tests is covered on every file system. */
function isProtected(profile:RepoProfile,path:string){
 const lower=path.toLowerCase(),folders=lower.split('/'),name=folders.pop()!;
 return folders.some(folder=>protectedFolders.has(folder))||testFile.test(name)||[...protectedGlobs,...profile.protectedPaths].some(g=>matchesGlob(lower,g.toLowerCase()));
}
export function canChange(profile:RepoProfile,path:string){return safePath(path)&&!excluded(path)&&profile.allowedPaths.some(g=>matchesGlob(path,g))&&!isProtected(profile,path);}
export function safeCommandEnv(home:string):NodeJS.ProcessEnv {
 return {NODE_ENV:'test',PATH:[dirname(process.execPath),'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin'].join(':'),HOME:home,TMPDIR:home,LANG:'C.UTF-8',CI:'1',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_NO_REPLACE_OBJECTS:'1',GIT_TERMINAL_PROMPT:'0'};
}
export async function loadProfile(file:string):Promise<RepoProfile>{
 const raw=await readFile(file,'utf8');if(Buffer.byteLength(raw)>64000)throw new Error('Profile exceeds size limit.');
 const p:unknown=JSON.parse(raw);object(p,['version','id','repository','allowedPaths','protectedPaths','checks','acceptance','budgets'],'profile');
 if(p.version!==1||typeof p.id!=='string'||!/^[-a-z0-9]{1,64}$/.test(p.id))throw new Error('Invalid profile version or id.');
 object(p.repository,['path','revision'],'repository');object(p.acceptance,['directory','entry'],'acceptance');
 if(typeof p.repository.path!=='string'||!p.repository.path||typeof p.repository.revision!=='string'||!/^([a-f0-9]{40}|[a-f0-9]{64})$/.test(p.repository.revision))throw new Error('Repository requires a path and immutable full Git revision.');
 if(typeof p.acceptance.directory!=='string'||!p.acceptance.directory||!safePath(p.acceptance.entry))throw new Error('Invalid external acceptance suite.');
 for(const list of [p.allowedPaths,p.protectedPaths])if(!Array.isArray(list)||list.length>64||list.some(g=>typeof g!=='string'||!safePath(g)||/[\[\]{}!]/.test(g)))throw new Error('Invalid allowed/protected globs.');
 if(!p.allowedPaths.length)throw new Error('At least one allowed path is required.');
 if(!Array.isArray(p.checks)||p.checks.length!==3)throw new Error('Define ordered typecheck, unit and build commands.');
 p.checks.forEach((c:unknown,i:number)=>{object(c,['name','argv','cwd'],'command');if(c.name!==['typecheck','unit','build'][i]||!Array.isArray(c.argv)||!c.argv.length||c.argv.length>32||c.argv.some(a=>typeof a!=='string'||!a||a.length>8000||a.includes('\0'))||(c.cwd!==undefined&&c.cwd!=='.'&&!safePath(c.cwd)))throw new Error('Invalid ordered check command.');});
 const limits={attempts:[1,3],wallTimeMs:[1000,900000],commandTimeMs:[100,120000],maxTokens:[1,200000],maxDiffBytes:[64,500000],maxFiles:[1,32],maxSnapshotBytes:[1024,20000000]};
 object(p.budgets,Object.keys(limits),'budget');for(const [key,[min,max]] of Object.entries(limits)){const n=p.budgets[key];if(!Number.isSafeInteger(n)||n<min||n>max)throw new Error(`Invalid budget ${key}.`);}
 const profile=p as unknown as RepoProfile;profile.repository.path=await realpath(resolve(dirname(file),profile.repository.path));profile.acceptance.directory=await realpath(resolve(dirname(file),profile.acceptance.directory));
 if(profile.acceptance.directory===profile.repository.path||profile.acceptance.directory.startsWith(profile.repository.path+'/'))throw new Error('Acceptance suite must be outside the source repository.');
 return profile;
}
