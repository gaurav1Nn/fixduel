import type {ReviewIdentity} from './review-types';

export type PrJobStatus='queued'|'running'|'completed'|'incomplete'|'failed'|'cancelled'|'superseded';

export interface PrJob {
  id:string;
  profileId:string;
  identity:ReviewIdentity;
  title:string;
  fingerprint:string;
  status:PrJobStatus;
  attempts:number;
  createdAt:string;
  updatedAt:string;
  lease?:{token:string;expiresAt:number};
  reportId?:string;
  error?:string;
  retryAt?:number;
  cancelReason?:'owner'|'closed';
  observation?:number;
}

export interface PrJobResult {
  status:'completed'|'incomplete'|'failed';
  reportId?:string;
  error?:string;
}
