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
