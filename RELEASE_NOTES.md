# v1.5.0 — see what the Compliance score was checked against (TRUS-2790)

- The PR comment now says which law the Compliance score was checked against,
  for example `EU_AI_Act_2024`, or "general regulatory patterns" when no
  `framework` is set.
- A `framework` Trust Review does not check against (for example `hipaa` or
  `gdpr`) is checked against general regulatory patterns, and the comment now
  says so instead of "no `framework` set". The run log warns and lists the
  supported values: `nist-ai-rmf`, `eu-ai-act`, `iso-42001`, `owasp-llm`,
  `nyc-ll144`, `eeoc`, `ecoa`, `fda-samd`.
- New optional inputs `jurisdiction` (`EU`, `US`, `US-CA`, `US-NY`) and
  `party_role` (`provider`, `deployer`, `controller`, `processor`,
  `covered_entity`, `business_associate`, `debt_collector`), also readable as
  `eval.jurisdiction` / `eval.party_role` in `.trustmodel.yml`. They are shown
  with the Compliance score and never change it. Any other value stops the run
  with an error naming the allowed values.
- No change to the score, the dimension weights or the pass threshold. Runs
  without the new inputs send exactly the same request as v1.4.2, and a
  gateway that does not report the scope gets exactly the v1.4.2 comment.
- README: corrected. `framework` never re-weighted the score; the five
  dimensions always use fixed weights (25/25/20/15/15).

# v1.4.2 — see why each dimension got its score (TRUS-2710)

- The PR comment now has a **Why this score** table. For each dimension it
  shows the lowest-scoring change (file and lines) and the judge's reason.
- Coverage notes say when the review was partial: how many of the changed lines
  in AI files the judges saw, which files were not sent (review limit) or not
  read (too large, not text), and when the diff was compared with the latest
  base-branch commit because GitHub could not find where the PR branched.
- Display only, never a gate input. Missing or malformed detail from the server
  is dropped, never an error. A gateway that does not send it behaves exactly
  as v1.4.1.
- Judge text is escaped before it is shown: no Markdown or HTML from the
  server, and no @-mentions or #-links.
- Server side, no Action change needed: TrustModel now scores the lines the PR
  changed, not the start of each file, and Compliance is a scored dimension (it
  takes Transparency's 15% weight). Scores on existing PRs may move. A partly
  reviewed PR is scored on what was sent; it is not blocked for being partial.

# v1.4.1 — a PR can't change its own review settings (security)

- `.trustmodel.yml` is now read from the PR's base commit (the branch it merges
  into), not from the PR's own checkout. Before, a PR could add
  `eval.mode: advisory`, a lower `threshold` or a `detect` list that matches
  nothing, and turn its own enforce-mode review green.
- A change to `.trustmodel.yml` takes effect from the first PR after it is
  merged. A PR that changes the file gets a notice saying its settings apply
  after merge.
- Fails closed: if the base commit is not in the clone (checkout without
  `fetch-depth: 0`) the run reports an error, never the PR's copy. Use
  `fetch-depth: 0`, as every example already does.
- Unchanged: workflow inputs (`mode`, `threshold`, `detect`) still win over the
  file, and the default is still advisory.
- Enforce teams: protect the workflow file with CODEOWNERS and "Require review
  from Code Owners" (see README).

# v1.4.0 — repositories verified by GitHub, no manual setup (TRUS-2689)

- With `permissions: id-token: write`, the Action sends GitHub's signed OIDC token
  (audience `trustmodel-review`) in an `X-GitHub-OIDC-Token` header. It proves the
  run is in this repository, so TrustModel scores it as soon as the trustmodel-review
  GitHub App is installed on the repo, without anyone linking the install by hand.
- Without the permission, or on a PR from a fork, no token is sent and the request
  is exactly as before. If the PR then is not scored, the comment says to add
  `id-token: write` and install the App.
- New PR messages, from the reason code only: repository not verified, GitHub App
  not installed, verification unavailable. Gate unchanged: never a pass.
- A gateway that does not check the token behaves exactly as before.

## Also in v1.4.0: the PR says when a payment method is required (TRUS-2635)

- A 402 `per_agent_payment_required` from the gateway (an org on the per-agent
  plan whose trial ended without a card, or whose payment failed) now reads
  "not run: payment method required" with what to do next, instead of
  "service error".
- Chosen from the status and reason code only; server text is never shown.
- Gate unchanged: an `error` result, never a pass. A gateway that never sends
  the code behaves exactly as v1.3.0.
- The gateway now refuses only after the org's free daily reviews are used, so
  the message says so, gives the price ($0.10 per active repository per day) and
  that free runs reset at 00:00 UTC.

# v1.3.0 — AI code found by its imports, not only its path (TRUS-2642)

