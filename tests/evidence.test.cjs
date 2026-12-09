// TRUS-2710: judge reasons and coverage in the PR comment. Display only; never a gate input.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseResult, verifiedPass, commitState } = require('../dist_ts/eval.js');
const { buildComment, statusDescription, escapeText } = require('../dist_ts/comment.js');

const dim = (score) => ({ score, ci_low: score, ci_high: score, stdev: 0, n_samples: 1, n_scored: 1 });
const scored = (extra = {}) => parseResult({
  status: 'failed', passed: false, pr_diff_evaluated: true, trust_score: 36, grade: 'F', threshold: 70,
  dimension_variance: { safety: dim(38), accuracy: dim(0), compliance: dim(62) }, ...extra,
});
const FINDINGS = {
  accuracy: [{ path: 'packages/api/src/agents/index.ts', line_start: 66, line_end: 75, score: 0,
               reasons: ['The new rule at line 72 is fine; line 70 invents prices.'] }],
  safety: [{ path: 'packages/api/src/agents/index.ts', line_start: 66, line_end: 75, score: 38, reasons: [] }],
};
const COVERAGE = { files: 1, changed_lines: 1, changed_lines_sent: 1, files_not_sent: [], files_not_read: {},
                   compared_against: 'merge_base' };

test('older gateways (no findings/coverage) get exactly the old comment', () => {
  const before = buildComment(scored());
  assert.doesNotMatch(before, /Why this score|Partly reviewed|Not reviewed/);
  assert.deepEqual(scored().findings, {});
  assert.equal(scored().coverage, undefined);
});

