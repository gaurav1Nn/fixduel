import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { getGitHubConfig } from '@/core/github';
import { isOwner } from '@/core/http';
export const dynamic='force-dynamic';
export function GET(request:Request){return Response.json({owner:isOwner(request),backend:process.env.PROOF_BACKEND==='sprites'?'sprites':'local',agent:process.env.PROOF_AGENT==='openai'?'openai':process.env.PROOF_AGENT==='connector'?'connector':'codex',sprites:!!(process.env.SPRITE_TOKEN||process.env.SPRITES_TOKEN||existsSync(join(homedir(),'.fly/config.yml'))),model:process.env.PROOF_AGENT==='openai'?!!(process.env.OPENAI_API_KEY&&process.env.PROOF_MODEL):process.env.PROOF_AGENT==='connector'?!!process.env.PROOF_MODEL_URL:existsSync(join(process.env.CODEX_HOME||join(homedir(),'.codex'),'auth.json')),github:!!getGitHubConfig()?.repo,box:false,voice:false});}
