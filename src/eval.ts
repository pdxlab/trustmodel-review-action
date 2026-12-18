import * as core from '@actions/core';
import { Config, ReviewMode, JURISDICTIONS, PARTY_ROLES } from './config';

export type EvalStatus = 'skipped' | 'not_available' | 'passed' | 'failed' | 'error';
export interface EvalResult {
  status: EvalStatus;
  passed: boolean;
  prDiffEvaluated: boolean;
  trustScore: number | null;
  grade: string | null;
  message: string;
  reportUrl?: string;
  runId?: string;
  // TRUS-2596: only for an evaluated result. The threshold the server applied
  // and its per-dimension scores (dimension_variance), used for SARIF output.
  threshold?: number;
  dimensions?: DimensionScore[];
  // TRUS-2710: why each dimension scored as it did (judge reasons with file and
  // lines) and how much of the change the judges saw. Display only, never a gate
  // input. Server-supplied text: comment.ts escapes it before rendering.
  findings?: Record<string, Finding[]>;
  coverage?: Coverage;
  // TRUS-2790: what the Compliance score was checked against. Display only.
  // Absent when the gateway sent none (older gateway or evaluator).
  complianceScope?: ComplianceScope;
  // Why nothing was scored, when the Action knows. Chosen only from status
  // codes and reason codes, never from server text (see comment.ts).
  reason?: NotRunReason;
}
export type NotRunReason = 'insufficient_credits' | 'payment_required' | 'daily_limit' | 'rate_limited' | 'api_key_rejected'
  | 'service_error' | 'evaluation_error'
  // TRUS-2689: the repository could not be verified (see requestOidcToken).
  | 'repo_not_verified' | 'github_app_not_installed' | 'repo_verification_unavailable' | 'repo_not_connected';
