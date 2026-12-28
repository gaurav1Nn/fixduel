export function flags(args:string[],allowed:string[]){
 const result:Record<string,string>={};for(let i=0;i<args.length;i+=2){const name=args[i];if(!name.startsWith('--')||!allowed.includes(name.slice(2))||result[name.slice(2)]!==undefined||!args[i+1]||args[i+1].startsWith('--'))throw new Error('Invalid or duplicate argument: '+name);result[name.slice(2)]=args[i+1];}return result;
}
