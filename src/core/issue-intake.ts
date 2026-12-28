import { requireApprovedRepository } from '../repository/catalog';
import { getGitHubConfig, GitHubApiError, GitHubClient } from './github';
import { redactPrivateText } from './policy';
import { BOOKING_CRITERIA } from './types';

export interface IssueDraft {
  number: number;
  url: string;
  repo: string;
  title: string;
  report: string;
  revision?: string;
  suggestedRule?: string;
  truncated: boolean;
}

// These are hints for the owner's review. Never change the approved rules based on issue text.
function relatedRule(text: string, rules: string[]) {
  const words = (value: string) => new Set(value.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu));
  const terms = words(text);
  let suggested: string | undefined, best = 0;
  for (const rule of rules) {
    const score = [...words(rule)].filter(term => terms.has(term) && !/^(with|that|from|this|when|only|have|after|same)$/.test(term)).length;
    if (score > best) { best = score; suggested = rule; }
  }
  return suggested;
}

function clean(value: string) {
  return redactPrivateText(value.replace(/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim());
}

// Keep the serialized draft within the run route's 12 kB body limit, including multi-byte characters.
function shorten(text: string, maxChars: number, maxBytes: number) {
  let output = '';
  for (const char of text) {
    maxBytes -= Buffer.byteLength(JSON.stringify(char)) - 2;
    if (maxBytes < 0 || output.length + char.length > maxChars) break;
    output += char;
  }
  return output;
}

export async function readIssueDraft(input: Record<string, unknown>): Promise<IssueDraft> {
  const { number, profileId } = input;
  if (Object.keys(input).some(key => !['number', 'profileId'].includes(key)) ||
      typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) {
    throw new Error('Enter a positive GitHub issue number for the selected repository.');
  }
  const profile = profileId === undefined ? undefined :
    await requireApprovedRepository(profileId).catch(() => { throw new Error('Choose a registered repository.'); });
  let config;
  try { config = getGitHubConfig(); } catch { throw new Error('Check your GitHub connector configuration.'); }
  if (!config) throw new Error('Connect GitHub in Connections before importing an issue.');
  const repo = profile ? profile.summary.github?.repo : config.repo;
  if (typeof repo !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split('/').some(part => /^\.{1,2}$/.test(part))) {
    throw new Error(profile ? 'This profile needs a registered GitHub repository.' : 'Select a booking repository in Connections first.');
  }

  const issue = await new GitHubClient(config).request(`/repos/${repo}/issues/${number}`).catch(error => {
    if (error instanceof GitHubApiError && error.status === 404) throw new Error('Issue not found. Check the number and repository access.');
    throw new Error('Could not read this issue. Check GitHub connector access and try again.');
  });
  const url = `https://github.com/${repo}/issues/${number}`;
  if (issue?.pull_request) throw new Error('Choose an open issue instead of a pull request.');
  if (issue?.number !== number || typeof issue.html_url !== 'string' || issue.html_url.toLowerCase() !== url.toLowerCase() ||
      typeof issue.title !== 'string' || !clean(issue.title) || (issue.body !== null && typeof issue.body !== 'string')) {
    throw new Error('GitHub did not return a matching issue for this repository.');
  }
  if (issue.state !== 'open') throw new Error('Only open issues can be imported.');

  const heading = clean(issue.title).replace(/\s+/g, ' ');
  const text = [heading, clean(issue.body ?? '')].filter(Boolean).join('\n\n');
  const title = shorten(`#${number} · ${heading}`, 160, 640);
  const excerpt = shorten(text, 4950, 8000);
  const rule = relatedRule(excerpt, profile?.summary.criteria ?? BOOKING_CRITERIA);
  return {
    number, repo, url, title,
    // Public runs can expose the edited report. Leave the private destination in the owner preview only.
    report: `${excerpt}\n\nGitHub issue #${number}`,
    revision: profile?.summary.revision, suggestedRule: rule && clean(rule),
    truncated: excerpt !== text || title.length < `#${number} · ${heading}`.length,
  };
}
