import {digest} from '../core/policy';
import type {Category,ReviewAssessment,ReviewEvidence,ReviewIdentity,ReviewPolicy} from './review-types';

export const CATEGORIES:readonly {id:Category;label:string;weight:number}[]=[
  {id:'business',label:'Business correctness',weight:20},
  {id:'security',label:'Security and privacy',weight:15},
  {id:'simulation',label:'Production simulation',weight:15},
  {id:'regression',label:'Regression testing',weight:10},
  {id:'mutation',label:'Mutation testing',weight:10},
  {id:'edgeCases',label:'Edge cases',weight:10},
  {id:'performance',label:'Performance and scalability',weight:8},
  {id:'compatibility',label:'Backward compatibility',weight:5},
  {id:'architecture',label:'Architecture',weight:4},
  {id:'release',label:'Deployment and rollback',weight:3},
];

const categoryIds=new Set(CATEGORIES.map(category=>category.id));
const statuses=new Set<ReviewEvidence['status']>(['passed','failed','inconclusive','pending','not_applicable']);
const sha256=/^[a-f0-9]{64}$/;
const commit=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

function fields(value:unknown,required:string[],optional:string[]=[]):asserts value is Record<string,unknown> {
  if(!value||typeof value!=='object'||Array.isArray(value)||
    required.some(key=>!Object.hasOwn(value,key))||
    Object.keys(value).some(key=>!required.includes(key)&&!optional.includes(key))) {
    throw new Error('The review contains missing or unsupported fields.');
  }
}

export function defaultPolicy(skillIds:string[]=[]):ReviewPolicy {
  return validatePolicy({version:1,required:CATEGORIES.map(category=>category.id),skillIds});
}

/** Owner-approved requirements are canonical so their hash ignores input ordering. */
export function validatePolicy(value:unknown):ReviewPolicy {
  fields(value,['version','required','skillIds']);
  if(value.version!==1||!Array.isArray(value.required)||!value.required.length||value.required.length>CATEGORIES.length||
    value.required.some(id=>typeof id!=='string'||!categoryIds.has(id as Category))||
    new Set(value.required).size!==value.required.length||
    !Array.isArray(value.skillIds)||value.skillIds.length>100||
    value.skillIds.some(id=>typeof id!=='string'||!sha256.test(id))||
    new Set(value.skillIds).size!==value.skillIds.length) {
    throw new Error('Choose distinct review categories and valid skill versions.');
  }
  return {
    version:1,
    required:CATEGORIES.filter(category=>(value.required as unknown[]).includes(category.id)).map(category=>category.id),
    skillIds:[...value.skillIds].sort(),
  };
}

function validateEvidence(value:unknown):ReviewEvidence[] {
  if(!Array.isArray(value)||value.length>CATEGORIES.length)throw new Error('Provide one evidence record per review category.');
  const seen=new Set<string>();
  return value.map(item=>{
    fields(item,['category','status','detail']);
    if(typeof item.category!=='string'||!categoryIds.has(item.category as Category)||seen.has(item.category)||
      typeof item.status!=='string'||!statuses.has(item.status as ReviewEvidence['status'])||
      typeof item.detail!=='string'||!item.detail.trim()||item.detail.length>2000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(item.detail)) {
      throw new Error('Each review check needs a valid category, status and recorded result.');
    }
    seen.add(item.category);
    return {category:item.category as Category,status:item.status as ReviewEvidence['status'],detail:item.detail.trim()};
  });
}

/** A number measures completed checks. It never overrides a failed requirement. */
export function assessReview(policy:ReviewPolicy,evidence:ReviewEvidence[]):ReviewAssessment {
  const approved=validatePolicy(policy);
  const observed=validateEvidence(evidence);
  const categories=approved.required.map(category=>observed.find(item=>item.category===category)??{
    category,status:'pending' as const,detail:'This required check has not run.',
  });
  const missing=categories.filter(item=>item.status!=='passed'&&item.status!=='failed').map(item=>item.category);
  const blockers=categories.filter(item=>item.status==='failed').map(item=>
    CATEGORIES.find(category=>category.id===item.category)!.label+' — '+item.detail);
  const weights=CATEGORIES.filter(category=>approved.required.includes(category.id));
  const total=weights.reduce((sum,category)=>sum+category.weight,0);
  const earned=weights.filter(category=>categories.find(item=>item.category===category.id)?.status==='passed')
    .reduce((sum,category)=>sum+category.weight,0);
  return {
    score:missing.length?null:Math.round(earned/total*100),
    coverage:Math.round((categories.length-missing.length)/categories.length*100),
    verdict:blockers.length?'blocked':missing.length?'incomplete':'ready',
    blockers,missing,categories,
  };
}

export function validateIdentity(value:unknown):ReviewIdentity {
  fields(value,['repository','pull','base','head','configurationHash','policyHash','datasetHash','skillsHash'],['merged']);
  const repository=typeof value.repository==='string'?value.repository:'';
  const parts=repository.split('/');
  if(parts.length!==2||!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(parts[0])||
    !/^[a-z0-9_.-]{1,100}$/i.test(parts[1])||['.','..','.git'].includes(parts[1].toLowerCase())||
    !Number.isSafeInteger(value.pull)||Number(value.pull)<1||
    typeof value.base!=='string'||!commit.test(value.base)||typeof value.head!=='string'||!commit.test(value.head)||
    value.merged!==undefined&&(typeof value.merged!=='string'||!commit.test(value.merged))||
    ['configurationHash','policyHash','datasetHash','skillsHash'].some(key=>typeof value[key]!=='string'||!sha256.test(value[key] as string))) {
    throw new Error('Review evidence must identify the repository, pull request and immutable revisions.');
  }
  return {
    repository:repository.toLowerCase(),pull:Number(value.pull),base:value.base,head:value.head,
    ...(value.merged===undefined?{}:{merged:value.merged as string}),
    configurationHash:value.configurationHash as string,policyHash:value.policyHash as string,
    datasetHash:value.datasetHash as string,skillsHash:value.skillsHash as string,
  };
}

/** Any revision or trusted-input change requires a separate review. */
export function reviewFingerprint(identity:ReviewIdentity):string {
  return digest(JSON.stringify(validateIdentity(identity)));
}
