import {mkdir} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {prepareBookingProfile} from '../src/repository/booking-profile';
import {publicError} from '../src/core/policy';

async function main(){
  const directory=resolve(process.argv[2]||'.proof/booking-profile');
  await mkdir(dirname(directory),{recursive:true});
  const result=await prepareBookingProfile(directory);
  console.log(`Created owned booking repository at commit ${result.revision}.`);
  console.log(`Set PROOF_REPOSITORY_PROFILES=${result.catalog} in the server environment, then restart the app.`);
  console.log('The Repository picker will offer Owned booking repository. No model calls or remote writes were made.');
}
main().catch(error=>{console.error(publicError(error));process.exitCode=1;});
