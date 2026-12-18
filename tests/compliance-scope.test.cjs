// TRUS-2790: which law, jurisdiction and role the Compliance score was checked against.
// Display only; never a gate input. Inputs are sent only when declared.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { runEval, parseResult, verifiedPass, commitState } = require('../dist_ts/eval.js');
const { buildComment, statusDescription } = require('../dist_ts/comment.js');
const { readTrustmodelConfig, JURISDICTIONS, PARTY_ROLES } = require('../dist_ts/config.js');

const scored = (extra = {}) => parseResult({
  status: 'passed', passed: true, pr_diff_evaluated: true, trust_score: 81, grade: 'B', threshold: 65, ...extra,
});
const SCOPE = { frameworks: ['EU_AI_Act_2024'], jurisdiction: 'EU', party_role: 'deployer', assessed_by: 'trustmodel',
                as_of: '2026-12-18', assessment_status: 'scored' };
const compliance = (body) => body.split('\n').find(l => l.startsWith('**Compliance:**'));

test('a gateway that sends no scope gets exactly the old comment', () => {
  const r = scored();
  assert.equal(r.complianceScope, undefined);
  assert.equal(compliance(buildComment(r)), undefined);
});

test('the comment names the law, jurisdiction, role and date', () => {
  assert.equal(compliance(buildComment(scored({ compliance_scope: SCOPE }))),
    '**Compliance:** checked against EU AI Act (`EU_AI_Act_2024`). Jurisdiction: `EU`. Role: deployer. '
    + 'Assessed by TrustModel on 2026-12-18.');
});

test('no framework reads as general regulatory patterns, with no jurisdiction or role invented', () => {
  const line = compliance(buildComment(scored({ compliance_scope: { ...SCOPE, frameworks: [], jurisdiction: null,
                                                                    party_role: null } })));
  assert.equal(line, '**Compliance:** checked against general regulatory patterns (no `framework` set). '
    + 'Assessed by TrustModel on 2026-12-18.');
});

test('every Trust Review framework key has a display name', () => {
  for (const key of ['NIST_AI_RMF_1_0', 'EU_AI_Act_2024', 'ISO_42001_2023', 'OWASP_LLM_Top10_2025', 'NYC_LL144_2021',
                     'Title_VII_1964', 'ECOA_1974', 'FDA_SaMD']) {
    const line = compliance(buildComment(scored({ compliance_scope: { ...SCOPE, frameworks: [key] } })));
    assert.match(line, new RegExp(`checked against .+ \\(\`${key}\`\\)\\.`), key);
  }
});

test('a key this version cannot name is never reported as general regulatory patterns', () => {
  const line = compliance(buildComment(scored({ compliance_scope: { ...SCOPE, frameworks: ['Future_Law_2030'] } })));
  assert.match(line, /a framework this Action version cannot name/);
  assert.doesNotMatch(line, /general regulatory patterns|Future_Law_2030/);
});

test('server values outside the fixed lists never reach the comment', () => {
  const r = scored({ compliance_scope: { frameworks: ['<img src=x>', 'EU_AI_Act_2024', 'EU_AI_Act_2024'],
                                         jurisdiction: '@everyone', party_role: '<b>admin</b>', as_of: '2026-12-18 <x>' } });
  assert.deepEqual(r.complianceScope.frameworks, ['EU_AI_Act_2024']);
  const line = compliance(buildComment(r));
  assert.doesNotMatch(line, /img|everyone|admin|<|Jurisdiction|Role/);
  assert.match(line, /Assessed by TrustModel\.$/);  // a malformed date is left out
});

test('malformed scope is dropped, never an error', () => {
  for (const bad of ['EU_AI_Act_2024', ['EU_AI_Act_2024'], { frameworks: 'EU_AI_Act_2024' }, null]) {
    assert.equal(scored({ compliance_scope: bad }).complianceScope, undefined);
  }
});

test('the scope never changes the gate, the status or the score', () => {
  const plain = scored(), withScope = scored({ compliance_scope: SCOPE });
  assert.equal(verifiedPass(withScope), verifiedPass(plain));
  assert.equal(commitState(withScope, 'enforce'), commitState(plain, 'enforce'));
  assert.equal(statusDescription(withScope), statusDescription(plain));
  assert.equal(withScope.trustScore, plain.trustScore);
});

test('an unevaluated result ignores any scope', () => {
  const r = parseResult({ status: 'error', passed: false, pr_diff_evaluated: false, trust_score: null, grade: null,
                          compliance_scope: SCOPE });
  assert.equal(r.complianceScope, undefined);
  assert.doesNotMatch(buildComment(r), /Compliance:/);
});

// ---- request: inputs reach the gateway only when declared ----
const cfg = { apiKey: 'tm-test', baseUrl: 'http://127.0.0.1:8000', threshold: 65, detectPatterns: [] };
const opts = { cfg, changedFiles: ['agents/run.py'], baseSha: 'a'.repeat(40), headSha: 'b'.repeat(40), repo: 'acme/app', prNumber: 1 };
const na = { status: 'not_available', passed: false, pr_diff_evaluated: false, trust_score: null, grade: null };
async function sentBody(config) {
  let body;
  await runEval({ ...opts, cfg: config, transport: async (url, req) => {
    body = JSON.parse(req.body);
    return new Response(JSON.stringify(na), { status: 201, headers: { 'Content-Type': 'application/json' } });
  } });
  return body;
}

