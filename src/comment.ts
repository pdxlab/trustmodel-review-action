import * as github from '@actions/github';
import { EvalResult, NotRunReason, Finding, LAW_NAMES, verifiedPass, commitState } from './eval';
import { ReviewMode } from './config';
import { WebsiteResult, websiteComment } from './website';
export const MARKER = '<!-- trustmodel-trust-review -->';
type Octokit = ReturnType<typeof github.getOctokit>;

// TRUS-2595: said on every advisory result that did not verifiably pass, so a
// green advisory status is never read as a passed review.
export const ADVISORY_NOTE = '_Advisory mode: this result does not block the merge. Set `mode: enforce` to gate merges on it._';

// Why Trust Review did not score this PR, in fixed text: the heading, what
// happened, what the user can do, and the short commit-status form.
const NOT_RUN: Record<NotRunReason, { title: string; what: string; next: string; status: string }> = {
  insufficient_credits: {
    title: 'not run: out of credits',
    what: 'Your TrustModel organization has used today\'s free Trust Review runs and does not have enough credits for another review.',
    next: 'Add credits in the TrustModel console (Billing), then re-run this workflow. Free runs reset daily at 00:00 UTC.',
    status: 'TR: Not run, out of credits. Add credits in the TrustModel console',
  },
  // TRUS-2635: no card after the trial (or a failed payment) and today's free reviews are used.
  payment_required: {
    title: 'not run: payment method required',
    what: 'Your TrustModel organization has used today\'s free Trust Review runs and has no working payment method: the free trial has ended or the last payment did not go through.',
    next: 'Add or update a card in the TrustModel console (Billing) for $0.10 per active repository per day, then re-run this workflow. Free runs reset daily at 00:00 UTC.',
    status: 'TR: Not run, payment required. Add a card in the TrustModel console',
  },
  daily_limit: {
    title: 'not run: daily limit reached',
    what: 'Your TrustModel organization reached today\'s Trust Review limit.',
    next: 'Reviews resume at 00:00 UTC; re-run this workflow then.',
    status: 'TR: Not run, daily review limit reached. Resumes 00:00 UTC',
  },
  rate_limited: {
    title: 'not run: too many requests',
    what: 'Trust Review received too many requests in a short time.',
    next: 'Re-run this workflow in a minute.',
    status: 'TR: Not run, too many requests. Re-run shortly',
  },
  api_key_rejected: {
    title: 'not run: API key rejected',
    what: 'TrustModel did not accept the API key passed to the `api_key` input.',
    next: 'Check that the repository secret (for example `TRUSTMODEL_API_KEY`) holds a current key that is not disabled or expired.',
    status: 'TR: Not run, API key rejected. Check the api_key secret',
  },
  service_error: {
    title: 'not run: service error',
    what: 'The Trust Review service could not complete the request.',
    next: 'Re-run this workflow to try again.',
    status: 'Trust Review service error; no passing gate issued',
  },
  evaluation_error: {
    title: 'not run: evaluation failed',
    what: 'Trust Review started but could not finish scoring this PR.',
    next: 'Re-run this workflow to try again.',
    status: 'Trust Review service error; no passing gate issued',
  },
  // TRUS-2689: repository verification.
  repo_not_connected: {
    title: 'not run: repository not verified',
    what: 'This workflow did not send GitHub\'s proof that it runs in this repository, so TrustModel could not read the changed files.',
    next: 'Add `id-token: write` under `permissions:` in this workflow and install the trustmodel-review GitHub App on this repository, then re-run. Pull requests from forks cannot be verified and are not scored.',
    status: 'TR: Not run, repository not verified. Add id-token: write',
  },
  repo_not_verified: {
    title: 'not run: repository not verified',
    what: 'GitHub could not confirm that this run comes from this repository.',
    next: 'Re-run this workflow. If it keeps happening, check that the workflow runs on `pull_request` in this repository.',
    status: 'TR: Not run, repository not verified',
  },
  github_app_not_installed: {
    title: 'not run: GitHub App not installed',
    what: 'The trustmodel-review GitHub App is not installed on this repository, so TrustModel cannot read the changed files.',
    next: 'Install the trustmodel-review GitHub App on this repository (all repositories, or select this one), then re-run this workflow.',
    status: 'TR: Not run, install the trustmodel-review GitHub App',
  },
  repo_verification_unavailable: {
    title: 'not run: verification unavailable',
    what: 'TrustModel could not reach GitHub to verify this repository.',
    next: 'Re-run this workflow to try again.',
    status: 'TR: Not run, GitHub verification unavailable. Re-run',
  },
};

