import type {ReplayInput} from './qa';

export interface ChangedLine {file:string;code:string}
export interface BugPattern {
  id:string;kind:ReplayInput['kind'];title:string;mistake:string;advice:string;
  before:ChangedLine[];after:ChangedLine[];files:string[];
  sourceRun:string;learnedAt:string;cases:ReplayInput[];muted:boolean;
}
/** repeat: a saved test fails only with the change. similar: code resembles the mistake. existing: it already fails without the change. */
export interface Finding {
  patternId:string;level:'repeat'|'similar'|'existing';title:string;advice:string;
  file:string;line?:number;code?:string;learnedFrom:string;learnedAt:string;sourceRun:string;proof?:string;
}
export interface PatternCheck {
  id:string;at:string;baseRevision:string;compared:number;tested:number;findings:Finding[];note?:string;commentUrl?:string;
  configurationHash?:string;patternHash?:string;outdated?:boolean;retryable?:boolean;
  automatic?:boolean;dismissed?:boolean;
  source:{kind:'branch';name:string;head:string}|{kind:'pull';number:number;title:string;url:string;head:string};
}
export type ShownCheck=PatternCheck&{comment?:string};
export interface PullWatch {enabled:boolean;checkedAt?:string;problem?:string}
export interface PullWarning {profileId:string;name:string;number:number;title:string;repeated:boolean}
export interface PatternPage {profileId:string;github?:string;watch:PullWatch;patterns:BugPattern[];warnings:ShownCheck[];checks:ShownCheck[]}
