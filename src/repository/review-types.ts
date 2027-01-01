export type Category='business'|'security'|'simulation'|'regression'|'mutation'|'edgeCases'|'performance'|'compatibility'|'architecture'|'release';

export interface ReviewPolicy {
  version:1;
  required:Category[];
  skillIds:string[];
}

export interface ReviewEvidence {
  category:Category;
  status:'passed'|'failed'|'inconclusive'|'pending'|'not_applicable';
  detail:string;
}

export interface ReviewIdentity {
  repository:string;
  pull:number;
  base:string;
  head:string;
  merged?:string;
  configurationHash:string;
  policyHash:string;
  datasetHash:string;
  skillsHash:string;
}

export interface ReviewAssessment {
  score:number|null;
  coverage:number;
  verdict:'ready'|'blocked'|'incomplete';
  blockers:string[];
  missing:Category[];
  categories:ReviewEvidence[];
}
