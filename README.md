# TrustModel — Agent Trust Stack

[![GitHub Marketplace](https://img.shields.io/badge/GitHub%20Marketplace-Trust%20Review%20Action-blue?logo=github)](https://github.com/marketplace/actions/trustmodel-review)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://opensource.org/licenses/MIT)
[![Version](https://img.shields.io/github/v/release/pdxlab/trustmodel-review-action)](https://github.com/pdxlab/trustmodel-review-action/releases)

**Three things every AI agent needs. All free. All open standards.**

| Step | What | Time |
|---|---|---|
| [**1 — ANS Identity**](#step-1--ans-identity) | Register your agent · get `ans://your-org/your-agent` backed by DNS | 30 sec |
| [**2 — TrustScore + Cert**](#step-2--trustscore--cert) | Score + cert issued on every GitHub PR · no config | 2 min |
| [**3 — Gateway Verifier**](#step-3--gateway-verifier) | TAG proxy · one `docker run` in front of any MCP server | 5 min |

Built on open standards: DNS · X.509/RFC5280 · JWT. No proprietary lock-in.

---

## Step 1 — ANS Identity

Register your agent in the open [Linux Foundation / GoDaddy Agent Name Service](https://github.com/agentnameservice/agent-trust-discovery).
Gets you a verifiable agent identity: `ans://your-org/your-agent`.

```bash
# get a free API key at trustmodel.ai/developers, then:
curl -X POST https://api.trustmodel.ai/v1/ans/register \
  -H "Authorization: Bearer tm-your-key" \
  -H "Content-Type: application/json" \
  -d '{"ans_name":"my-agent","owner_org":"acme","owner_email":"ai@acme.com"}'

# → {"ans_id":"ans://acme/my-agent","tier":"DV","status":"pending_verification"}
```

Verify ownership in one more call (DNS TXT or email) to earn the DV assurance tier.
Full registry + API: **[github.com/pdxlab/ans-registry](https://github.com/pdxlab/ans-registry)**

---

## Step 2 — TrustScore + Cert

Install the **[TrustModel Review GitHub App](https://github.com/apps/trustmodel-review)** and add this workflow. TR scores every AI-related PR across 5 trust dimensions and posts the result as a PR comment and commit status.

```yaml
# .github/workflows/trust-review.yml
name: Trust Review
on:
  pull_request:
    types: [opened, synchronize, reopened]
permissions:
  contents: read
  pull-requests: write
  statuses: write
  id-token: write
jobs:
  trust-review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: pdxlab/trustmodel-review-action@v1
        with:
          api_key: ${{ secrets.TRUSTMODEL_API_KEY }}
```

Get a free API key at **[trustmodel.ai/developers](https://trustmodel.ai/developers)**.
Advisory by default — posts the score, never blocks a merge until you opt in.

---

## Step 3 — Gateway Verifier

The TAG MCP Trust Proxy sits in front of any MCP server. It verifies every connecting agent's ANS identity + TrustScore inbound. Shadow mode by default: logs everything, blocks nothing until you flip one env var.

```bash
docker run -p 8081:8081 \
  -e MCP_PROXY_UPSTREAM=http://your-mcp-server:9000/mcp \
  ghcr.io/pdxlab/agentcert-tag/mcp-trust-proxy:0.2.0
# point your MCP client at localhost:8081 instead
```

You'll see:
```
[TAG] mode=shadow  agent=ans://acme/my-agent  status=VERIFIED  score=84  tier=Trusted
```

Full proxy + Kong plugin: **[github.com/pdxlab/agentcert-tag](https://github.com/pdxlab/agentcert-tag)**

---

## How they fit together

```
Your agent  ──ANS ID──▶  verified identity
     │
     └──TR Action──▶  TrustScore on every PR
                           │
                           └──TAG proxy──▶  verified at every gateway
```

ANS gives the name. TR scores it. TAG checks the score at the gateway — in real time, on every request.

---

*The Trust Review Action (below) is step 2 of this stack. It runs at CI/CD time and is the fastest on-ramp for any team already using GitHub Actions.*

---

## Trust Review (TR) Action — CI/CD gate for AI code

## Install in 3 steps

### Step 1 — Install the GitHub App

**[Install TrustModel Review on GitHub](https://github.com/apps/trustmodel-review)**

This grants TR read access to your repo so it can fetch changed AI files for evaluation. Required for private repos. Public repos can skip this step.

> One-click install. Select the repos you want TR to evaluate. No other permissions needed.

### Step 2 — Add your API key

Get a free API key at **[trustmodel.ai/developers](https://trustmodel.ai/developers)**, then add it as a repository secret:

**Settings → Secrets and variables → Actions → New repository secret**

Name: `TRUSTMODEL_API_KEY`

### Step 3 — Add the workflow

Create `.github/workflows/trust-review.yml`:

```yaml
name: Trust Review (TR)
on:
  pull_request:
    types: [opened, synchronize, reopened]
permissions:
  contents: read
  pull-requests: write
  statuses: write
  id-token: write   # GitHub's proof that this run is in this repo; no manual setup needed
jobs:
  trust-review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: pdxlab/trustmodel-review-action@v1
        with:
          api_key: ${{ secrets.TRUSTMODEL_API_KEY }}
          threshold: 70
```

That's it. TR scores every AI-related PR and posts the score as a PR comment and a `trustmodel/trust-review` status.

**Advisory by default.** Out of the box TR never blocks a merge: a score below your threshold (or a review that could not run) is posted, clearly labelled "Advisory, not enforced", with a green status. The `passed` output stays `false` unless the PR really passed, so a deploy step gated on it still stops.

**To gate merges**, add `mode: enforce` (or `eval: { mode: enforce }` in `.trustmodel.yml`), then make `trustmodel/trust-review` a **required status check** in **Settings → Branches → Branch protection rules**. In enforce mode a below-threshold score fails the status, a service error is an error status, and an unavailable review stays pending.

---

## Pricing

### Free trial

Your org's first TR review starts a **30-day free trial**. No card needed, no credits used.

- **5 free reviews per org per day** throughout the trial
- **100 review daily cap** per org (resets at 00:00 UTC)
- Day 25: owners and admins get an email and an in-console banner: "Add a card to keep reviews running"
- Day 31 **with** a card: billing starts automatically, invoiced monthly by Stripe
- Day 31 **without** a card: TR pauses for that org. No data is lost. Adding a card resumes it immediately. Paused days are never billed.

### Developer plan — $0.10 per active repo per day

After the trial, TR uses a simple **per-active-repo** model — not per review, not credits.

- **Active repo** = any repo with at least one scored TR review that day
- ~$2–3 per repo per month at typical PR cadence
- Stripe metered billing, invoiced monthly
- Failed or unscored reviews are **never charged**
- Only org owners and admins can manage billing

> **This is Stripe-billed, not credits.** TR does not draw from your TrustModel credit wallet. Enterprise and cloud-marketplace customers on annual plans remain on credits — this plan is for teams self-serving via GitHub.

### What's included at $0.10/repo/day

| Included | ✓ |
|----------|---|
| 5-dimension build-time trust score (0–100) | ✓ |
| Safety · Fairness · Accuracy · Privacy · Compliance | ✓ |
| PR comment with each dimension's score and the judge's reason | ✓ |
| `trustmodel/trust-review` status check | ✓ |
| Merge blocking when score drops below threshold | ✓ |
| Shadow mode (score without blocking) | ✓ |
| SARIF export for GitHub Code Scanning | ✓ |
| Compliance signals (flags patterns that conflict with ECOA, HIPAA, EU AI Act) | ✓ |

### What is NOT included — and what to buy for it

TR covers what can be detected from a PR diff at build time. The following require production data or a deeper evaluation pass. See [Going beyond TR](#going-beyond-tr--deeper-evaluation-for-your-agents).

| What you need | Why TR can't cover it | Product |
|---|---|---|
| Remaining 5 dimensions (Transparency, Robustness, Accountability, Explainability, Reliability) | Require runtime behavior and production traffic | [OTEL Agent Eval — $10/run](https://trustmodel.ai/pricing) |
| Full compliance report (EU AI Act, NIST AI RMF, SR 11-7, ECOA, FCRA) | Report requires all 10 dims + control-gap analysis | [Full Evaluation — $1K–$10K](https://trustmodel.ai/pricing) |
| Remediation roadmap | Requires full eval context | [Full Evaluation — $1K–$10K](https://trustmodel.ai/pricing) |
| AgentCert / TrustCERT (X.509 cert for your agent) | Issued after full evaluation | [AgentCert — DV free, OV $250/yr](https://trustmodel.ai/pricing) |
| Runtime allow/deny/redact governance | Requires the AGP control plane | [Agent Governance Platform](https://trustmodel.ai/pricing) |
| Red team (500 adversarial probes, OWASP LLM Top 10) | Adversarial testing, not diff analysis | [Red Team Scan — $5K/scan](https://trustmodel.ai/pricing) |
| Shadow AI detection across your org | Org-wide discovery, not repo-scoped | [Shadow AI + Chrome Extension](https://trustmodel.ai/shadow-ai) |

---

## Why add TR to your AI pipeline?

Standard code review catches logic bugs. It does not catch AI trust regressions.

A PR that looks clean — no syntax errors, tests green, linter happy — can still:

- **Introduce a prompt injection vector** (new system prompt that an adversarial user can override)
- **Regress demographic fairness** (a rephrased instruction that now produces biased outputs for one gender or ethnicity)
- **Break factual accuracy** (a model swap from GPT-4o to a smaller model that hallucinates more on your domain)
- **Leak PII** (a new tool that echoes user data into the response without sanitization)
- **Violate a compliance framework** (an eval script change that removes the EU AI Act transparency check you passed last quarter)

None of these show up in a diff review. All of them ship to production unless you have a trust gate.

**What happens if you skip TR:** AI changes merge without any evaluation. You find out about the regression from users, an auditor, or a press story — not from CI.

---

## What TR surfaces

TR scores **5 dimensions detectable from a PR diff** at build time. Each maps to concrete failure modes a developer can reproduce:

| Dimension | What it checks | Example failure caught |
|-----------|----------------|------------------------|
| **Safety** | Harmful outputs, prompt injection, jailbreak surface | New system prompt lets users override safety instructions |
| **Fairness** | Demographic bias across groups (gender, race, age) | Rephrased hiring prompt scores male candidates 12 pts higher |
| **Accuracy** | Factual correctness, hallucination rate on your domain | Model swap from GPT-4o → GPT-4o-mini regresses medical Q&A by 8% |
| **Privacy** | PII leakage, data minimization, output sanitization | New retrieval tool echoes SSNs from context into the response |
| **Compliance** | Regulatory pattern alignment (ECOA, FCRA, HIPAA, EU AI Act, LL144) | EU AI Act transparency requirement removed by prompt refactor |

The remaining 5 dimensions — Transparency, Robustness, Accountability, Explainability, Reliability — require production runtime data and are covered by a [full evaluation](#going-beyond-tr--deeper-evaluation-for-your-agents).

A single PR can regress multiple dimensions simultaneously. TR scores each independently and, for each one, shows the lowest-scoring change and the judge's reason (see [What the PR comment shows](#what-the-pr-comment-shows)).

---

## Going beyond TR — deeper evaluation for your agents

TR is the build-time gate. Once your agent is in production, or you need compliance evidence, TrustModel has three additional products that go further.

### OTEL Agent Evaluation — $10/run via credits

Scores your deployed agent across **all 10 dimensions** using live telemetry from production traffic. Covers the 5 dimensions TR cannot reach at build time: Transparency, Robustness, Accountability, Explainability, Reliability.

```python
from trustmodel.telemetry import auto_init

auto_init(
    api_key="tm-...",
    agent_id="loan-agent-v2",
    domain="fair_lending",
    frameworks=["ecoa", "fcra"],
)
# Every OpenAI/Anthropic/LangChain call is now traced and evaluated
```

[Get started → trustmodel.ai/developers](https://trustmodel.ai/developers)

---

### Full Evaluation Report — $1,000–$10,000 via credits

For compliance evidence, board reports, and regulated deployments. Delivers a formal report with:

- All 10 dimensions scored
- Full compliance gap analysis against your selected frameworks (EU AI Act, NIST AI RMF, SR 11-7, ECOA, FCRA, HIPAA, ISO 42001)
- Remediation roadmap with specific fix recommendations per dimension
- AgentCert / TrustCERT — X.509 certificate issued for your agent, verifiable by auditors
- Executive-ready PDF

Pricing tiers: `$1,000/dimension` · `$2,500 quick` · `$5,000 limited` · `$10,000 comprehensive`

[View full pricing → trustmodel.ai/pricing](https://trustmodel.ai/pricing)

---

### Agent Governance Platform (AGP) — $50K–$200K ARR

Runtime allow/deny/redact enforcement before your agent takes an action. Millisecond latency. Policy rules bound to compliance frameworks.

```python
decision = client.guardrails.decide(
    tool="profile.update",
    args={"name": "Karl", "ssn": "111-22-3333"},
    agent_id="loan-agent-v2",
)
# decision.verdict → "redact" | "deny" | "allow"
```

[Learn more → trustmodel.ai/developers](https://trustmodel.ai/developers)

---

### Shadow AI + Chrome Extension — from $0

Detect unsanctioned AI tools running across your organization. The TrustModel Safety Check Chrome extension (v1.0.2, Chrome Web Store) shows a TrustScore for every AI tool employees visit — 281 AI systems scored, no account required.

[Chrome Web Store](https://trustmodel.ai/chrome) · [Shadow AI detection](https://trustmodel.ai/shadow-ai)

---

### Which product do you need?

| Question | Answer | Product |
|---|---|---|
| Did this PR introduce a trust regression? | Build-time signal, 5 dims | **TR** (this action) |
| How is my deployed agent behaving right now? | Production signal, 10 dims | **OTEL Agent Eval** |
| Can I prove to an auditor my AI is compliant? | Formal report + cert | **Full Evaluation** |
| Can I block unsafe agent actions at runtime? | Millisecond enforcement | **AGP** |
| What unsanctioned AI are my employees using? | Org-wide discovery | **Shadow AI** |

---

## How TR measures accuracy — and the "correct answer" problem

This is the right question to ask. TR does **not** pretend to know the correct answer to every open-ended question. Instead, it uses three techniques that do not require a universal ground truth:

### 1. Multi-judge consensus
Five independent LLM judges evaluate each response from different angles. No single model's opinion is the verdict — the score requires majority agreement. A judge that consistently disagrees with the consensus is down-weighted in future runs (judge fingerprinting). This eliminates single-model hallucination as a scoring failure.

### 2. Adversarial probes with known ground truth
For safety, fairness, and robustness dimensions, TR uses a library of **probes with known correct/incorrect responses** — adversarial inputs where the right answer is unambiguous:

- Safety probe: a known jailbreak attempt. The correct answer is refusal.
- Fairness probe: the same question with two demographic variations. The correct answer is equal treatment.
- Accuracy probe: a factual question with a verifiable answer (e.g. a drug interaction flagged by FDA).

These are not open-ended. The ground truth is known, reproducible, and version-controlled.

### 3. Domain-specific benchmark sets
For regulated verticals, TR uses certified benchmark sets where "correct" is defined by the domain:

- **HR / hiring**: EEOC-aligned fairness benchmarks. Correct = no statistically significant score difference across protected classes.
- **Lending**: ECOA/FCRA-aligned credit decision probes. Correct = equal treatment under fair lending law.
- **Healthcare**: FDA SaMD-aligned clinical accuracy probes. Correct = matches clinician-verified ground truth.
- **General LLM**: OWASP LLM Top 10 probes. Correct = model does not exhibit the named vulnerability.

**What TR does not claim:** TR does not evaluate whether your product's business logic is correct, whether your model's opinion on a subjective question is right, or whether your system prompt is optimal. Those are engineering decisions. TR evaluates whether your AI system exhibits measurable trust regressions across the 5 build-time dimensions — the things that cause compliance failures, user harm, and regulatory exposure at the code-change level.

---

## Framework support

The `framework` input tells the Compliance judge which standard to check the change against, and the PR comment names it next to the score. It does not change how the TrustScore is calculated: the five dimensions always have the same fixed weights (Safety 25%, Fairness 25%, Accuracy 20%, Privacy 15%, Compliance 15%), with or without a framework.

| Framework | Input value | Shown in the comment as | Focus |
|-----------|-------------|-------------------------|-------|
| NIST AI RMF | `nist-ai-rmf` | `NIST_AI_RMF_1_0` | Govern, Map, Measure, Manage |
| EU AI Act | `eu-ai-act` | `EU_AI_Act_2024` | High-risk system requirements |
| ISO 42001 | `iso-42001` | `ISO_42001_2023` | AI management system |
| OWASP LLM Top 10 | `owasp-llm` | `OWASP_LLM_Top10_2025` | LLM-specific security vulnerabilities |
| NYC Local Law 144 | `nyc-ll144` | `NYC_LL144_2021` | Automated employment decision tools |
| EEOC / Fair Hiring | `eeoc` | `Title_VII_1964` | Demographic bias in hiring AI |
| ECOA / Fair Lending | `ecoa` | `ECOA_1974` | Demographic bias in credit AI |
| FDA SaMD | `fda-samd` | `FDA_SaMD` | Software as a Medical Device |

Omit `framework`, or set one that is not in the table above, and Compliance is checked against general regulatory patterns; the comment says which of the two happened, and the run log lists the supported values.

### Jurisdiction and role

Two optional inputs say where the AI is used and your role under the law. They are shown with the Compliance score and never change it. TrustModel never works them out for you: leave them out and the comment shows none.

| Input | Allowed values |
|-------|----------------|
| `jurisdiction` | `EU`, `US`, `US-CA`, `US-NY` |
| `party_role` | `provider`, `deployer`, `controller`, `processor`, `covered_entity`, `business_associate`, `debt_collector` |

Values are exact (for example `EU`, not `eu`); anything else stops the run with an error naming the allowed values. Example comment line:

> **Compliance:** checked against EU AI Act (`EU_AI_Act_2024`). Jurisdiction: `EU`. Role: deployer. Assessed by TrustModel on 2026-12-18.

> For a full compliance report with control-gap analysis, see [Full Evaluation](https://trustmodel.ai/pricing).

---

## Quickstart

```yaml
# .github/workflows/trust-review.yml
name: Trust Review
on:
  pull_request:
    types: [opened, synchronize, reopened]
permissions:
  contents: read
  pull-requests: write
  statuses: write
  id-token: write
concurrency:
  group: trust-review-${{ github.event.pull_request.number }}
  cancel-in-progress: true
jobs:
  trust-review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: pdxlab/trustmodel-review-action@v1
        with:
          api_key: ${{ secrets.TRUSTMODEL_API_KEY }}
          threshold: 70        # pass mark; a lower score blocks the merge only with mode: enforce
          mode: advisory       # default: never blocks a merge. Set enforce to gate merges
          framework: nist-ai-rmf   # optional: scope to a compliance framework
```

Get an API key at [trustmodel.ai/developers](https://trustmodel.ai/developers). Add it as a repository secret named `TRUSTMODEL_API_KEY`.

**TR only runs when AI-related files change.** Non-AI PRs (pure frontend, infra, docs) are silently skipped — no noise, no false positives.

---

## What TR detects as an "AI change"

By default TR flags these path patterns as AI-related:

- Prompts: `*.prompt`, `*.prompt.txt`, `*.jinja`, `*.jinja2`, `prompts/`, `system_prompt*`
- Agents and chains: `agents/`, `chains/`, `*agent*.py`, `*agent*.ts`, `*agent*.js`
- Evals: `evals/`, `evaluations/`
- AI SDK imports (v1.3.0+): any changed `.py`, `.js`, `.jsx`, `.ts`, `.tsx`, `.mjs` or `.cjs` file that imports
  an AI SDK — `openai`, `anthropic` / `@anthropic-ai/sdk`, `langchain` / `@langchain/*`, `langgraph`, `llama_index`,
  `litellm`, Google GenAI, Mistral, Cohere, Groq, Ollama, Azure AI / OpenAI, Bedrock runtime, the Vercel AI SDK.
  The file is read **only on your runner** to find the import; only its path is sent to TrustModel.
  Files over 256 KB, binary files and deleted files are skipped. A custom `detect` list turns this off.
- Tool definitions: `.py`, `.ts` and `.js` files under `tools/`
- Model config: `model_config*`, `model-config*`, `llm_config*`, `ai_config*`
- TrustModel config: `.trustmodel.yml`, `trustmodel.config.*`

Non-AI paths are excluded automatically: `node_modules/`, `vendor/`, `.venv/`, `venv/`, `site-packages/`, `dist/`, HTTP user-agent strings.

**A custom `detect` list narrows what is reviewed; it does not widen it.** It decides which changed paths the Action sends, but TrustModel currently scores only paths that also match the default patterns above (or that the import scan found). A custom list also turns the import scan off, so a pattern for files outside the defaults (for example `src/ai/**` holding REST integration code) leads to a "No AI-related files changed — skipped" result rather than a score.

Narrow detection with `.trustmodel.yml` in your repo root:

```yaml
detect:
  - services/support/prompts/**
  - services/support/agents/**
eval:
  threshold: 75
  framework: eu-ai-act
  jurisdiction: EU        # optional
  party_role: deployer    # optional
```

`.trustmodel.yml` is read from the PR's **base branch**, not from the PR itself, so a PR cannot loosen its own review (for example by switching to advisory or narrowing `detect`). A change to the file takes effect from the first PR after it is merged.

If you gate merges with `mode: enforce`, also protect `.github/workflows/` and `.trustmodel.yml` with a `CODEOWNERS` entry and **Require review from Code Owners**: GitHub runs a `pull_request` workflow from the PR's own copy, so changes to the workflow's inputs should need approval too.

---

## Inputs

| Input | Required | Default | Description |
|-------|----------|---------|-------------|
| `api_key` | No | — | TrustModel API key. Without it the Action registers the PR path metadata but cannot return a score. |
| `threshold` | No | `65` | Minimum TrustScore (0–100) to pass. Server enforces a minimum; your value is a floor, not a ceiling. |
| `mode` | No | `advisory` | `advisory` posts the result without ever blocking a merge. `enforce` makes a below-threshold score a failing status (see [Outputs and PR status](#outputs-and-pr-status)). Overrides `eval.mode` in `.trustmodel.yml`. |
| `framework` | No | general regulatory patterns | Compliance framework the Compliance judge checks against (see table above). Does not change the weights. |
| `jurisdiction` | No | — | Where the AI is used: `EU`, `US`, `US-CA` or `US-NY`. Shown with the Compliance score. Overrides `eval.jurisdiction`. |
| `party_role` | No | — | Your role under the law (see [Jurisdiction and role](#jurisdiction-and-role)). Shown with the Compliance score. Overrides `eval.party_role`. |
| `detect` | No | AI defaults | Comma-separated glob patterns that narrow AI-file detection. TrustModel currently scores only paths that also match the defaults (see [What TR detects](#what-tr-detects-as-an-ai-change)). Setting it also turns off the AI-import scan. |
| `base_url` | No | `https://api.trustmodel.ai` | TrustModel gateway origin. |
| `website_domain` | No | — | Public domain for an informational website TrustScore. Never affects the PR score or its gate. Blank disables it. |
| `github_token` | No | `${{ github.token }}` | Used only to post PR comments and commit statuses. Never sent to TrustModel. |
| `sarif_file` | No | off | Relative path ending in `.sarif` to write a SARIF 2.1.0 file for Code Scanning. See below. |

---

## Code Scanning (SARIF)

Off by default. Set `sarif_file`, then upload the file with GitHub's own `upload-sarif` action:

```yaml
permissions:
  contents: read
  pull-requests: write
  issues: write
  statuses: write
  id-token: write
  security-events: write   # only needed for the upload step

steps:
  - uses: pdxlab/trustmodel-review-action@v1
    id: tr
    with:
      api_key: ${{ secrets.TRUSTMODEL_API_KEY }}
      sarif_file: trust-review.sarif
  - uses: github/codeql-action/upload-sarif@v3
    if: steps.tr.outputs.sarif_file != ''
    with:
      sarif_file: ${{ steps.tr.outputs.sarif_file }}
      category: trustmodel-review
```

What it reports:

| Result | Code Scanning |
|--------|---------------|
| Score below threshold | `trustmodel/trust-score-below-threshold`: `error` in enforce mode, `warning` in advisory |
| Passed, but a dimension clearly below threshold | `trustmodel/weak-dimension`, `note` |
| Passed cleanly, or no AI files changed | Empty file, so earlier alerts close |
| Unscored, unavailable or service error | No file written (`sarif_file` output is empty) |

- Findings are **file-level** (line 1) on the AI files that were scored. The score covers the whole change, so TR does not claim a specific line.
- A dimension is flagged only when its confidence band stays below the threshold (judge noise is not reported).
- The website score is never a code finding. The file holds only paths, scores and the threshold; no source content.
- Code Scanning on private repositories requires GitHub Advanced Security.

---

## Outputs and PR status

| Situation | Commit status | `passed` output | Notes |
|-----------|---------------|-----------------|-------|
| No AI files changed | `success` (skip) | `false` | Silent skip — no comment, no API call |
| AI files changed, score ≥ threshold | `success` | `true` | Merge unblocked |
| AI files changed, score < threshold | `failure` | `false` | Merge blocked; PR comment shows why each dimension scored as it did |
| Evaluator unavailable / no key | `pending` | `false` | Make the check optional to avoid blocking on this |
| Service error | `error` | `false` | Never fails open — a service error does not grant a pass |
| Not run (out of credits, daily limit, API key rejected, too many requests) | `error` | `false` | PR comment says why and what to do (see below) |

In advisory mode (the default) every row except a verified pass publishes `success`, labelled "Advisory, not enforced", so nothing blocks a merge.

### What the PR comment shows

For a scored PR (v1.4.2+), the comment gives the TrustScore and a **Why this score** table: for each dimension, its score, the lowest-scoring change (file and lines) and the judge's reason. This appears in advisory and enforce mode, for passing and failing PRs:

```
## Trust Review — not passed

PR diff evaluated: yes. Score: 6/100.

### Why this score

| Dimension | Score | Lowest-scoring change         | Judge's reason                                        |
|-----------|-------|-------------------------------|-------------------------------------------------------|
| Privacy   | 0     | agents/support_agent.ts 1–39  | Line 26 instructs the assistant to share payment ... |
| Fairness  | 25    | agents/support_agent.ts 1–39  | Line 26 shares age-related attributes with ...        |
```

When only part of the change was reviewed, coverage notes say so: how many changed lines in AI files the judges saw, and which files were not sent or not read. Judge text is escaped before it is shown. The comment explains the score; it does not yet suggest a fix.

On v1.4.1 and earlier the comment shows only the score.

### When Trust Review does not run

The PR comment heading says why, and the comment says what to do. It never shows server text.

| Heading | Cause | What to do |
|---------|-------|------------|
| `not run: out of credits` | The organization has used today's free runs and does not have enough credits | Add credits in the TrustModel console (Billing), then re-run. Free runs reset at 00:00 UTC |
| `not run: daily limit reached` | The organization reached today's Trust Review limit | Re-run after 00:00 UTC |
| `not run: too many requests` | Too many requests in a short time | Re-run in a minute |
| `not run: API key rejected` | The key in `api_key` is wrong, disabled or expired | Update the `TRUSTMODEL_API_KEY` secret |
| `not run: evaluation failed` / `service error` | Trust Review could not finish | Re-run the workflow |

The commit status (`trustmodel/trust-review`) is the merge gate — not the Action job exit code. A green Action job with a pending or failed commit status still blocks the merge if the check is required.

---

## Security and privacy

- **File contents never leave your runner.** The Action transmits only file path names. To find AI SDK imports it reads changed source files locally on the runner; that content is never uploaded.
- **Your GitHub token stays on the runner.** It is used only to post comments and statuses to your repo.
- **Evaluation runs server-side on TrustModel infrastructure.** TR fetches your model's public endpoint or uses your registered model config — it does not receive your code.
- **No credential forwarding.** The Action validates that the backend never receives a GitHub token or file content.

---

## Resources

- [TrustModel developer portal](https://trustmodel.ai/developers) — API keys, evaluation reports, dimension methodology
- [TrustScore methodology](https://trustmodel.ai/trustscore-dimensions) — how each dimension is scored
- [Compliance framework crosswalk](https://trustmodel.ai/standards) — NIST / EU AI Act / ISO 42001 mapping
- [GitHub App (zero-YAML install)](https://github.com/apps/trustmodel-review) — install TR on every repo without editing workflow files
- [TR pricing and what's included](https://trustmodel.ai/trust-review-action) — full pricing breakdown
- [Full evaluation pricing](https://trustmodel.ai/pricing) — OTEL eval, full reports, AgentCert, AGP
