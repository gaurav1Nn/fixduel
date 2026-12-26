// Single-owner service: use one bounded bucket, never user-supplied proxy IPs.
export class LoginThrottle {
 private count=0;
 private expires=0;
 constructor(private limit=10,private windowMs=60_000,private now=Date.now){}
 attempt(){
  const now=this.now();
  if(now>=this.expires){this.count=0;this.expires=now+this.windowMs;}
  if(this.count>=this.limit)return Math.max(1,Math.ceil((this.expires-now)/1000));
  this.count++;return 0;
 }
}
const state=globalThis as unknown as {proofLoginThrottle?:LoginThrottle};
export const loginThrottle=()=>state.proofLoginThrottle??=new LoginThrottle();
