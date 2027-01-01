import {body,fail,requireOwner} from '@/core/http';
import {getStore} from '@/core/store';
import {ensureRecovered} from '@/core/orchestrator';
import {inboxItems,triage} from '@/core/inbox';
import {patternWarnings} from '@/repository/bug-patterns';
import {configureMonitor,checkMonitors,monitorList} from '@/repository/monitor';

export const runtime='nodejs';
const headers={'Cache-Control':'private, no-store'};

export async function GET(request:Request){
  try{
    requireOwner(request);
    const store=getStore();ensureRecovered(store);
    const items=inboxItems(store);
    try{
      return Response.json({items,watches:await monitorList(store),warnings:await patternWarnings(store)},{headers});
    }catch{
      // A missing checkout must not strand assignments or prevent disabling a watch.
      return Response.json({items,catalogError:true,watches:store.monitors().map(({id,lastRun})=>({id,lastRun,state:'paused'}))},{headers});
    }
  }catch(error){return fail(error);}
}
export async function POST(request:Request){
  try{
    requireOwner(request);
    const data=await body(request),store=getStore();
    const exact=(keys:string[])=>Object.keys(data).every(key=>keys.includes(key));
    if(data.action==='triage'&&exact(['action','id','priority','blocker'])){
      return Response.json(triage(store,data.id,data.priority,data.blocker),{headers});
    }
    if(typeof data.profileId==='string'&&data.action==='watch'&&exact(['action','profileId','configurationHash'])){
      ensureRecovered(store);
      await configureMonitor(store,data.profileId,data.configurationHash);
      void checkMonitors(store).catch(()=>console.warn('Initial monitor check unavailable. The scheduler will retry.'));
      return Response.json({enabled:true},{headers});
    }
    if(typeof data.profileId==='string'&&data.action==='stop'&&exact(['action','profileId'])){
      store.stopMonitor(data.profileId);
      return Response.json({enabled:false},{headers});
    }
    throw new Error('Invalid inbox request.');
  }catch(error){return fail(error);}
}
