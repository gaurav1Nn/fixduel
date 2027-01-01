import {readFile,writeFile,rename} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {prepareDemo} from './demo';
import {parseRepositoryCatalog} from './catalog';

export const PRICING_CRITERIA=[
  'The charged total equals unit price times quantity, rounded to cents.',
  'Zero quantity and free items cost zero.',
  'The receipt displays the charged amount without adding or discarding money.',
  'Existing valid unit tests, type checks and builds remain unchanged and pass.',
];

export async function preparePricingProfile(directory:string,catalogFile?:string){
  const root=resolve(directory),catalog=resolve(catalogFile??join(root,'catalog.json'));
  let entries:unknown[]=[];
  if(catalogFile){
    try{entries=JSON.parse(await readFile(catalog,'utf8'));}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    if(!Array.isArray(entries)||entries.length>=20)throw new Error('Catalog must be an array with space for another repository.');
    const registered=await parseRepositoryCatalog(JSON.stringify(entries),catalog);
    if(registered.some(r=>r.profile.id==='owned-pricing'))throw new Error('Pricing repository ID is already registered.');
    for(const entry of entries){
      if(!entry||typeof entry!=='object'||!('profile' in entry)||typeof entry.profile!=='string')throw new Error('Invalid existing catalog registration.');
      if(entry.profile===join(root,'profile.json')||('name' in entry&&entry.name==='Owned pricing and receipts'))throw new Error('Pricing repository is already registered.');
    }
  }
  const registration={name:'Owned pricing and receipts',profile:join(root,'profile.json'),criteria:PRICING_CRITERIA};
  const serialized=JSON.stringify([...entries,registration],null,2);
  if(Buffer.byteLength(serialized)>128000)throw new Error('The proposed repository catalog exceeds its 128000-byte size limit.');
  const prepared=await prepareDemo(root,'quantity-receipt');
  const profile=JSON.parse(await readFile(prepared.file,'utf8'));profile.id='owned-pricing';
  await writeFile(prepared.file,JSON.stringify(profile,null,2),{mode:0o600});
  const temporary=catalog+'.pricing.tmp';
  await writeFile(temporary,serialized,{mode:0o600});await rename(temporary,catalog);
  return {profile:prepared.file,catalog,source:prepared.repo,revision:profile.repository.revision as string};
}
