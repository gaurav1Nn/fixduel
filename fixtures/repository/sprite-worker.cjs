// Runs in a disposable worker with a clean directory.
const fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const [expected,mode,index]=process.argv.slice(1);
const archive=fs.readFileSync('.fixduel-upload');
if(require('node:crypto').createHash('sha256').update(archive).digest('hex')!==expected)throw Error('Upload mismatch.');
const {files,commands}=JSON.parse(require('node:zlib').gunzipSync(archive));
const base=process.cwd(),home=path.join(base,'home');
const env={HOME:home,TMPDIR:home,PATH:process.env.PATH,LANG:'C.UTF-8',CI:'1',NODE_ENV:'test',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'};
function inside(relative){
  const full=path.resolve(base,relative);
  if(!full.startsWith(base+path.sep))throw Error('Path outside worker.');
  return full;
}
function checkFiles(){
  for(const [file,text,permissions] of files){
    const target=inside(file),stat=fs.lstatSync(target);
    if(!stat.isFile()||fs.realpathSync(target)!==target||!!(stat.mode&0o111)!==!!(permissions&0o111)||fs.readFileSync(target,'utf8')!==text)
      throw Error('Source or suite changed.');
  }
}
if(mode==='setup'){
  fs.mkdirSync(home,{mode:0o700});
  for(const [file,text,permissions] of files){
    const target=inside(file);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,text,{mode:permissions,flag:'wx'});
  }
  checkFiles();
  process.stdout.write(expected);
}else{
  checkFiles();
  const job=commands[Number(index)],cwd=inside(job.cwd),argv=job.argv.slice();
  if(fs.realpathSync(cwd)!==cwd)throw Error('Invalid work directory.');
  if(job.typeRoots!==undefined){
    const prefix=spawnSync('npm',['root','-g'],{env,encoding:'utf8',timeout:5000});
    if(prefix.status!==0)throw Error('Missing Node toolchain.');
    argv[job.typeRoots]=path.join(prefix.stdout.trim(),'@types');
  }
  if(mode==='accept'||mode==='qa')argv[job.workspaceIndex]=inside('source');
  const result=spawnSync(argv[0],argv.slice(1),{cwd,env,input:job.input,encoding:'utf8',timeout:job.timeout,killSignal:'SIGKILL',maxBuffer:440000});
  if(result.error||result.status===null)throw Error('Worker command incomplete.');
  checkFiles();
  process.stdout.write(JSON.stringify({stdout:result.stdout,stderr:result.stderr.slice(-20000),code:result.status}));
}
