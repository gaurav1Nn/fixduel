export interface AppCheckInput {
  root:string;
  home:string;
  backend:string;
  checkout?:string;
  signal:AbortSignal;
}

export interface AppOutcome {
  status:'passed'|'failed'|'inconclusive';
  detail:string;
  failureKey?:string;
}