// Reason codes the gateway sends on a not_available answer to a request that carried an OIDC token.
const VERIFY_REASONS: Record<string, NotRunReason> = {
  repo_not_verified: 'repo_not_verified', github_app_not_installed: 'github_app_not_installed',
  repo_verification_unavailable: 'repo_verification_unavailable',
};
// TRUS-2689: GitHub's signed proof that this run is in this repository, so TrustModel
// can score it without any manual setup. Needs `permissions: id-token: write`; PRs
// from forks never get one. Without it the request is sent exactly as before.
export const OIDC_AUDIENCE = 'trustmodel-review';
export async function requestOidcToken(getIDToken: (aud: string) => Promise<string> = core.getIDToken): Promise<string | undefined> {
  if (!process.env.ACTIONS_ID_TOKEN_REQUEST_URL) return undefined; // no id-token permission
  try {
    const token = await getIDToken(OIDC_AUDIENCE);
    if (!token) return undefined;
    core.setSecret(token);
    return token;
  } catch {
    return undefined;
  }
}
export interface DimensionScore { name: string; score: number; ciHigh: number | null }
export interface Finding { path: string; lineStart: number | null; lineEnd: number | null; score: number; reasons: string[] }
export interface Coverage {
  changedLines: number | null; changedLinesSent: number | null;
  filesNotSent: string[]; filesNotRead: Record<string, string>; comparedAgainst: string | null;
}
// TRUS-2790: the law keys a Trust Review framework can report, with the name the
// comment shows. Only these are displayed; the server's text never is.
export const LAW_NAMES: Record<string, string> = {
  NIST_AI_RMF_1_0: 'NIST AI RMF 1.0', EU_AI_Act_2024: 'EU AI Act', ISO_42001_2023: 'ISO/IEC 42001',
  OWASP_LLM_Top10_2025: 'OWASP Top 10 for LLM Applications (2025)', NYC_LL144_2021: 'NYC Local Law 144',
  Title_VII_1964: 'Title VII (EEOC)', ECOA_1974: 'ECOA', FDA_SaMD: 'FDA SaMD',
};
export interface ComplianceScope {
  frameworks: string[];
  // Keys the server sent that this Action version cannot name: the comment then
  // says a framework was checked, never "general regulatory patterns".
  unnamedFrameworks: number;
  jurisdiction: string | null; partyRole: string | null; asOf: string | null;
}
const isScore = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
// Extra detail, never a gate input: a malformed entry is dropped, never an error.
export function parseDimensions(raw: unknown): DimensionScore[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  return Object.entries(raw as Record<string, unknown>)
    .filter(([name, v]) => /^[a-z][a-z0-9_]{0,39}$/.test(name) && !!v && typeof v === 'object' && isScore((v as Record<string, unknown>).score))
    .slice(0, 20)
    .map(([name, v]) => {
      const { score, ci_high: ciHigh } = v as Record<string, unknown>;
      return { name, score: score as number, ciHigh: isScore(ciHigh) ? ciHigh : null };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
const DIMENSION_NAME = /^[a-z][a-z0-9_]{0,39}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const lineNo = (v: unknown): number | null => Number.isInteger(v) && (v as number) >= 0 ? v as number : null;
const text = (v: unknown, max: number): string | null => typeof v === 'string' && v.trim() ? v.slice(0, max) : null;
// Bounded and type-checked; anything malformed is dropped, never an error.
export function parseFindings(raw: unknown): Record<string, Finding[]> {
  if (!isRecord(raw)) return {};
  const out: Record<string, Finding[]> = {};
  for (const [name, items] of Object.entries(raw).slice(0, 20)) {
    if (!DIMENSION_NAME.test(name) || !Array.isArray(items)) continue;
    const rows: Finding[] = [];
    for (const item of items.slice(0, 25)) {
      if (!isRecord(item) || !isScore(item.score)) continue;
      const path = text(item.path, 512);
      if (!path) continue;
      const reasons = Array.isArray(item.reasons)
        ? item.reasons.slice(0, 10).map(r => text(r, 500)).filter((r): r is string => r !== null) : [];
      rows.push({ path, lineStart: lineNo(item.line_start), lineEnd: lineNo(item.line_end), score: item.score, reasons });
    }
    if (rows.length) out[name] = rows.sort((a, b) => a.score - b.score);
  }
  return out;
}
export function parseCoverage(raw: unknown): Coverage | undefined {
  if (!isRecord(raw)) return undefined;
  const count = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 ? v as number : null;
  const notRead: Record<string, string> = {};
  if (isRecord(raw.files_not_read)) {
    for (const [path, why] of Object.entries(raw.files_not_read).slice(0, 50)) {
      if (typeof why === 'string' && ['missing', 'too_large', 'not_text'].includes(why)) notRead[path.slice(0, 512)] = why;
    }
  }
  return {
    changedLines: count(raw.changed_lines), changedLinesSent: count(raw.changed_lines_sent),
    filesNotSent: Array.isArray(raw.files_not_sent)
      ? raw.files_not_sent.slice(0, 50).map(p => text(p, 512)).filter((p): p is string => p !== null) : [],
    filesNotRead: notRead,
    comparedAgainst: raw.compared_against === 'merge_base' || raw.compared_against === 'base_tip' ? raw.compared_against : null,
  };
}
export function parseComplianceScope(raw: unknown): ComplianceScope | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.frameworks)) return undefined;
  const keys = raw.frameworks.slice(0, 10).filter((k): k is string => typeof k === 'string');
  const frameworks = [...new Set(keys.filter(k => Object.prototype.hasOwnProperty.call(LAW_NAMES, k)))];
  const listed = (v: unknown, allowed: readonly string[]) => typeof v === 'string' && allowed.includes(v) ? v : null;
  return {
    frameworks, unnamedFrameworks: new Set(keys).size - frameworks.length,
    jurisdiction: listed(raw.jurisdiction, JURISDICTIONS), partyRole: listed(raw.party_role, PARTY_ROLES),
    asOf: typeof raw.as_of === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.as_of) ? raw.as_of : null,
  };
}
export const unavailable = (message = 'PR diff evaluation is not available. No code was evaluated.'): EvalResult => ({
  status: 'not_available', passed: false, prDiffEvaluated: false, trustScore: null, grade: null, message,
});
export const evaluationError = (): EvalResult => ({ ...unavailable('Trust Review service could not complete the request. No passing gate was issued.'), status: 'error' });
// An error result that says why. Same gate as any error: never a pass.
export const notRun = (reason: NotRunReason, runId?: string): EvalResult => ({ ...evaluationError(), reason, runId });
// Why a non-2xx answer means nothing was scored: out of credits or per-agent plan
// payment required (402, TRUS-2635), daily
// limit or plain throttling (429), a rejected key (401/403), else a service
// error. Only the status and the reason code are read; server text never is.
const REFUSAL_CODES: Record<string, NotRunReason> = { insufficient_credits: 'insufficient_credits', per_agent_payment_required: 'payment_required', tr_daily_limit_reached: 'daily_limit' };
async function refusal(response: Response): Promise<never> {
  const status = response.status;
  if (status === 401 || status === 403) throw new ReviewApiError(status, 'api_key_rejected');
  if (status !== 402 && status !== 429) throw new ReviewApiError(status, 'service_error');
  let body: Record<string, unknown> = {};
  try { body = await response.json() as Record<string, unknown>; } catch { /* no usable body */ }
  const runId = typeof body.run_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.run_id) ? body.run_id : undefined;
  const reason = typeof body.code === 'string' ? REFUSAL_CODES[body.code] : undefined;
  throw new ReviewApiError(status, reason ?? (status === 429 ? 'rate_limited' : 'service_error'), runId);
}
export const verifiedPass = (r: EvalResult): boolean => r.status === 'passed' && r.passed === true && r.prDiffEvaluated === true;
export const skipped = (): EvalResult => ({ ...unavailable('No AI-related files changed; review skipped. No code was evaluated.'), status: 'skipped' });
export function commitState(r: EvalResult, mode: ReviewMode = 'enforce'): 'success' | 'pending' | 'failure' | 'error' {
  if (r.status === 'skipped' || verifiedPass(r)) return 'success';
  // Advisory never blocks or hangs a merge. The status description and the
  // `passed` output still say the PR was not verified (see comment.ts).
  if (mode === 'advisory') return 'success';
  if (r.status === 'not_available') return 'pending';
  return r.status === 'failed' && r.prDiffEvaluated ? 'failure' : 'error';
}
export class ReviewApiError extends Error {
  constructor(readonly httpStatus: number, readonly reason: NotRunReason = 'service_error', readonly runId?: string) {
    super(`Trust Review API returned HTTP ${httpStatus}.`);
  }
}

