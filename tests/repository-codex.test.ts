import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCodexProposal,codexEnvironment} from '../src/repository/codex';
test('Codex proposals bind the final diff to reported token usage',()=>{
 const result=parseCodexProposal(JSON.stringify({summary:'Fix amount',diff:'diff --git a/a b/a\n'}),JSON.stringify({type:'turn.completed',usage:{input_tokens:120,output_tokens:30}}));
 assert.equal(result.tokens,150);assert.equal(result.diff,'diff --git a/a b/a\n');assert.equal(result.model,'Codex · authenticated subscription');
 assert.throws(()=>parseCodexProposal('{}',''),/proposal|usage/i);
 assert.throws(()=>parseCodexProposal(JSON.stringify({summary:'Fix',diff:'diff'}),JSON.stringify({type:'turn.completed',usage:{}})),/usage/i);
});
test('the Codex launcher does not forward API keys or GitHub credentials',()=>{
 const env=codexEnvironment();for(const key of ['OPENAI_API_KEY','OPENAI_BASE_URL','GITHUB_TOKEN','PROOF_OWNER_TOKEN','PROOF_MODEL_API_KEY'])assert.equal(env[key],undefined);
 assert.ok(env.HOME);
});

test('repair explanations are bounded public claims with explicit remaining limitations',()=>{
 const result=parseCodexProposal(JSON.stringify({summary:'Fix totals',diff:'diff',explanation:{cause:'Quantity includes an extra item.',changes:'Multiply price by the requested quantity.',limitations:['Synthetic currencies only.']}}),JSON.stringify({type:'turn.completed',usage:{input_tokens:100,output_tokens:50}}));
 assert.deepEqual(result.explanation,{cause:'Quantity includes an extra item.',changes:'Multiply price by the requested quantity.',limitations:['Synthetic currencies only.']});
 assert.throws(()=>parseCodexProposal(JSON.stringify({summary:'Fix',diff:'diff',explanation:{cause:'',changes:'Fix',limitations:[]}}),JSON.stringify({type:'turn.completed',usage:{input_tokens:1,output_tokens:1}})),/explanation/i);
});

test('blank or surplus limitations do not discard a repair',()=>{
 const usage=JSON.stringify({type:'turn.completed',usage:{input_tokens:1,output_tokens:1}});
 const parse=(limitations:unknown)=>parseCodexProposal(JSON.stringify({summary:'Fix',diff:'diff',explanation:{cause:'Cause',changes:'Fix',limitations}}),usage).explanation!.limitations;
 assert.deepEqual(parse(['']),[]);
 assert.deepEqual(parse(['',...Array.from({length:9},(_,i)=>'Limit '+i)]),Array.from({length:8},(_,i)=>'Limit '+i));
 assert.throws(()=>parse([7]),/explanation/i);
});