// TRUS-2710: judge reasons and file paths come from the server and can echo PR
// content, including deliberate injection. Before they reach the comment:
// control, line-separator and bidi characters go, whitespace collapses, the
// text is cut, and every character that Markdown or GitHub could turn into
// formatting, HTML or a table cell boundary becomes an HTML entity.
// Entities alone do not stop GitHub's mentions, issue references and URL
// autolinks (those run on the decoded text), so a zero-width space is put
// after "@" and "#", inside "://" and after "www" first.
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g;
const MARKUP_CHARS = /[&<>"'`*_[\]()!#@~|\\{}+\-.:=^$%/]/g;
export function escapeText(raw: string, max = 300): string {
  const flat = raw.replace(UNSAFE_CHARS, ' ').replace(/\s+/g, ' ').trim();
  const cut = flat.length > max ? `${flat.slice(0, max)}…` : flat;
  const inert = cut.replace(/[@#]/g, c => `${c}\u200b`).replace(/:\/\//g, ':\u200b//').replace(/\bwww/gi, w => `${w}\u200b`);
  return inert.replace(MARKUP_CHARS, c => `&#${c.charCodeAt(0)};`);
}

const NOT_READ_WHY: Record<string, string> = { too_large: 'too large', not_text: 'not text', missing: 'not found' };
const MAX_LISTED_FILES = 10;

function where(f: Finding): string {
  const lines = f.lineStart === null ? '' : f.lineEnd !== null && f.lineEnd !== f.lineStart
    ? ` lines ${f.lineStart}–${f.lineEnd}` : ` line ${f.lineStart}`;
  return `${escapeText(f.path, 120)}${lines}`;
}

function listFiles(paths: string[]): string {
  const shown = paths.slice(0, MAX_LISTED_FILES).map(p => escapeText(p, 120)).join(', ');
  return paths.length > MAX_LISTED_FILES ? `${shown} and ${paths.length - MAX_LISTED_FILES} more` : shown;
}

// Why the score is what it is, and how much of the change the judges saw.
// Empty when the server sent neither (older gateways), so the comment is unchanged.
export function evidenceSection(result: EvalResult): string[] {
  const findings = result.findings ?? {};
  const scores = new Map((result.dimensions ?? []).map(d => [d.name, d.score]));
  const names = [...new Set([...Object.keys(findings), ...scores.keys()])]
    .filter(name => findings[name]?.length)
    .map(name => ({ name, score: scores.get(name) ?? findings[name][0].score }))
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
  const out: string[] = [];
  if (names.length) {
    out.push('', '### Why this score', '', '| Dimension | Score | Lowest-scoring change | Judge\'s reason |', '|---|---|---|---|');
    for (const { name, score } of names) {
      const worst = findings[name][0];
      const label = escapeText(name.charAt(0).toUpperCase() + name.slice(1).replace(/_/g, ' '), 40);
      const reason = worst.reasons.length ? escapeText(worst.reasons[0]) : '—';
      out.push(`| ${label} | ${Math.round(score)} | ${where(worst)} | ${reason} |`);
    }
  }
  const cov = result.coverage;
  if (cov) {
    const notes: string[] = [];
    if (cov.changedLines !== null && cov.changedLinesSent !== null && cov.changedLinesSent < cov.changedLines) {
      notes.push(`**Partly reviewed:** the judges saw ${cov.changedLinesSent} of ${cov.changedLines} changed lines in AI files.`);
    }
    if (cov.filesNotSent.length) notes.push(`Changed but not sent to the judges (review limit): ${listFiles(cov.filesNotSent)}.`);
    const notRead = Object.entries(cov.filesNotRead).filter(([, why]) => why !== 'missing');
    if (notRead.length) {
      const shown = notRead.slice(0, MAX_LISTED_FILES).map(([p, why]) => `${escapeText(p, 120)} (${NOT_READ_WHY[why]})`).join(', ');
      notes.push(`Not reviewed: ${shown}${notRead.length > MAX_LISTED_FILES ? ` and ${notRead.length - MAX_LISTED_FILES} more` : ''}.`);
    }
    if (cov.comparedAgainst === 'base_tip') {
      notes.push('Compared with the latest base-branch commit because GitHub could not find where this PR branched; newer base-branch changes may show as part of this PR.');
    }
    if (notes.length) out.push('', ...notes);
  }
  return out;
}

// TRUS-2790: which law, jurisdiction and role the Compliance score was checked
// against. Built only from fixed names and allowlisted codes. Empty when the
// server sent no scope, so the comment is unchanged for older gateways.
// `frameworkGiven`: the workflow or .trustmodel.yml set `framework`. Its value is
// never echoed: on a pull_request run the workflow file can come from the PR.
export function complianceScopeLine(result: EvalResult, frameworkGiven = false): string[] {
  const scope = result.complianceScope;
  if (!scope) return [];
  const laws = scope.frameworks.map(k => `${LAW_NAMES[k]} (\`${k}\`)`);
  const what = laws.length ? `checked against ${laws.join(', ')}`
    : scope.unnamedFrameworks ? 'checked against a framework this Action version cannot name; update the Action to see it'
    : frameworkGiven ? 'checked against general regulatory patterns (the `framework` given is not one Trust Review checks against)'
    : 'checked against general regulatory patterns (no `framework` set)';
  const parts = [`**Compliance:** ${what}.`];
  if (scope.jurisdiction) parts.push(`Jurisdiction: \`${scope.jurisdiction}\`.`);
  if (scope.partyRole) parts.push(`Role: ${scope.partyRole.replace(/_/g, ' ')}.`);
  parts.push(`Assessed by TrustModel${scope.asOf ? ` on ${scope.asOf}` : ''}.`);
  return ['', parts.join(' ')];
}

function prComment(result: EvalResult, mode: ReviewMode, frameworkGiven: boolean): string {
  const advisory = mode === 'advisory' && !verifiedPass(result) ? ['', ADVISORY_NOTE] : [];
  const notRun = !result.prDiffEvaluated && result.reason ? NOT_RUN[result.reason] : undefined;
  if (notRun) return [
    MARKER, `## Trust Review — ${notRun.title}`, '',
    `${notRun.what} **No code was evaluated and no passing gate was issued.**`, '',
    notRun.next,
    ...advisory,
  ].join('\n');
  if (!result.prDiffEvaluated) return [
    MARKER, '## Trust Review — not available', '',
    'The PR diff evaluator is not available. **No code was evaluated and no passing gate was issued.**', '',
    'Full PR-diff evaluation must ship before this can be a required merge gate.',
    ...advisory,
  ].join('\n');
  return [MARKER, `## Trust Review — ${verifiedPass(result) ? 'passed' : 'not passed'}`, '',
          `PR diff evaluated: yes. Score: ${result.trustScore ?? 'unscored'}/100.`,
          ...complianceScopeLine(result, frameworkGiven),
          ...evidenceSection(result),
          result.reportUrl ? `[Report](${result.reportUrl})` : '', ...advisory].join('\n');
}

export function buildComment(result: EvalResult, website?: WebsiteResult, mode: ReviewMode = 'enforce',
                             frameworkGiven = false): string {
  return prComment(result, mode, frameworkGiven) + websiteComment(website);
}

export function statusDescription(result: EvalResult, mode: ReviewMode = 'enforce'): string {
  const base = result.status === 'skipped' ? 'TR: No AI-related files changed — skipped' :
               !result.prDiffEvaluated && result.reason ? NOT_RUN[result.reason].status :
               result.status === 'not_available' ? 'TR: Evaluation unavailable; no passing gate issued' :
               result.status === 'error' ? 'Trust Review service error; no passing gate issued' :
               verifiedPass(result) ? 'Verified PR diff evaluation passed' : 'PR diff evaluation did not pass';
  if (mode !== 'advisory' || result.status === 'skipped' || verifiedPass(result)) return base;
  const score = result.prDiffEvaluated && result.trustScore !== null ? ` (${result.trustScore}/100)` : '';
  // GitHub caps status descriptions at 140 characters.
  return `Advisory, not enforced: ${base}${score}`.slice(0, 140);
}

export async function publishResult(opts: { octokit: Octokit; owner: string; repo: string; prNumber: number; headSha: string; result: EvalResult; website?: WebsiteResult; mode?: ReviewMode; frameworkGiven?: boolean }): Promise<void> {
  const { octokit, owner, repo, prNumber, headSha, result } = opts;
  const mode = opts.mode ?? 'enforce';
  // Publish the gate first. A comment failure can never suppress commit status.
  await octokit.rest.repos.createCommitStatus({ owner, repo, sha: headSha,
    state: commitState(result, mode),
    context: 'trustmodel/trust-review',
    description: statusDescription(result, mode),
    ...(result.reportUrl ? { target_url: result.reportUrl } : {}),
  });
  if (result.status === 'skipped') return; // Quiet non-AI skip: no comment or website scan.
  const current = await octokit.rest.pulls.get({ owner, repo, pull_number: prNumber });
  if (current.data.head.sha !== headSha) return; // an older push cannot replace the current PR comment
  let commentId: number | undefined;
  for await (const page of octokit.paginate.iterator(octokit.rest.issues.listComments, { owner, repo, issue_number: prNumber, per_page: 100 })) {
    const match = page.data.find(c => c.body?.includes(MARKER) && c.user?.type === 'Bot');
    if (match) { commentId = match.id; break; }
    // Same bounded pagination contract as the local runner.
    if (page.url && new URL(page.url).searchParams.get('page') === '10') throw new Error('Too many comment pages.');
  }
  const body = buildComment(result, opts.website, mode, opts.frameworkGiven ?? false);
  if (commentId) await octokit.rest.issues.updateComment({ owner, repo, comment_id: commentId, body });
  else await octokit.rest.issues.createComment({ owner, repo, issue_number: prNumber, body });
}
