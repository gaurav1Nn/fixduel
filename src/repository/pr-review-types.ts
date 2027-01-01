import type {ReviewPolicy,ReviewIdentity,ReviewAssessment} from './review-types';
import type {SkillSnapshot,DiscoveredSkill} from './skill-types';
import type {PrJob} from './pr-job-types';
import type {PrCheckRun} from './pr-execution-types';

export interface SavedReviewPolicy {
  version:number;
  configurationHash:string;
  policy:ReviewPolicy;
}
export interface PullReview {
  id:string;
  at:string;
  checkId:string;
  title:string;
  fingerprint:string;
  identity:ReviewIdentity;
  assessment:ReviewAssessment;
  stale:boolean;
  scope:'saved-patterns'|'isolated-pr';
  checks?:PrCheckRun[];
  changedFiles?:string[];
}
export interface ReviewPage {
  profileId:string;
  configurationHash:string;
  skills:SkillSnapshot[];
  policy?:SavedReviewPolicy;
  policyStale:boolean;
  reports:PullReview[];
  discovered?:DiscoveredSkill[];
  automation?:{enabled:boolean;checkedAt?:string;problem?:string};
  jobs?:PrJob[];
  execution?:{configured:boolean;available:boolean;reason?:string};
}
