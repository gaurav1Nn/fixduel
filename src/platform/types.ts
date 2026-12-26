export interface Workspace { id: string; path?: string; url?: string; evaluationToken: string }
export interface CommandResult { stdout: string; stderr: string; exitCode: number }
export interface Sandbox {
  kind: 'local'|'sprites';
  adopt(id:string):Workspace;
  create(id:string):Promise<Workspace>;
  fork(source:Workspace,id:string):Promise<Workspace>;
  read(workspace:Workspace,path:string):Promise<string>;
  write(workspace:Workspace,path:string,content:string):Promise<void>;
  start(workspace:Workspace):Promise<string>;
  destroy(workspace:Workspace):Promise<void>;
}
