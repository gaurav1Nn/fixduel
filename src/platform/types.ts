export interface Workspace { id: string; path?: string; url?: string; evaluationToken: string }
export interface CommandResult { stdout: string; stderr: string; exitCode: number }
export interface Sandbox {
  kind: 'local'|'sprites';
  create(id:string, onCreated?: (workspaceId: string) => void):Promise<Workspace>;
  fork(source:Workspace,id:string, onCreated?: (workspaceId: string) => void):Promise<Workspace>;
  read(workspace:Workspace,path:string):Promise<string>;
  write(workspace:Workspace,path:string,content:string):Promise<void>;
  start(workspace:Workspace, signal?:AbortSignal):Promise<string>;
  destroy(workspace:Workspace):Promise<void>;
  deleteById?(id:string):Promise<void>;
  listOwned?():Promise<string[]>;
}