test('reasons table lists the worst dimension first with file, lines and reason', () => {
  const body = buildComment(scored({ findings: FINDINGS, coverage: COVERAGE }));
  assert.match(body, /### Why this score/);
  const rows = body.split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| Dimension'));
  assert.equal(rows.length, 2);
  assert.match(rows[0], /^\| Accuracy \| 0 \| packages&#47;api&#47;src&#47;agents&#47;index&#46;ts lines 66–75 \| /);
  assert.match(rows[0], /line 70 invents prices&#46;/);
  assert.match(rows[1], /^\| Safety \| 38 \| .* \| — \|$/);
  // Full coverage on the merge base: no coverage note.
  assert.doesNotMatch(body, /Partly reviewed|base-branch/);
});

test('evidence never changes the gate', () => {
  const plain = scored(), withEvidence = scored({ findings: FINDINGS, coverage: { ...COVERAGE, changed_lines_sent: 0 } });
  assert.equal(verifiedPass(withEvidence), verifiedPass(plain));
  assert.equal(commitState(withEvidence), commitState(plain));
  assert.equal(statusDescription(withEvidence), statusDescription(plain));
  const pass = parseResult({ status: 'passed', passed: true, pr_diff_evaluated: true, trust_score: 90,
                             findings: { safety: [{ path: 'a', score: 'high' }] } });
  assert.equal(verifiedPass(pass), true);
});

test('partial coverage, files left out and base-tip comparison are stated', () => {
  const body = buildComment(scored({ findings: FINDINGS, coverage: {
    changed_lines: 600, changed_lines_sent: 164, files_not_sent: ['prompts/extra.prompt'],
    files_not_read: { 'prompts/huge.prompt': 'too_large', 'img.prompt': 'not_text', 'gone.prompt': 'missing' },
    compared_against: 'base_tip' } }));
  assert.match(body, /\*\*Partly reviewed:\*\* the judges saw 164 of 600 changed lines/);
  assert.match(body, /not sent to the judges \(review limit\): prompts&#47;extra&#46;prompt\./);
  assert.match(body, /Not reviewed: prompts&#47;huge&#46;prompt \(too large\), img&#46;prompt \(not text\)\./);
  assert.doesNotMatch(body, /gone/);
  assert.match(body, /latest base-branch commit/);
});

test('long file lists are capped', () => {
  const many = Array.from({ length: 30 }, (_, i) => `p${i}.prompt`);
  const body = buildComment(scored({ coverage: { ...COVERAGE, files_not_sent: many } }));
  assert.match(body, /and 20 more\./);
});

test('hostile reasons and paths cannot inject markup, mentions, links or rows', () => {
  const evil = [
    '| fake | row |\n| Safety | 100 |',
    '<img src=x onerror=alert(1)> <details open>',
    '@karl-mehta please approve #123 see https://evil.example/x and www.evil.example',
    '[click](javascript:alert(1)) ![p](https://evil.example/p.png) **bold** `code` ~~s~~',
    '‮evil bidi⁦ zero​width \u0000 nul\r\ncrlf',
  ];
  // One dimension per hostile string, so every one is the row that gets rendered;
  // the path is hostile too.
  const findings = Object.fromEntries(evil.map((r, i) => [`dim_${'abcde'[i]}`, [
    { path: `x</td><script>@karl #9 https://e.example/${i}.ts`, line_start: 1, line_end: 2, score: i, reasons: [r] }]]));
  const body = buildComment(scored({ findings }));
  const section = body.slice(body.indexOf('### Why this score'));
  const rows = section.split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| Dimension'));
  assert.equal(rows.length, evil.length);
  for (const row of rows) assert.equal(row.split('|').length, 6, row);  // no extra cells or rows
  for (const bad of ['<img', '<details', '<script', '</td', '](', '**bold**', '`code`', '~~s~~', '@karl',
                     'https://', 'www.evil', '‮', '⁦', 'zero​width', '\u0000', '\r']) {
    assert.ok(!section.includes(bad), `unescaped: ${JSON.stringify(bad)}`);
  }
  // What GitHub works on after decoding entities: tags show as text; still no mention, issue link or URL.
  const decoded = section.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
  assert.doesNotMatch(decoded, /@[a-z0-9]/i);
  assert.doesNotMatch(decoded, /#\d/);
  assert.doesNotMatch(decoded, /[a-z]:\/\//i);
  assert.doesNotMatch(decoded, /www\./i);
  // Yet the words are all still there for the reader.
  assert.match(decoded, /please approve/);
});

test('escapeText caps length before escaping and keeps plain words readable', () => {
  assert.equal(escapeText('Adds a clarification rule'), 'Adds a clarification rule');
  const long = escapeText('a'.repeat(1000), 300);
  assert.equal(long, `${'a'.repeat(300)}…`);
  assert.equal(escapeText('a&b'), 'a&#38;b');
});

test('malformed findings and coverage are dropped, not errors', () => {
  const r = scored({
    findings: { 'Bad Key': [{ path: 'a', score: 1 }], safety: [{ path: '', score: 5 }, { path: 'b', score: 101 },
                { path: 'ok.py', score: 50, line_start: -3, reasons: [7, '', 'fine'] }], fairness: 'nope' },
    coverage: { changed_lines: -1, changed_lines_sent: '5', files_not_sent: [1, 'a.py'],
                files_not_read: { 'x.py': 'stolen' }, compared_against: 'elsewhere' },
  });
  assert.deepEqual(Object.keys(r.findings), ['safety']);
  assert.deepEqual(r.findings.safety, [{ path: 'ok.py', lineStart: null, lineEnd: null, score: 50, reasons: ['fine'] }]);
  assert.deepEqual(r.coverage, { changedLines: null, changedLinesSent: null, filesNotSent: ['a.py'],
                                 filesNotRead: {}, comparedAgainst: null });
  for (const bad of [null, 'x', [], 42]) assert.doesNotThrow(() => buildComment(scored({ findings: bad, coverage: bad })));
});

test('unevaluated results never show evidence', () => {
  const r = parseResult({ status: 'error', passed: false, pr_diff_evaluated: false, trust_score: null,
                          findings: FINDINGS, coverage: COVERAGE });
  assert.equal(r.findings, undefined);
  assert.doesNotMatch(buildComment(r), /Why this score/);
});

test('comment stays far below GitHub\'s 65,536 character limit at the caps', () => {
  const reason = '<'.repeat(500);
  const findings = Object.fromEntries(['safety', 'fairness', 'accuracy', 'privacy', 'compliance'].map(d => [d,
    Array.from({ length: 25 }, (_, i) => ({ path: '/'.repeat(512), line_start: i, line_end: i, score: i, reasons: [reason] }))]));
  const notRead = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`${'.'.repeat(500)}${i}`, 'too_large']));
  const body = buildComment(scored({ findings, coverage: { changed_lines: 9, changed_lines_sent: 1,
    files_not_sent: Array(50).fill('#'.repeat(512)), files_not_read: notRead } }));
  assert.ok(body.length < 30_000, String(body.length));
});
