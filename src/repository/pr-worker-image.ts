import {constants} from 'node:fs';
import {lstat,mkdir,open,readdir,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {join,relative,resolve,sep} from 'node:path';

export const DEFAULT_PR_WORKER_BASE='node@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f';
export function isImmutablePrImage(value:unknown):value is string{
  return typeof value==='string'&&value.length<=400&&/^(?:sha256:[a-f0-9]{64}|[-A-Za-z0-9._/:]+@sha256:[a-f0-9]{64})$/.test(value);
}

export interface PrWorkerToolVersions {typescript:string;nodeTypes:string;undiciTypes:string}

/** This setup context includes three installed public packages and no project source. */
export async function preparePrWorkerBuildContext(context:string,dependencyRoot:string,baseImage:string):Promise<{versions:PrWorkerToolVersions}>{
  if(!isImmutablePrImage(baseImage))throw new Error('The worker base image requires an immutable content digest.');
  const packages=[['typescript','typescript'],['@types/node','nodeTypes'],['undici-types','undiciTypes']] as const;
  const sourceRoot=await realpath(dependencyRoot),versions={} as PrWorkerToolVersions;
  let bytes=0,entries=0;
  await mkdir(context,{mode:0o700});
  try{
    for(const [name,key] of packages){
      const source=join(sourceRoot,...name.split('/')),destination=join(context,'node_modules',...name.split('/'));
      const root=await lstat(source);
      if(!root.isDirectory()||root.isSymbolicLink()||await realpath(source)!==source)throw new Error('Installed public packages must be regular directories without symlinks.');
      await mkdir(destination,{recursive:true,mode:0o755});
      const visit=async(path:string,target:string,depth:number):Promise<void>=>{
        const rel=relative(source,path),parts=rel.split(sep);
        if(++entries>4096||depth>20||resolve(source,rel)!==path||rel.startsWith('..'+sep)||/[\x00-\x1f\x7f]/.test(rel))throw new Error('Public dependency context exceeds its path budget.');
        if(parts.some(part=>part.startsWith('.env')||['.git','.npmrc','.netrc','credentials.json'].includes(part)))throw new Error('Environment and credential files cannot enter a worker image.');
        const info=await lstat(path);
        if(info.isSymbolicLink()||await realpath(path)!==path)throw new Error('Dependency symlinks cannot enter a worker image.');
        if(info.isDirectory()){
          await mkdir(target,{mode:0o755});
          for(const child of await readdir(path))await visit(join(path,child),join(target,child),depth+1);
          return;
        }
        if(!info.isFile()||info.nlink!==1)throw new Error('Public dependencies must contain regular files without hard links.');
        if(info.size>16*1024*1024||bytes+info.size>64*1024*1024)throw new Error('Public dependency context exceeds its size budget.');
        const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
        try{
          const before=await handle.stat();
          if(!before.isFile()||before.nlink!==1||before.ino!==info.ino||before.dev!==info.dev||before.size!==info.size)throw new Error('Public dependency changed during context preparation.');
          const chunks:Buffer[]=[];let size=0;
          for(;;){
            const buffer=Buffer.alloc(64*1024),{bytesRead}=await handle.read(buffer);
            if(!bytesRead)break;
            size+=bytesRead;
            if(size>16*1024*1024||bytes+size>64*1024*1024)throw new Error('Public dependency context exceeds its size budget.');
            chunks.push(buffer.subarray(0,bytesRead));
          }
          const content=Buffer.concat(chunks);
          const after=await handle.stat();
          if(content.length!==info.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)throw new Error('Public dependency changed during context preparation.');
          bytes+=content.length;
          await writeFile(target,content,{flag:'wx',mode:info.mode&0o111?0o755:0o644});
        }finally{await handle.close();}
      };
      for(const child of await readdir(source))await visit(join(source,child),join(destination,child),0);
      const metadata=JSON.parse(await readFile(join(destination,'package.json'),'utf8'));
      if(metadata.name!==name||typeof metadata.version!=='string'||!/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(metadata.version))throw new Error('Installed public package identity or version is invalid.');
      versions[key]=metadata.version;
    }
    await writeFile(join(context,'Dockerfile'),'FROM '+baseImage+'\nCOPY node_modules/ /opt/fixduel/node_modules/\nRUN ln -s /opt/fixduel/node_modules/typescript/bin/tsc /usr/local/bin/tsc\n',{flag:'wx',mode:0o600});
    return {versions};
  }catch(error){await rm(context,{recursive:true,force:true});throw error;}
}