export function parseResult(data: unknown): EvalResult {
  if (!data || typeof data !== 'object') throw new Error('Invalid Trust Review API response.');
  const d = data as Record<string, unknown>;
  if (!['not_available', 'passed', 'failed', 'error'].includes(String(d.status))) throw new Error('Unknown Trust Review status.');
  if (d.passed !== false && d.passed !== true) throw new Error('API response is missing its gate decision.');
  if (d.pr_diff_evaluated !== false && d.pr_diff_evaluated !== true) throw new Error('API response is missing evaluation evidence.');
  if ((d.status === 'passed' || d.passed === true) && !(d.status === 'passed' && d.passed === true && d.pr_diff_evaluated === true
      && typeof d.trust_score === 'number' && Number.isFinite(d.trust_score) && d.trust_score >= 0 && d.trust_score <= 100)) {
    throw new Error('Unverified or inconsistent passing result rejected.');
  }
  // TRUS-2605: the gateway found no AI-related file among the submitted paths, so
  // there was nothing to score. Treat it exactly like this Action's own no-AI skip
  // (success status, no comment). Only the reason code is used, never server text,
  // and only for an unevaluated, non-passing not_available answer.
  if (d.status === 'not_available' && d.reason === 'no_ai_changes' && d.passed === false && d.pr_diff_evaluated === false) {
    return { ...skipped(), runId: typeof d.run_id === 'string' ? d.run_id : undefined };
  }
  return {
    status: d.status as EvalStatus, passed: d.passed, prDiffEvaluated: d.pr_diff_evaluated,
    trustScore: d.pr_diff_evaluated && typeof d.trust_score === 'number' ? d.trust_score : null,
    grade: d.pr_diff_evaluated && typeof d.grade === 'string' ? d.grade : null,
    message: d.status === 'not_available' ? unavailable().message : d.status === 'error' ? evaluationError().message : 'PR diff evaluation completed.',
    reportUrl: typeof d.report_url === 'string' && /^https:\/\//.test(d.report_url) ? d.report_url : undefined,
    runId: typeof d.run_id === 'string' ? d.run_id : undefined,
    ...(d.status === 'error' ? { reason: 'evaluation_error' as const } : {}),
    ...(d.status === 'not_available' && typeof d.reason === 'string' && VERIFY_REASONS[d.reason]
      ? { reason: VERIFY_REASONS[d.reason] } : {}),
    ...(d.pr_diff_evaluated ? {
      threshold: Number.isInteger(d.threshold) && (d.threshold as number) >= 1 && (d.threshold as number) <= 100 ? d.threshold as number : undefined,
      dimensions: parseDimensions(d.dimension_variance),
      findings: parseFindings(d.findings),
      coverage: parseCoverage(d.coverage),
      complianceScope: parseComplianceScope(d.compliance_scope),
    } : {}),
  };
}

