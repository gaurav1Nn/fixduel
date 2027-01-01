import { createHash, timingSafeEqual } from 'node:crypto';
import type { PatchFile } from './types';
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const criteriaDigest = (criteria: string[]) => digest(JSON.stringify(criteria));
export function validatePatch(files: PatchFile[], allowed: string[]): PatchFile[] {
  if (!Array.isArray(files) || !files.length) throw new Error('An empty patch cannot be evaluated.');
  if (files.length > 12) throw new Error('Patch exceeds the allowed file count.');
  const seen = new Set<string>();
  for (const f of files) {
    if (!f || typeof f.path !== 'string' || typeof f.content !== 'string' || f.path.includes('..') || f.path.includes('\\') || !allowed.includes(f.path) || seen.has(f.path)) throw new Error('Patch path is not allowed. Tests and configuration are protected.');
    if (Buffer.byteLength(f.content) > 150_000) throw new Error('Patch file exceeds the allowed size.');
    seen.add(f.path);
  }
  return files;
}
export function assertPublishable(
  candidate: {status: string; patchHash?: string; evaluatedPatchHash?: string},
  approvedHash: string,
  destination?: { approvedRepo?: string; currentRepo?: string; approvedBase?: string; currentBase?: string }
) {
  if (candidate.status !== 'passed') throw new Error('Only a passed candidate may be published.');
  if (!candidate.patchHash || candidate.patchHash !== candidate.evaluatedPatchHash) throw new Error('This patch has not been evaluated.');
  if (approvedHash !== candidate.patchHash) throw new Error('The patch changed since approval. Review it again.');
  if (destination) {
    if (destination.approvedRepo && destination.currentRepo && destination.approvedRepo !== destination.currentRepo) {
      throw new Error('The destination repository changed after approval. Review it again.');
    }
    if (destination.approvedBase && destination.currentBase && destination.approvedBase !== destination.currentBase) {
      throw new Error('The destination branch changed after approval. Review it again.');
    }
  }
}
export function safeEqual(a: string, b: string) { const x=Buffer.from(a), y=Buffer.from(b); return x.length===y.length && timingSafeEqual(x,y); }
const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\bBearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [redacted]'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{10,}\b/g, '[redacted]'],
  [/\bgithub_pat_[A-Za-z0-9_]{10,}\b/g, '[redacted]'],
  [/\b(?:sk-[A-Za-z0-9_\-.:]+|fm2_[A-Za-z0-9_\-.:]+|FlyV1\s+[A-Za-z0-9_\-.:]+)/g, '[redacted]'],
  [/\b(proof_owner=)[^;\s]+/gi, '$1[redacted]'],
];
const SECRET_NAMES = ['PROOF_OWNER_TOKEN', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'PROOF_MODEL_API_KEY', 'SPRITE_TOKEN', 'SPRITES_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN'];
// Redaction can afford to hide ordinary text. Refusing a repository cannot, so these need
// realistic lengths, plus digits where a prefix also appears in prose, locales or class names.
const CREDENTIALS = [
  /\bBearer\s+(?=[\w.\-+/=]*\d)[\w.\-+/=]{20,}/i,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/,
  /\bsk-(?=[\w-]*\d)(?=[\w-]*[A-Z])[\w-]{20,}/,
  /\bfm2_[\w\-.:+/=]{20,}/,
];
export function containsCredential(text: string): boolean {
  return SECRET_NAMES.some(name => { const secret = process.env[name]; return !!secret && secret.length >= 8 && text.includes(secret); })
    || CREDENTIALS.some(pattern => pattern.test(text));
}
export function redactSecrets(value: string): string {
  let out = value;
  for (const name of SECRET_NAMES) {
    const secret = process.env[name];
    if (secret && secret.length >= 8) out = out.replaceAll(secret, '[redacted]');
  }
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/** Keep relative source paths, while excluding local host locations from portable/public text. */
export function redactPrivateText(value:string,knownPaths:readonly string[]=[]):string {
  let text=redactSecrets(value);
  for(const path of knownPaths)if(path)text=text.replaceAll(path,'[private path]');
  return text
    .replace(/\bfile:\/\/(?:localhost)?\/[^\s<>"'`]+/g,'[private path]')
    .replace(/(?<![\w.\/-])\/(?:Users|home|private|tmp|var|opt|usr|workspace|workspaces|root|Volumes|mnt|media|srv|app|data)\/[^\s<>"'`]+/g,'[private path]')
    .replace(/\b[A-Za-z]:[\\/][^\s<>"'`]+/g,'[private path]')
    .replace(/\\\\[^\s<>"'`]+[\\/][^\s<>"'`]+/g,'[private path]');
}
export function publicError(e: unknown) {
  const raw = e instanceof Error ? e.message : 'Unexpected execution failure';
  return redactSecrets(raw).slice(0, 1800);
}
