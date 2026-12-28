import {isBuiltin} from 'node:module';
import {posix} from 'node:path';
import {redactPrivateText} from '../core/policy';
import type {ApprovedRepository} from './catalog';
import {safePath, excluded, canChange} from './profile';
import {git} from './workspace';

export interface ProjectOverview {
  profileId:string;
  revision:string;
  modules:{path:string;editable:boolean;imports:string[]}[];
  dependencies:string[];
  criteria:string[];
  partial:boolean;
}

const extensions = ['.ts','.tsx','.js','.jsx','.mjs','.cjs','.mts','.cts'];
const dependencyName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const sensitive = /(?:^|[\/._-])(?:config|secret|secrets|credentials|passwords?|tokens?|private[-_]?key)(?:[\/._-]|$)/i;

// Skip comments and standalone string literals. Only emit targets already known to
// the map, declared package names or Node built-ins. Never echo raw specifiers.
function importsOf(path:string, text:string, sources:Map<string,string>, packages:Set<string>) {
  const targets = new Set<string>();
  const tokens = /\/\/[^\n\r]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"\\]|\\[\s\S])*(?:"|$)|'(?:[^'\\]|\\[\s\S])*(?:'|$)|`(?:[^`\\]|\\[\s\S])*(?:`|$)|\b(?:from|import|require)\s*\(?\s*(["'])([^"'\r\n]{1,240})\1/g;
  for (const match of text.matchAll(tokens)) {
    const spec = match[2];
    if (!spec) continue;
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const base = posix.join(posix.dirname(path),spec);
      const target = [base,...extensions.map(ext => base+ext),...extensions.map(ext => base+'/index'+ext)]
        .find(candidate => sources.has(candidate));
      if (target) targets.add(target);
    } else if (isBuiltin(spec)) {
      targets.add(spec.startsWith('node:') ? spec : 'node:'+spec);
    } else {
      const dependency = spec.split('/').slice(0,spec.startsWith('@') ? 2 : 1).join('/');
      if (packages.has(dependency)) targets.add(dependency);
    }
    if (targets.size > 16) break;
  }
  return [...targets].sort();
}

export async function projectMap({profile,summary}:ApprovedRepository, signal:AbortSignal):Promise<ProjectOverview> {
  const {path:root,revision} = profile.repository;
  const budget = AbortSignal.any([signal,AbortSignal.timeout(Math.min(8000,profile.budgets.wallTimeMs))]);
  const read = (...args:string[]) => {
    budget.throwIfAborted();
    return git(root,['--no-lazy-fetch','-c','protocol.allow=never',...args],budget);
  };
  if ((await read('rev-parse','--show-toplevel')).trim() !== root ||
      (await read('rev-parse','--verify',revision+'^{commit}')).trim() !== revision) {
    throw new Error('The pinned repository is unavailable.');
  }
  const entries = (await read('ls-tree','--full-tree','-r','-l','-z',revision)).split('\0').filter(Boolean);
  if (entries.length > 2000) throw new Error('Tree exceeds the repository file limit.');
  const sources = new Map<string,string>();
  const packages = new Set<string>();
  const scrub = (text:string) => redactPrivateText(text,[root,profile.acceptance.directory]);
  let remaining = Math.min(1_000_000,profile.budgets.maxSnapshotBytes);
  let files = 0, partial = false;
  for (const entry of entries) {
    const item = /^100(?:644|755) blob ([a-f0-9]{40,64}) +(\d+)\t([^\n\r]+)$/.exec(entry);
    if (!item) { partial=true; continue; }
    const [,sha,size,path] = item;
    const manifest = posix.basename(path) === 'package.json';
    if (!manifest && !extensions.includes(posix.extname(path))) continue;
    if (!safePath(path) || excluded(path) || path.split('/').some(p => p.startsWith('.')) ||
        sensitive.test(path) || scrub(path) !== path || path.includes('\uFFFD') ||
        Number(size) > Math.min(remaining,96_000) || files >= 64) {
      partial = true;
      continue;
    }
    files++;
    remaining -= Number(size);
    const text = await read('cat-file','blob',sha);
    if (text.includes('\0') || text.includes('\uFFFD')) { partial = true; continue; }
    if (!manifest) {
      sources.set(path,text);
      continue;
    }
    try {
      const json = JSON.parse(text);
      if (!json || typeof json !== 'object' || Array.isArray(json)) { partial=true; continue; }
      for (const key of ['dependencies','devDependencies','peerDependencies','optionalDependencies']) {
        const names = json[key];
        if (names === undefined) continue;
        if (!names || typeof names !== 'object' || Array.isArray(names)) { partial=true; continue; }
        for (const name of Object.keys(names)) {
          if (packages.size >= 96 || name.length > 120 || !dependencyName.test(name) ||
              scrub(name) !== name || sensitive.test(name)) { partial=true; continue; }
          packages.add(name);
        }
      }
    } catch { partial=true; }
  }
  const modules = [...sources].map(([path,text]) => {
    budget.throwIfAborted();
    const targets = importsOf(path,text,sources,packages);
    if (targets.length > 16) partial = true;
    return {path,editable:canChange(profile,path),imports:targets.slice(0,16)};
  });
  return {profileId:profile.id,revision,modules,dependencies:[...packages].sort(),criteria:summary.criteria.map(scrub),partial};
}
