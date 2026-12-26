export class LatestRequest {
 private generation=0;
 start(){return ++this.generation;}
 invalidate(){this.generation++;}
 commit(ticket:number,apply:()=>void){if(ticket===this.generation)apply();}
}
