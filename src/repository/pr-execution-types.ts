import type {Category} from './review-types';

export interface PrCheckRun {
  id:string;
  category:Category;
  revision:'base'|'merged';
  repeat:number;
  status:'passed'|'failed'|'inconclusive';
  detail:string;
  stdout:string;
  stderr:string;
  code:number;
  durationMs:number;
  assertions?:{id:string;passed:boolean;name?:string;detail?:string}[];
}
