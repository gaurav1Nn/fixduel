import {requireOwner} from '@/core/http';
import {approvedRepositories} from '@/repository/catalog';
import {projectMap} from '@/repository/project-map';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {'Cache-Control':'private, no-store'};
const error = (status:number, message:string) => Response.json({error:message},{status,headers});

export async function GET(request:Request) {
  try { requireOwner(request); }
  catch { return error(401,'Owner authentication required.'); }
  const query = new URL(request.url).searchParams;
  const id = query.get('profileId'), revision = query.get('revision');
  if (query.size !== 2 || !id || !/^[-a-z0-9]{1,64}$/.test(id) ||
      !revision || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(revision)) {
    return error(400,'Choose a registered repository and its full source commit.');
  }
  try {
    const entry = (await approvedRepositories()).find(r => r.profile.id === id);
    if (!entry) return error(404,'This repository is no longer registered.');
    if (entry.profile.repository.revision !== revision) return error(409,'The approved commit has changed. Open a duel for the current registration.');
    return Response.json(await projectMap(entry,request.signal),{headers});
  } catch {
    return error(422,'Could not inspect the pinned source within the local reading limits.');
  }
}
