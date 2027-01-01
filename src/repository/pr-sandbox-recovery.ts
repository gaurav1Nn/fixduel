import {DatabaseSync} from 'node:sqlite';
import type {Store} from '../core/store';
import {cleanupPrSandbox,PrSandboxCleanupError,validatePrSandboxCleanup,type SandboxRuntime} from './pr-sandbox';

function database<T>(store:Store,work:(db:DatabaseSync)=>T):T{
  const db=new DatabaseSync(store.path);
  try{
    db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS pr_sandbox_cleanup (
        container_name TEXT PRIMARY KEY,
        staging_directory TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`);
    return work(db);
  }finally{db.close();}
}

export function rememberPrSandboxCleanup(store:Store,error:PrSandboxCleanupError):void{
  if(!(error instanceof PrSandboxCleanupError))throw new Error('Only an owned PR sandbox cleanup failure may be recorded.');
  validatePrSandboxCleanup(error.containerName,error.stagingDirectory);
  database(store,db=>{
    const previous=db.prepare('SELECT staging_directory FROM pr_sandbox_cleanup WHERE container_name=?').get(error.containerName);
    if(previous&&previous.staging_directory!==error.stagingDirectory)throw new Error('The owned PR container already has another staging directory recorded.');
    db.prepare('INSERT OR IGNORE INTO pr_sandbox_cleanup(container_name,staging_directory,created_at) VALUES(?,?,?)')
      .run(error.containerName,error.stagingDirectory,new Date().toISOString());
  });
}

/** Call before admitting any new PR worker, including after coordinator restart. */
export async function recoverPrSandboxes(store:Store,runtime?:SandboxRuntime):Promise<void>{
  const records=database(store,db=>db.prepare('SELECT container_name,staging_directory FROM pr_sandbox_cleanup ORDER BY rowid').all());
  for(const record of records){
    try{
      if(typeof record.container_name!=='string'||typeof record.staging_directory!=='string')throw new Error('Invalid recovery record.');
      await cleanupPrSandbox(record.container_name,record.staging_directory,runtime);
      database(store,db=>db.prepare('DELETE FROM pr_sandbox_cleanup WHERE container_name=? AND staging_directory=?').run(record.container_name,record.staging_directory));
    }catch{throw new Error('Pending PR sandbox cleanup must succeed before new reviews can run.');}
  }
}