export interface RunEvalOpts {
  cfg: Config; changedFiles: string[]; baseSha: string; headSha: string; repo: string; prNumber: number;
  // TRUS-2642: paths found by an AI SDK import on this runner. Paths only.
  importMatchedFiles?: string[];
  // TRUS-2689: from requestOidcToken. Sent as a header, never in the body or logs.
  oidcToken?: string;
  transport?: typeof fetch; timeoutMs?: number; pollIntervalMs?: number;
}
export async function runEval(opts: RunEvalOpts): Promise<EvalResult> {
  if (!opts.cfg.apiKey) return unavailable('PR diff evaluation is not available. An API key is required to record metadata.');
  const transport = opts.transport ?? fetch;
  const deadline = Date.now() + (opts.timeoutMs ?? 300_000);
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-API-Key': opts.cfg.apiKey,
    ...(opts.oidcToken ? { 'X-GitHub-OIDC-Token': opts.oidcToken } : {}) };
  const response = await transport(`${opts.cfg.baseUrl}/v1/pr-trust/review/`, {
    method: 'POST', headers,
    body: JSON.stringify({ repo: opts.repo, pr_number: opts.prNumber, base_sha: opts.baseSha, head_sha: opts.headSha,
                           changed_files: opts.changedFiles, threshold: opts.cfg.threshold, framework: opts.cfg.framework ?? '',
                           // TRUS-2790: only when declared. A gateway that predates these
                           // fields refuses unknown keys, so an unset run is sent unchanged.
                           ...(opts.cfg.jurisdiction ? { jurisdiction: opts.cfg.jurisdiction } : {}),
                           ...(opts.cfg.partyRole ? { party_role: opts.cfg.partyRole } : {}),
                           // Sent only when non-empty, so such a PR's request is unchanged for older gateways.
                           ...(opts.importMatchedFiles?.length ? { import_matched_files: opts.importMatchedFiles } : {}) }),
    signal: AbortSignal.timeout(Math.max(1, Math.min(30_000, deadline - Date.now()))),
  });
  if (!response.ok) await refusal(response);
  let data = await response.json() as Record<string, unknown>;
  const runId = data.run_id;
  while (data.status === 'running' || data.status === 'pending') {
    if (typeof runId !== 'string' || !/^[0-9a-f-]{36}$/i.test(runId)) throw new Error('Missing review identifier.');
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('Trust Review timed out; no fallback assessment was performed.');
    await new Promise(resolve => setTimeout(resolve, Math.min(opts.pollIntervalMs ?? 3000, remaining)));
    if (Date.now() >= deadline) throw new Error('Trust Review timed out; no fallback assessment was performed.');
    const poll = await transport(`${opts.cfg.baseUrl}/v1/pr-trust/review/${runId}/`, {
      headers: { 'X-API-Key': opts.cfg.apiKey }, signal: AbortSignal.timeout(Math.max(1, Math.min(10_000, deadline - Date.now()))),
    });
    if (!poll.ok) await refusal(poll);
    data = await poll.json() as Record<string, unknown>;
  }
  const result = parseResult(data);
  // No OIDC token and no more specific answer: the likely fix is on this workflow.
  if (!opts.oidcToken && result.status === 'not_available' && !result.reason) return { ...result, reason: 'repo_not_connected' };
  return result;
}