- A changed source file (`.py .js .jsx .ts .tsx .mjs .cjs`) that matches no path
  rule but imports an AI SDK (openai, anthropic, langchain, llama_index, litellm,
  Google GenAI, Mistral, Cohere, Groq, Ollama, Azure AI, Bedrock runtime, Vercel
  AI SDK) now counts as an AI change. Before, `src/services/openai_client.py` was
  skipped as "no AI-related files changed".
- The file is read with `git` on your runner only. Only its path is sent, in a
  new `import_matched_files` field; content is never uploaded.
- Bounded: at most 300 candidate files, 256 KB each; binary and deleted files are
  skipped; dependency, build and user-agent paths stay excluded. A git error
  falls back to path rules only.
- A custom `detect` list turns the import scan off.
- Requires a gateway that accepts `import_matched_files`. A PR with no import
  matches sends exactly the same request as v1.2.1.

# v1.2.1 — the PR says why Trust Review did not run (TRUS-2593)

- When Trust Review cannot score a PR, the comment heading and commit status now
  say why: out of credits (402 `insufficient_credits`), daily limit reached (429
  `tr_daily_limit_reached`), too many requests (429), API key rejected (401/403),
  evaluation failed, or service error. Each comes with what to do next.
  Previously every one of these read as "evaluator not available" or "service error".
- Chosen from the HTTP status and reason code only; server text is never shown.
- Gate unchanged: each is an `error` result, never a pass. Advisory mode stays
  green; enforce mode shows `error`.

# v1.2.0 — SARIF output for GitHub Code Scanning (TRUS-2596)

- New optional `sarif_file` input (off by default) writes a SARIF 2.1.0 file,
  and a `sarif_file` output gives its path. Upload it with
  `github/codeql-action/upload-sarif` (see README, "Code Scanning (SARIF)").
- Below threshold: an `error` in enforce mode, a `warning` in advisory. A pass
  with a dimension clearly below threshold: a `note`. Clean pass or no AI
  files: an empty file, so earlier alerts close. Unscored or error: no file.
- Findings are file-level on the scored AI files (the score covers the whole
  change). Dimensions within judge noise are not reported. Website scores are
  never findings. The SARIF step never changes the status, comment or `passed`.
- No new dependencies and no workflow artifact.

# v1.1.1 — "no AI files changed" is a quiet skip (TRUS-2605)

- When the gateway reports that none of the submitted paths are AI-related
  (`reason: no_ai_changes`), the Action now treats it exactly like its own
  no-AI skip: a success status "TR: No AI-related files changed — skipped",
  no PR comment, `status=skipped`, `passed=false`. Previously this showed
  "The PR diff evaluator is not available", which read as an outage.
- Honoured only for an unevaluated, non-passing `not_available` answer; the
  server's message text is never displayed.

# v1.1.0 — advisory mode by default (TRUS-2595)

- New `mode` input (`advisory` | `enforce`), also settable as `eval.mode` in
  `.trustmodel.yml`. Precedence: input, then the file, then `advisory`.
- **advisory (default):** never blocks or hangs a merge. Every result publishes a
  `success` status; anything that did not verifiably pass is described as
  "Advisory, not enforced: …" (with the score when there is one), and the PR
  comment says it is not blocking.
- **enforce:** exactly the v1.0.x gate: below threshold = `failure`, service
  error = `error`, unavailable = `pending`.
- The `passed` output is unchanged in both modes: `true` only for a
  server-verified pass. New `mode` output.
- An invalid `mode` is a configuration error, reported as enforce (never
  silently advisory).
- **Behaviour change for `@v1` users:** a below-threshold PR is now green unless
  you set `mode: enforce`. If you rely on TR blocking merges, add it.

# v1.0.2

- Node 24 runtime and CI.
- Quiet non-AI skip: successful commit status, no comment, no API/website request;
  `status=skipped`, `passed=false`, `pr_diff_evaluated=false`.
- Unavailable AI evaluation: pending commit status, successful Action job,
  `passed=false`. Pending checks still block merging if made required.
- Verified passes/failures and service errors use the commit status as the gate;
  publication failures fail the Action job. No website score can pass PR review.
- Path-only API contract, credentials kept on the client, sanitized result log.
- Optional explicit-domain website score, clearly labelled informational.

The PR diff evaluator has not shipped. This release does not add ten-dimension
code review, certificates, or scored reports to the dashboard. A no-key run
does not create a backend receipt. Keep this preview optional.

After merging PR #1, run `gh workflow run release.yml --ref main` in this repo.
The workflow tests main, verifies dist, publishes the version in package.json,
and updates the floating v1 tag with a lease. It cannot release a PR branch.
The console's Install Action buttons open this repository, and its snippet uses
@v1, so updating v1 is necessary for that snippet and existing workflows to use
the fix. Nothing should move the release tag before the PR is merged.
