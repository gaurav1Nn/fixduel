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
export function assertPublishable(candidate: {status: string; patchHash?: string; evaluatedPatchHash?: string}, approvedHash: string) {
  if (candidate.status !== 'passed') throw new Error('Only a passed candidate may be published.');
  if (!candidate.patchHash || candidate.patchHash !== candidate.evaluatedPatchHash) throw new Error('This patch has not been evaluated.');
  if (approvedHash !== candidate.patchHash) throw new Error('The patch changed since approval. Review it again.');
}
export function safeEqual(a: string, b: string) { const x=Buffer.from(a), y=Buffer.from(b); return x.length===y.length && timingSafeEqual(x,y); }
export function publicError(e: unknown) { return (e instanceof Error ? e.message : 'Unexpected execution failure').replace(/(?:sk-|fm2_|FlyV1\s+|ghp_|github_pat_)[A-Za-z0-9_\-.:]+|Bearer\s+[^\s;,]+|proof_owner=[^\s;]+/gi,'[redacted]').slice(0,1800); }
