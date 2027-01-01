import { getStore } from '@/core/store';
import { body, fail, isOwner, requireOwner } from '@/core/http';
import { ensureRecovered } from '@/core/orchestrator';
import { publicRun } from '@/core/public-view';
import {requireApprovedRepository} from '@/repository/catalog';
import {memoryContext} from '@/repository/team-memory';
import {prepareQA} from '@/repository/qa';
import {repairersFor} from '@/repository/repairers';
import {requireClaude} from '@/repository/claude';
import {repairSource} from '@/repository/repair-draft';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(request: Request) {
  ensureRecovered();
  const owner = isOwner(request);
  const runs = getStore().list({ publicOnly: !owner });
  return Response.json(owner ? runs : runs.map(publicRun), { headers: { 'Cache-Control': 'private, no-store' } });
}
export async function POST(request: Request) {
  try {
    ensureRecovered();
    requireOwner(request);
    const data = await body(request);
    if(data.profileId!==undefined){
      if(Object.keys(data).some(key=>!['profileId','title','report','qa','repairFrom','duel'].includes(key)))throw new Error('Unsupported repository assignment field.');
      if(data.repairFrom!==undefined&&data.qa!==undefined)throw new Error('Repair drafts use registered and saved checks.');
      const store=getStore();
      const source=data.repairFrom===undefined?undefined:await repairSource(store,data.repairFrom);
      const registration=source?.registration??await requireApprovedRepository(data.profileId);
      if(source&&data.profileId!==registration.summary.id)throw new Error('Use the repository from the failed check.');
      const input=data.qa==='replay'
        ? {title:'Regression check · '+registration.summary.name,report:'Recheck saved cases against this commit without generating repairs.'}
        : {title:data.title,report:data.report};
      if(typeof input.report!=='string'||!input.report.trim()||input.report.length>5000||typeof input.title!=='string'||!input.title.trim())throw new Error('Enter a title and a report of up to 5000 characters.');
      if(data.duel!==undefined&&data.qa==='replay')throw new Error('Saved checks run without writing fixes.');
      const repairers=data.duel===undefined?undefined:repairersFor(data.duel);
      if(repairers&&Object.values(repairers).includes('claude'))await requireClaude();
      const qa=source?source.qa:await prepareQA(store,registration,data.qa,input.report.trim(),request.signal);
      request.signal.throwIfAborted();
      const notes=qa?.mode==='replay'?undefined:memoryContext(store,registration);
      return Response.json(store.createRepository(input,registration,qa,notes,source?.run.id,repairers),{status:201});
    }
    if(data.qa!==undefined||data.repairFrom!==undefined)throw new Error('Choose an approved repository for QA.');
    if(data.duel!==undefined)throw new Error('Choose an approved repository to pick who writes the fixes.');
    return Response.json(getStore().create({ title: data.title, report: data.report, fixture: data.fixture, isPublic: data.isPublic === true }), { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
