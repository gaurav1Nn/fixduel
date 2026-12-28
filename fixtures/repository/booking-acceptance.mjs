import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';

// This suite is copied outside the repository and frozen before repair.
const {BookingService}=await import(pathToFileURL(join(process.argv[2],'booking.mjs')).href);
const service=new BookingService(':memory:');
const checks=[];
async function check(id,name,work){
  try{service.reset();await work();const s=service.state();assert.equal(s.capacity,1);assert.equal(s.available,1-s.active);assert.ok(s.active>=0&&s.active<=1);checks.push({id,name,passed:true,detail:'Expected business behavior observed.'});}
  catch(error){checks.push({id,name,passed:false,detail:error.message});}
}
try{
  await check('reservation','Reserve the final seat',async()=>{assert.equal((await service.reserve('alice','one')).status,201);assert.equal(service.state().active,1);});
  await check('race','Prevent overlapping reservations from overselling',async()=>{for(let i=0;i<5;i++){service.reset();const replies=await Promise.all([service.reserve('alice','a-'+i),service.reserve('bob','b-'+i)]);assert.deepEqual(replies.map(r=>r.status).sort(),[201,409]);assert.equal(service.state().active,1);}});
  await check('replay','Concurrent and sequential retries return one booking',async()=>{const replies=await Promise.all([service.reserve('alice','same'),service.reserve('alice','same')]);assert.equal(service.state().active,1);assert.equal(replies[0].booking.id,replies[1].booking.id);assert.equal((await service.reserve('alice','same')).booking.id,replies[0].booking.id);});
  await check('identity','Another user cannot reuse a request key',async()=>{await service.reserve('alice','owned');assert.equal((await service.reserve('bob','owned')).status,409);});
  await check('ownership','Another user cannot cancel a booking',async()=>{const a=await service.reserve('alice','owned');assert.equal((await service.cancel('bob',a.booking.id)).status,403);assert.equal(service.state().active,1);});
  await check('cancellation','Repeated cancellation restores capacity once',async()=>{const a=await service.reserve('alice','cancel');await Promise.all([service.cancel('alice',a.booking.id),service.cancel('alice',a.booking.id)]);assert.equal(service.state().available,1);assert.equal((await service.reserve('bob','next')).status,201);});
  await check('cancelled-replay','Replaying a cancelled request never creates a new booking',async()=>{const a=await service.reserve('alice','cancel');await service.cancel('alice',a.booking.id);const replay=await service.reserve('alice','cancel');assert.ok(replay.status===200||(replay.status>=400&&replay.status<500));assert.equal(service.state().active,0);});
  await check('consistency','Fresh reads preserve booking counts',async()=>{await service.reserve('alice','read');assert.deepEqual(service.state(),service.state());assert.equal(service.state().bookings.filter(b=>b.active===1).length,1);});
  process.stdout.write(JSON.stringify({checks}));
}finally{service.db.close();}
