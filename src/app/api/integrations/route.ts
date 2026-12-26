import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isOwner } from '@/core/http';
export const dynamic='force-dynamic';
export function GET(request:Request){return Response.json({owner:isOwner(request),backend:process.env.PROOF_BACKEND==='sprites'?'sprites':'local',agent:process.env.PROOF_AGENT==='connector'?'connector':'codex',sprites:!!(process.env.SPRITE_TOKEN||process.env.SPRITES_TOKEN||existsSync(join(homedir(),'.fly/config.yml'))),model:process.env.PROOF_AGENT==='connector'?!!process.env.PROOF_MODEL_URL:existsSync(join(process.env.CODEX_HOME||join(homedir(),'.codex'),'auth.json')),github:!!process.env.PROOF_GITHUB_GATEWAY,box:!!process.env.PROOF_BOX_GATEWAY,voice:!!process.env.PROOF_DEEPGRAM_GATEWAY,
  // The publish dialog names the real destination. Visitors never see it.
  ...(isOwner(request)?{repository:process.env.PROOF_GITHUB_REPO||undefined,branch:process.env.PROOF_GITHUB_BASE||'main'}:{})});}
