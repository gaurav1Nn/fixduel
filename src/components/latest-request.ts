export class LatestRequest {
 private generation=0;
 private selected?:string;
 select(identity?:string){this.selected=identity;this.invalidate();}
 start():number;
 start(identity:string|undefined):number|undefined;
 start(...identity:[]|[string|undefined]){if(identity.length&&identity[0]!==this.selected)return undefined;return ++this.generation;}
 invalidate(){this.generation++;}
 commit(ticket:number,apply:()=>void){if(ticket===this.generation)apply();}
}
