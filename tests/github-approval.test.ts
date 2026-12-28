import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assertGitHubProposal} from '../src/core/github';
const proposal={repo:'owner/approved',patchHash:'patch-1',baselineFiles:[{path:'booking.mjs',hash:'original'},{path:'server.mjs',hash:'server'}]};
test('a stored rehearsal cannot redirect a newly approved proposal',()=>{
 assert.throws(()=>assertGitHubProposal(proposal,{repo:'owner/other'},proposal.baselineFiles),/destination/i);
 const run:any={publicationTarget:{repo:proposal.repo},baselineFiles:proposal.baselineFiles,candidates:[{id:'b',patchHash:'patch-2'}]};
 assert.throws(()=>assertGitHubProposal(proposal,{repo:proposal.repo},proposal.baselineFiles,run),/patch|proposal/i);
});
test('changing either baseline file invalidates approval before a remote write',()=>{
 assert.throws(()=>assertGitHubProposal(proposal,{},[{path:'booking.mjs',hash:'original'},{path:'server.mjs',hash:'modified'}]),/baseline/i);
 assert.doesNotThrow(()=>assertGitHubProposal(proposal,{},proposal.baselineFiles));
});
