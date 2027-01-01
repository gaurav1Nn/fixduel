import {mkdir} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {preparePricingProfile} from '../src/repository/pricing-profile';
import {publicError} from '../src/core/policy';

async function main(){
  const directory=resolve(process.argv[2]||'.proof/pricing-profile');
  await mkdir(dirname(directory),{recursive:true});
  const prepared=await preparePricingProfile(directory,process.env.PROOF_REPOSITORY_PROFILES);
  console.log(`Created owned pricing repository at commit ${prepared.revision}.`);
  console.log(`Set PROOF_REPOSITORY_PROFILES=${prepared.catalog} in the server environment, then restart the app.`);
  console.log('Existing registrations were preserved. No model calls or remote writes were made.');
}
main().catch(error=>{console.error(publicError(error));process.exitCode=1;});
