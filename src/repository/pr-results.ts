import {redactPrivateText} from '../core/policy';
import type {PrCheck,PrManifest} from './pr-manifest';
import type {SandboxResult} from './pr-sandbox';
import type {PrCheckRun} from './pr-execution-types';
import type {ReviewEvidence} from './review-types';

const clean=(value:string,length=4000)=>redactPrivateText(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,' ').slice(0,length);
export function observePrCheck(check:PrCheck,result:SandboxResult,revision:'base'|'merged',repeat:number,durationMs:number):PrCheckRun{
  const run:PrCheckRun={id:check.id,category:check.category,revision,repeat,durationMs,status:'inconclusive',detail:'The check did not produce usable evidence.',
    stdout:clean(result.stdout),stderr:clean(result.stderr),code:result.code};
  if(result.timedOut){run.detail='The check exceeded its time limit.';return run;}
  if([125,126,127].includes(result.code)){run.detail='The worker or a required tool could not run.';return run;}
  if(check.format==='exit'){
    run.status=result.code===0?'passed':'failed';run.detail='Registered command exited with code '+result.code+'.';return run;
  }
  if(result.code!==0)return run;
  try{
    const value=JSON.parse(result.stdout),ids=new Set<string>();
    if(check.format==='assertions'){
      if(!value||!Array.isArray(value.checks)||!value.checks.length||value.checks.length>500)throw new Error();
      run.assertions=value.checks.map((item:unknown)=>{
        if(!item||typeof item!=='object')throw new Error();
        const c=item as Record<string,unknown>;
        if(typeof c.id!=='string'||!c.id||c.id.length>200||ids.has(c.id)||typeof c.name!=='string'||!c.name||typeof c.passed!=='boolean'||typeof c.detail!=='string')throw new Error();
        ids.add(c.id);
        if(c.timeout||c.inconclusive||c.infrastructureError)throw new Error();
        return {id:c.id,passed:c.passed,name:clean(c.name,160),...c.passed?{}:{detail:clean(c.detail,320)}};
      });
      const failing=(value.checks as {passed:boolean;name:string;detail:string}[]).filter(c=>!c.passed);
      run.status=failing.length?'failed':'passed';run.detail=clean(failing.length?failing.map(c=>c.name+' — '+c.detail).join('\n'):run.assertions!.length+' assertions passed.',1500);
    }else{
      if(!value||!Array.isArray(value.mutations)||!value.mutations.length||value.mutations.length>500)throw new Error();
      const eligible:{id:string;passed:boolean}[]=[];
      for(const item of value.mutations){
        if(!item||typeof item.id!=='string'||!item.id||item.id.length>200||ids.has(item.id)||!['killed','survived','invalid','equivalent','timeout'].includes(item.status))throw new Error();
        ids.add(item.id);
        if(['invalid','timeout'].includes(item.status))throw new Error();
        if(item.status!=='equivalent')eligible.push({id:item.id,passed:item.status==='killed'});
      }
      if(!eligible.length)throw new Error();
      run.assertions=eligible;const survived=eligible.filter(item=>!item.passed).length;
      run.status=survived?'failed':'passed';run.detail=survived?survived+' deliberate bugs survived the tests.':eligible.length+' deliberate bugs were detected.';
    }
  }catch{run.status='inconclusive';run.detail='The registered result was incomplete, malformed or lacked a valid test baseline.';delete run.assertions;}
  return run;
}

/** The assessment and the Inbox use identical evidence. Diagnostic wording is not an outcome. */
export function comparePrCheck(check:PrCheck,runs:PrCheckRun[]){
  const selected=runs.filter(run=>run.id===check.id&&run.category===check.category);
  const base=selected.filter(r=>r.revision==='base'),merged=selected.filter(r=>r.revision==='merged');
  const complete=[base,merged].every(side=>side.length===check.repeats&&side.every((_,i)=>side.some(r=>r.repeat===i+1)));
  const result=(status:ReviewEvidence['status'],detail:string)=>({base,merged,status,detail});
  if(!complete)return result('pending','This check has not completed on both revisions.');
  if(selected.some(r=>r.status==='inconclusive'||(check.format!=='exit'&&!r.assertions?.length)))return result('inconclusive','A required check could not complete.');
  const identities=selected.map(run=>JSON.stringify(run.assertions?.map(c=>c.id).sort()));
  if(new Set(identities).size!==1)return result('inconclusive','The assertion identities changed between revisions or repeats.');
  const outcome=(r:PrCheckRun)=>JSON.stringify([r.status,r.assertions?.map(a=>[a.id,a.passed] as const).sort(([a],[b])=>a.localeCompare(b))]);
  if([base,merged].some(side=>new Set(side.map(outcome)).size!==1))return result('inconclusive','Independent repeats produced inconsistent results.');
  if(merged[0].status==='failed'){
    const previous=new Map(base[0].assertions?.map(item=>[item.id,item.passed])??[]);
    const newFailure=base[0].status==='passed'||merged[0].assertions?.some(item=>!item.passed&&previous.get(item.id)===true);
    return result('failed',(newFailure?'New regression. ':'Already failing on the baseline. ')+merged[0].detail);
  }
  return result('passed','The proposed merge passed '+check.repeats+' independent repeats.');
}

export function prEvidence(manifest:PrManifest,runs:PrCheckRun[]):ReviewEvidence[]{
  const outcomes=manifest.config.checks.map(check=>{
    const {status,detail}=comparePrCheck(check,runs);
    return {category:check.category,status,detail:check.id+' — '+detail};
  });
  return [...new Set(outcomes.map(c=>c.category))].map(category=>{
    const items=outcomes.filter(c=>c.category===category);
    const status:ReviewEvidence['status']=items.some(c=>c.status==='failed')?'failed':items.some(c=>c.status==='inconclusive')?'inconclusive':items.some(c=>c.status==='pending')?'pending':'passed';
    return {category,status,detail:clean(items.map(c=>c.detail).join('\n'),1900)};
  });
}
