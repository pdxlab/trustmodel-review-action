import { execFileSync } from 'child_process';
import { readFileSync, existsSync } from 'fs';
import * as yaml from 'js-yaml';

const CONFIG_PATH = '.trustmodel.yml';
const MAX_CONFIG_BYTES = 65536;

// TRUS-2790: where the AI is used and the team's role under the law, declared by
// the customer and never guessed. The same lists the gateway accepts
// (aurora-gateway agent_evaluation/compliance_scope.py); it rejects any other value.
export const JURISDICTIONS: readonly string[] = ['EU', 'US', 'US-CA', 'US-NY'];
export const PARTY_ROLES: readonly string[] = ['provider', 'deployer', 'controller', 'processor', 'covered_entity',
                                               'business_associate', 'debt_collector'];

// TRUS-2790: the `framework` values Trust Review checks against. The same slugs as
// aurora-metrics-v2 pr_diff/orchestrator.py FRAMEWORKS; any other value is
// accepted here but scored against general regulatory patterns.
export const SUPPORTED_FRAMEWORKS: readonly string[] = ['nist-ai-rmf', 'eu-ai-act', 'iso-42001', 'owasp-llm',
                                                        'nyc-ll144', 'eeoc', 'ecoa', 'fda-samd'];

export function isSupportedFramework(framework: string): boolean {
  return SUPPORTED_FRAMEWORKS.includes(framework.trim().toLowerCase());
}

export type ReviewMode = 'advisory' | 'enforce';
export const REVIEW_MODES: readonly ReviewMode[] = ['advisory', 'enforce'];

export interface Config {
  apiKey: string;
  threshold: number;
  // TRUS-2595: advisory (default) reports the score without blocking a merge;
  // enforce makes a below-threshold or unscored PR a failing commit status.
  mode: ReviewMode;
  framework?: string;
  jurisdiction?: string;
  partyRole?: string;
  detectPatterns: string[];
  baseUrl: string;
  // True when the PR's own .trustmodel.yml differs from the base branch's and
  // was therefore not applied to this run.
  prConfigIgnored?: boolean;
}

// .trustmodel.yml as it is at the PR's base commit, or undefined when the base
// has none. Throws when the base commit is not in the clone (shallow checkout)
// or the path is not a readable file: the caller fails closed, never falling
// back to the PR's own copy.
function readConfigAtBase(baseSha: string): string | undefined {
  if (!/^[0-9a-f]{40}$/i.test(baseSha)) throw new Error('Invalid base commit.');
  execFileSync('git', ['cat-file', '-e', `${baseSha}^{commit}`], { stdio: 'ignore' });
  const check = execFileSync('git', ['cat-file', '--batch-check'],
                             { input: `${baseSha}:${CONFIG_PATH}\n`, encoding: 'utf8' }).trim();
  if (check.endsWith(' missing')) return undefined;
  const m = /^[0-9a-f]{40,64} blob (\d+)$/.exec(check);
  if (!m) throw new Error('Invalid Trust Review configuration.');
  if (Number(m[1]) > MAX_CONFIG_BYTES) throw new Error('Trust Review configuration is too large.');
  return execFileSync('git', ['cat-file', 'blob', `${baseSha}:${CONFIG_PATH}`],
                      { encoding: 'utf8', maxBuffer: MAX_CONFIG_BYTES + 1 });
}

// Security: settings come from the PR's base commit, never from the PR's own
// checkout. Otherwise a PR could add `eval.mode: advisory`, a lower threshold or
// a `detect` list that matches nothing, and pass its own enforce gate. A change
// to .trustmodel.yml applies from the first PR after it is merged.
export async function readTrustmodelConfig(overrides: Omit<Config, 'threshold' | 'mode' | 'prConfigIgnored'> & { threshold?: number; mode?: string; baseSha: string }): Promise<Config> {
  const { baseSha, ...rest } = overrides;
  let doc: { detect?: unknown; eval?: { threshold?: unknown; framework?: unknown; mode?: unknown;
                                       jurisdiction?: unknown; party_role?: unknown } } = {};
  const raw = readConfigAtBase(baseSha);
  let prCopy: string | undefined;
  try { prCopy = existsSync(CONFIG_PATH) ? readFileSync(CONFIG_PATH, 'utf8') : undefined; } catch { prCopy = undefined; }
  const prConfigIgnored = prCopy !== raw;
  if (raw !== undefined) {
    const parsed = yaml.load(raw);
    if (parsed !== undefined && (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))) {
      throw new Error('Invalid Trust Review configuration.');
    }
    doc = (parsed || {}) as typeof doc;
  }
  const threshold = overrides.threshold ?? doc.eval?.threshold ?? 65;
  if (typeof threshold !== 'number' || !Number.isInteger(threshold) || threshold < 1 || threshold > 100) {
    throw new Error('threshold must be an integer from 1 to 100; the server may enforce a higher minimum.');
  }
  const detectPatterns = overrides.detectPatterns.length ? overrides.detectPatterns : (doc.detect ?? []);
  if (!Array.isArray(detectPatterns) || detectPatterns.some(p => typeof p !== 'string' || p.length > 512)) {
    throw new Error('detect must be an array of file-path patterns.');
  }
  const base = new URL(overrides.baseUrl);
  if (base.username || base.password || base.search || base.hash || !['', '/'].includes(base.pathname)
      || (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)))) {
    throw new Error('base_url must be an HTTPS gateway origin (HTTP is supported only for localhost tests).');
  }
  // Input wins, then .trustmodel.yml, then advisory. The input default is empty
  // so the file can take effect (an input default would always win).
  const mode = overrides.mode || doc.eval?.mode || 'advisory';
  if (typeof mode !== 'string' || !(REVIEW_MODES as readonly string[]).includes(mode)) {
    throw new Error('mode must be advisory or enforce.');
  }
  const framework = overrides.framework || doc.eval?.framework;
  if (framework !== undefined && (typeof framework !== 'string' || framework.length > 64)) throw new Error('Invalid framework.');
  // Input wins, then .trustmodel.yml. Exact values only (no case folding), as the gateway requires.
  const jurisdiction = overrides.jurisdiction || doc.eval?.jurisdiction;
  if (jurisdiction !== undefined && (typeof jurisdiction !== 'string' || !JURISDICTIONS.includes(jurisdiction))) {
    throw new Error(`jurisdiction must be one of ${JURISDICTIONS.join(', ')}.`);
  }
  const partyRole = overrides.partyRole || doc.eval?.party_role;
  if (partyRole !== undefined && (typeof partyRole !== 'string' || !PARTY_ROLES.includes(partyRole))) {
    throw new Error(`party_role must be one of ${PARTY_ROLES.join(', ')}.`);
  }
  return { ...rest, baseUrl: base.origin, threshold, framework, jurisdiction, partyRole, detectPatterns,
           mode: mode as ReviewMode, prConfigIgnored };
}
