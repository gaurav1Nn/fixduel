import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isOwner } from '@/core/http';
import { getGitHubConfig } from '@/core/github';
import { knownClaudeAccess } from '@/repository/claude';
export const dynamic='force-dynamic';
const codexReady=()=>existsSync(join(process.env.CODEX_HOME||join(homedir(),'.codex'),'auth.json'));
export function GET(request:Request){const config=getGitHubConfig();return Response.json({owner:isOwner(request),backend:process.env.PROOF_BACKEND==='sprites'?'sprites':'local',agent:process.env.PROOF_AGENT==='openai'?'openai':process.env.PROOF_AGENT==='connector'?'connector':'codex',sprites:!!(process.env.SPRITE_TOKEN||process.env.SPRITES_TOKEN||existsSync(join(homedir(),'.fly/config.yml'))),model:process.env.PROOF_AGENT==='openai'?!!(process.env.OPENAI_API_KEY&&process.env.PROOF_MODEL):process.env.PROOF_AGENT==='connector'?!!process.env.PROOF_MODEL_URL:codexReady(),github:!!config?.repo,githubConnected:!!config?.gateway,box:false,voice:false,
  // The publish dialog names the real destination. Visitors never see it.
  ...(isOwner(request)?{codex:codexReady(),claude:knownClaudeAccess(),repository:config?.repo||process.env.PROOF_GITHUB_REPO,branch:config?.base||process.env.PROOF_GITHUB_BASE||'main'}:{})});}
