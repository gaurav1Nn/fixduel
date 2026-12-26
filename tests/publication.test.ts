import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicationManifest,assertPublicationContext } from '../src/core/publish';
import { SUITE_HASH } from '../src/core/evaluator';
import { digest,criteriaDigest } from '../src/core/policy';
function fixture(){const c:any={id:'a',status:'passed',files:[{path:'booking.mjs',content:'fixed'}],evaluation:{passed:true,suiteHash:SUITE_HASH}};c.patchHash=digest(JSON.stringify(c.files));c.evaluatedPatchHash=c.patchHash;const run:any={id:'run',status:'ready',criteria:['rule'],approvedCriteriaHash:criteriaDigest(['rule']),baseline:{suiteHash:SUITE_HASH},baselineFiles:[{path:'booking.mjs',hash:'original'},{path:'server.mjs',hash:'server'}],publicationTarget:{repo:'owner/fixture',base:'main'}};c.releaseHash=digest(JSON.stringify(publicationManifest(run,c)));return {run,c};}
test('publication binds approval to patch, complete baseline, suite and destination',()=>{
 const {run,c}=fixture();assert.doesNotThrow(()=>assertPublicationContext(run,c,c.patchHash,c.releaseHash,{repo:'owner/fixture',base:'main'}));
 assert.throws(()=>assertPublicationContext(run,c,c.patchHash,c.releaseHash,{repo:'other/fixture',base:'main'}),/destination/i);
 assert.throws(()=>assertPublicationContext(run,{...c,evaluation:{passed:true,suiteHash:'changed'}},c.patchHash,c.releaseHash,{repo:'owner/fixture',base:'main'}),/suite|manifest/i);
 assert.throws(()=>assertPublicationContext({...run,baselineFiles:[{path:'booking.mjs',hash:'changed'}]},c,c.patchHash,c.releaseHash,{repo:'owner/fixture',base:'main'}),/manifest/i);
});
test('a published candidate cannot be reported as another candidate’s publication',()=>{
 const {run,c}=fixture();run.publication={candidate:'b',hash:'other',url:'https://github.com/other'};
 assert.throws(()=>assertPublicationContext(run,c,c.patchHash,c.releaseHash,{repo:'owner/fixture',base:'main'}),/different candidate/i);
});