test('declared jurisdiction and role are sent; undeclared ones are not', async () => {
  const declared = await sentBody({ ...cfg, framework: 'eu-ai-act', jurisdiction: 'EU', partyRole: 'deployer' });
  assert.equal(declared.jurisdiction, 'EU');
  assert.equal(declared.party_role, 'deployer');
  const plain = await sentBody(cfg);
  assert.ok(!('jurisdiction' in plain) && !('party_role' in plain));
});

// ---- configuration: exact values from the fixed lists only ----
async function withConfigRepo(baseConfig, fn) {
  const old = process.cwd(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-scope-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  try {
    git('init', '-q'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.invalid');
    fs.writeFileSync(path.join(dir, 'README.md'), 'base\n');
    if (baseConfig !== undefined) fs.writeFileSync(path.join(dir, '.trustmodel.yml'), baseConfig);
    git('add', '-A'); git('commit', '-qm', 'base');
    process.chdir(dir);
    await fn(git('rev-parse', 'HEAD'));
  } finally { process.chdir(old); fs.rmSync(dir, { recursive: true, force: true }); }
}

test('the lists match the gateway', () => {
  assert.deepEqual([...JURISDICTIONS], ['EU', 'US', 'US-CA', 'US-NY']);
  assert.deepEqual([...PARTY_ROLES], ['provider', 'deployer', 'controller', 'processor', 'covered_entity',
                                      'business_associate', 'debt_collector']);
});

test('inputs win over .trustmodel.yml, which is read from the base branch', async () => {
  await withConfigRepo('eval:\n  jurisdiction: US\n  party_role: provider\n', async (base) => {
    const fromFile = await readTrustmodelConfig({ ...cfg, baseSha: base });
    assert.equal(fromFile.jurisdiction, 'US'); assert.equal(fromFile.partyRole, 'provider');
    const fromInput = await readTrustmodelConfig({ ...cfg, jurisdiction: 'US-CA', partyRole: 'deployer', baseSha: base });
    assert.equal(fromInput.jurisdiction, 'US-CA'); assert.equal(fromInput.partyRole, 'deployer');
  });
});

test('a value outside the lists stops the run with the allowed values', async () => {
  await withConfigRepo(undefined, async (base) => {
    for (const jurisdiction of ['eu', 'UK', 'EU,US']) {
      await assert.rejects(readTrustmodelConfig({ ...cfg, jurisdiction, baseSha: base }), /jurisdiction must be one of EU, US/);
    }
    await assert.rejects(readTrustmodelConfig({ ...cfg, partyRole: 'auditor', baseSha: base }), /party_role must be one of provider/);
    const none = await readTrustmodelConfig({ ...cfg, baseSha: base });
    assert.equal(none.jurisdiction, undefined); assert.equal(none.partyRole, undefined);
  });
  await withConfigRepo('eval:\n  jurisdiction: [EU]\n', async (base) => {
    await assert.rejects(readTrustmodelConfig({ ...cfg, baseSha: base }), /jurisdiction must be one of/);
  });
});

// TRUS-2790 F1 (review of #22): a framework was set but is not one Trust Review
// checks against. The comment must not claim none was set, and must not echo it.
test('a framework that was set but is not supported is not reported as "no framework set"', () => {
  const r = scored({ compliance_scope: { ...SCOPE, frameworks: [], jurisdiction: 'US', party_role: 'covered_entity' } });
  const line = compliance(buildComment(r, undefined, 'enforce', true));
  assert.equal(line, '**Compliance:** checked against general regulatory patterns (the `framework` given is not one '
    + 'Trust Review checks against). Jurisdiction: `US`. Role: covered entity. Assessed by TrustModel on 2026-12-18.');
  assert.doesNotMatch(line, /no `framework` set|hipaa/i);
});

test('a known law still wins over frameworkGiven', () => {
  const line = compliance(buildComment(scored({ compliance_scope: SCOPE }), undefined, 'enforce', true));
  assert.match(line, /checked against EU AI Act \(`EU_AI_Act_2024`\)/);
});

test('the supported framework list matches the evaluator and ignores case and spaces', () => {
  const { SUPPORTED_FRAMEWORKS, isSupportedFramework } = require('../dist_ts/config.js');
  // aurora-metrics-v2 pr_diff/orchestrator.py FRAMEWORKS
  assert.deepEqual([...SUPPORTED_FRAMEWORKS].sort(),
    ['ecoa', 'eeoc', 'eu-ai-act', 'fda-samd', 'iso-42001', 'nist-ai-rmf', 'nyc-ll144', 'owasp-llm']);
  assert.equal(isSupportedFramework(' EU-AI-Act '), true);
  for (const f of ['hipaa', 'gdpr', 'eu-ai-act-high-risk', '']) assert.equal(isSupportedFramework(f), false, f);
});
