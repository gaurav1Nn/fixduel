import {constants,type Stats} from 'node:fs';
import {lstat,open,realpath} from 'node:fs/promises';
import {dirname,isAbsolute,join,resolve,sep} from 'node:path';
import {approvedRepositories} from './catalog';

export interface HuntExamples {
  pricing:{cents:number;quantity:number}[];
  booking:{kind:'race'|'retry'|'rebook'|'ownership';count:number}[];
}

const maxBytes=16_000;
const invalid='Check PROOF_HUNT_EXAMPLES. Use an external JSON file with only approved pricing and booking inputs.';
function fields(value:unknown,keys:string[]):value is Record<string,unknown>{
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>keys.includes(key));
}
function bounded(value:unknown,min:number,max:number):value is number{
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>=min&&value<=max;
}

function parse(value:unknown):HuntExamples{
  if(!fields(value,['version','pricing','booking'])||value.version!==1)throw new Error(invalid);
  const {pricing=[],booking=[]}=value;
  if(!Array.isArray(pricing)||!Array.isArray(booking)||!bounded(pricing.length+booking.length,1,128))throw new Error(invalid);
  const inputs:HuntExamples={pricing:[],booking:[]};
  for(const row of pricing){
    if(!fields(row,['cents','quantity'])||!bounded(row.cents,0,1_000_000)||!bounded(row.quantity,0,1000)||
      row.cents*row.quantity>1_000_000)throw new Error(invalid);
    inputs.pricing.push({cents:row.cents,quantity:row.quantity});
  }
  for(const row of booking){
    if(!fields(row,['kind','count'])||!bounded(row.count,2,8)||
      !['race','retry','ownership','rebook'].some(kind=>kind===row.kind))throw new Error(invalid);
    inputs.booking.push({kind:row.kind as HuntExamples['booking'][number]['kind'],count:row.count});
  }
  const all=[...inputs.pricing,...inputs.booking];
  if(new Set(all.map(row=>JSON.stringify(row))).size!==all.length)throw new Error(invalid);
  return inputs;
}

function unchanged(a:Stats,b:Stats){
  return b.isFile()&&b.nlink===1&&a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
}

/** Only server-configured, pre-anonymized numbers are accepted. No caller can
 * choose a file or supply code, customer records or an expected outcome. */
export async function huntExamples():Promise<HuntExamples>{
  const file=process.env.PROOF_HUNT_EXAMPLES;
  if(file===undefined||file==='')return {pricing:[],booking:[]};
  try{
    if(!isAbsolute(file)||file.length>4096||resolve(file)!==file||await realpath(file)!==file)throw new Error(invalid);
    const projects=await approvedRepositories();
    if(projects.some(({profile})=>file.startsWith(profile.repository.path+sep)))throw new Error(invalid);
    for(let dir=dirname(file);dir!==dirname(dir);dir=dirname(dir)){
      const git=await lstat(join(dir,'.git')).catch(error=>{if(error.code!=='ENOENT')throw error;});
      if(git)throw new Error(invalid);
    }
    const original=await lstat(file);
    if(!original.isFile()||original.nlink!==1||original.size>maxBytes)throw new Error(invalid);
    const handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
      if(!unchanged(original,await handle.stat()))throw new Error(invalid);
      const data=Buffer.alloc(original.size+1),{bytesRead}=await handle.read(data);
      if(bytesRead!==original.size||!unchanged(original,await handle.stat())||!unchanged(original,await lstat(file))||
        await realpath(file)!==file)throw new Error(invalid);
      return parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(0,bytesRead))));
    }finally{await handle.close();}
  }catch{throw new Error(invalid);}
}
