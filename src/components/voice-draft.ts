export type SpeechSegments = ArrayLike<{0:{transcript:string}; isFinal:boolean}>;

// Each recognition update includes the previous final results as well as mutable guesses.
export function readTranscript(results:SpeechSegments){
  const confirmed:string[]=[],partial:string[]=[];
  for(const segment of Array.from(results)){
    const phrase=segment[0]?.transcript.trim();
    if(phrase)(segment.isFinal?confirmed:partial).push(phrase);
  }
  return {confirmed:confirmed.join(' '),partial:partial.join(' ')};
}

const small='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens='twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');

function integer(phrase:string){
  if(/^\d{1,5}$/.test(phrase))return Number(phrase);
  const [first,next]=phrase.toLowerCase().split(/[ -]/);
  const base=tens.indexOf(first);
  if(base<0)return next===undefined?small.indexOf(first):-1;
  const digit=next===undefined?0:small.indexOf(next);
  return digit<0||digit>9?-1:(base+2)*10+digit;
}

// Only offer replacements in explicit price and count phrases. Never infer a currency
// from a bare number, round sub-cent values, or execute instructions from a transcript.
export function formatVoiceDraft(text:string){
  const count=/(^|\bwhen\s+)([a-z]+)(?=\s+(?:(?:simultaneous|concurrent|overlapping)\s+)?(?:items?|units?|products?|people|customers|users|reservations|bookings|retries|cancellations)\b)/gi;
  const price=/\b(at|for|charged|costs?|shows)\s+(\d+|[a-z]+(?:[ -][a-z]+)?)\s+dollars?\b(?:\s+(?:and\s+)?(\d+|[a-z]+(?:[ -][a-z]+)?)\s+cents?\b)?/gi;
  return text.replace(count,(original,prefix,word)=>{
    const n=integer(word);
    return n>=0&&n<=10?prefix+n:original;
  }).replace(price,(original,prefix,amount,fraction)=>{
    const dollars=integer(amount),cents=fraction===undefined?0:integer(fraction);
    if(dollars<0||cents<0||cents>99||dollars*100+cents>1_000_000)return original;
    return prefix+' $'+dollars+(fraction===undefined?'':'.'+String(cents).padStart(2,'0'));
  });
}
