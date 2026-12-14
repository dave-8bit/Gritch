# Gritch Master Defect Register

## Purpose and status

This register consolidates the approved, reconciled inspection findings from
the conversation. It is an evidence-led tracking document, not an
implementation plan. Findings marked **Inferred** or **Requires reproduction**
must not be treated as confirmed behavior until reproduced.

The inspection found no single authoritative register in the repository. The
README contained some relevant notes, and `IMPLEMENTATION.md` covered provider
reliability work; neither was a consolidated defect register.

### Severity and status

- **High** — meaningful data-loss, safety, or reliability impact.
- **Medium** — material correctness, reliability, or automation impact.
- **Low** — help, documentation, or presentation issue.
- **Confirmed** — current source directly demonstrates the behavior or gap.
- **Partially confirmed** — the underlying concern is valid, but the
  description or scope needs narrowing.
- **Inferred / Requires reproduction** — a plausible risk or reported behavior
  not established by the inspected source alone.
- **Not a defect as phrased** — the preliminary claim is contradicted by source;
  any narrower concern is recorded separately.

The earlier inspection assigned IDs to `HLP-01` and `MISS-01` through
`MISS-06`. Its other reconciled findings did not yet have stable IDs; those
findings are assigned `PRE-01` through `PRE-14` below. No finding from that
inspection is intentionally omitted.

## Register index

| ID | Phase | Severity | Status | Summary |
|---|---:|---|---|---|
| PRE-01 | 5 | Medium | Confirmed | `.kilo/worktrees` can contaminate inventory-based analysis |
| PRE-02 | 1 | Medium | Partially confirmed | Framework/build-tool heuristics can misclassify |
| PRE-03 | 1 | Medium | Partially confirmed | Heuristic evidence shares are presented as confidence |
| PRE-04 | 1 | Medium | Confirmed | A generic directory can trigger a monorepo classification |
| PRE-05 | 1 | Medium | Partially confirmed | Doctor's health grade is a file-presence checklist |
| PRE-06 | 4 | High | Confirmed | Changelog overwrites an existing `CHANGELOG.md` |
| PRE-07 | 4 | Medium | Confirmed | Commit confirmation defaults to yes |
| PRE-08 | 3 | N/A | Not a defect as phrased | Review category values are allowlist-validated |
| PRE-09 | 3 | High | Partially confirmed | Chat requests lack an explicit shared timeout |
| PRE-10 | 3 | Medium | Partially confirmed | Retry/fallback exists, with a secondary-provider edge case |
| PRE-11 | 2, 7 | Medium | Confirmed | `review --language` is accepted but unused |
| PRE-12 | 2, 3 | Medium | Requires reproduction | Explain may not cover reported commit scope; large input is unbounded |
| PRE-13 | 7 | Low | Confirmed | CLI banner says “powered by Groq” |
| PRE-14 | 7 | Medium | Confirmed | README recommends broad `git add .` staging |
| HLP-01 | 7 | Low | Confirmed | Command help omits operational details and examples |
| MISS-01 | 1 | Medium | Confirmed | Workspace dependency detection reads only root `package.json` |
| MISS-02 | 3 | Medium | Confirmed gap; consequence inferred | Review paths are not checked against supplied change evidence |
| MISS-03 | 3 | Medium | Confirmed | Missing credentials on a secondary provider can stop fallback early |
| MISS-04 | 5, 7 | Medium | Confirmed | Errors/review failures can exit successfully and errors go to stdout |
| MISS-05 | 5 | Medium | Confirmed | Changelog is written to current directory, not resolved repo root |
| MISS-06 | 2, 3 | Medium | Inferred risk | Explain sends an unbounded diff to the provider |

## Detailed findings

### Command help audit

The generated command help was inspected directly with
`node .\dist\index.js <command> --help`. Every command shows its Commander
description and automatic help option. `review` is the only command with a
custom option; the other 11 expose no custom command options. No generated help
includes examples or explains positional arguments.

| Command | Help assessment |
|---|---|
| `commit` | Description is incomplete: accepting the default confirmation runs `git commit`; help omits the side effect and yes default (`PRE-07`). |
| `review` | Staged-change description is accurate. `--language <lang>` defaults to `typescript` but is unused (`PRE-11`). |
| `changelog <from> <to>` | Required refs are visible but not explained; help omits overwrite behavior (`PRE-06`) and output location (`MISS-05`). |
| `explain <hash>` | Required hash is visible, but accepted revisions/examples and input limitations are not explained (`PRE-12`, `MISS-06`). |
| `inspect [rootPath]` | Description is directionally accurate; root-path default/resolution and detection limits are omitted. |
| `context [rootPath]` | Description is accurate but terse; root-path semantics and an example are omitted. |
| `architecture [rootPath]` | Description is accurate but does not explain the heuristic architecture/monorepo scope (`PRE-04`). |
| `dependencies [rootPath]` | “Repository dependencies” does not disclose that dependency data is root-manifest-only (`MISS-01`). |
| `stats [rootPath]` | Deterministic-statistics description is accurate but does not list the reported metrics or explain the root argument. |
| `doctor [rootPath]` | “Health” does not disclose that the score is a file-presence checklist (`PRE-05`). |
| `tree [rootPath]` | Description is accurate but omits display depth 3 and ignored-directory behavior (`src/commands/tree.ts:8`). |
| `history [rootPath]` | Description is accurate but omits the fixed 10-commit limit (`src/commands/history.ts:8`). |

### PRE-01 — `.kilo/worktrees` contaminates repository analysis

- **Severity:** Medium
- **Phase:** 5 — Shared core improvements
- **Status:** Confirmed
- **Evidence:** `src/inspect/ignore.ts:10-25` does not include `.kilo` in its
  default ignored directories. `src/inspect/walker.ts:54-66` applies those
  shared ignore rules. The inspected workspace contains
  `.kilo/worktrees/confirmed-shark`.
- **Expected:** Repository inventory should exclude nested assistant worktrees
  or otherwise make exclusions explicit and consistent.
- **Scope note:** Inventory-based file counts, language counts, and tree output
  can include nested worktree files. This does not establish that every
  detector reads those files.

### PRE-02 — Framework/build-tool heuristics can misclassify

- **Severity:** Medium
- **Phase:** 1 — Repository intelligence
- **Status:** Partially confirmed
- **Evidence:** Framework and dependency detection rely on root package metadata
  (`src/inspect/dependencies.ts:32`). Build-tool scripts are matched with
  substring checks (`src/inspect/buildTool.ts:52-65`); for example, `vitest`
  contains `vite` and can contribute Vite evidence.
- **Expected:** Detection should distinguish exact tool evidence from
  coincidental substrings and report the evidence behind each classification.
- **Scope note:** Keep the finding, but split reproducible false positives from
  the separate root-only workspace coverage issue in `MISS-01`.

### PRE-03 — Heuristic scores are presented as confidence

- **Severity:** Medium
- **Phase:** 1 — Repository intelligence
- **Status:** Partially confirmed
- **Evidence:** Detector confidence is derived from relative heuristic scores,
  for example `src/inspect/architecture.ts:74-85` and
  `src/inspect/framework.ts:209-216`, then displayed as “Confidence” in
  `src/inspect/formatter.ts:91`.
- **Expected:** Label these values as heuristic evidence scores, or calibrate
  them against representative detection outcomes before presenting them as
  probabilities.
- **Scope note:** The score arithmetic is not thereby proven incorrect; the
  concern is the unsubstantiated probability-like interpretation.

### PRE-04 — Generic directories can trigger a monorepo classification

- **Severity:** Medium
- **Phase:** 1 — Repository intelligence
- **Status:** Confirmed
- **Evidence:** A directory contributes architecture evidence at
  `src/inspect/architecture.ts:206-207`; the monorepo result is true above a
  confidence threshold when any directory evidence exists at
  `src/inspect/architecture.ts:238`. A single directory-only signal receives
  confidence `1 - 0.18 = 0.82`, exceeding the `0.25` threshold.
- **Expected:** A generic directory such as `backend/` or `services/` should
  not alone establish that a repository is a monorepo; require workspace
  evidence or stronger structural evidence.

### PRE-05 — Doctor's health grade measures asset presence, not operational health

- **Severity:** Medium
- **Phase:** 1 — Repository intelligence
- **Status:** Partially confirmed
- **Evidence:** `src/inspect/health.ts:19-30` defines a fixed set of assets, and
  `src/inspect/health.ts:128-129` computes a percentage from their presence.
  The README already describes this as file-presence based at
  `README.md:99`.
- **Expected:** Limit the label and claims to repository-asset completeness, or
  add checks that substantiate broader health claims.
- **Scope note:** The percentage calculation itself is consistent with the
  listed assets; the concern is equal weighting and the broader “health” name,
  not a demonstrated arithmetic defect.

### PRE-06 — Changelog generation overwrites existing content

- **Severity:** High
- **Phase:** 4 — Command safety
- **Status:** Confirmed
- **Evidence:** `src/commands/changelog.ts:57-58` writes directly to
  `CHANGELOG.md` using `fs.writeFileSync` without checking whether the file
  already exists.
- **Expected:** Preserve existing changelog content or require explicit,
  clearly disclosed overwrite consent.
- **Related finding:** The output-location mismatch is recorded separately as
  `MISS-05`.

### PRE-07 — Commit confirmation defaults to yes

- **Severity:** Medium
- **Phase:** 4 — Command safety
- **Status:** Confirmed
- **Evidence:** `src/commands/commit.ts:64-67` sets `default: true`;
  acceptance runs `git commit` at `src/commands/commit.ts:69-72`.
- **Expected:** Make the state-changing effect and default unmistakable; prefer
  an explicit opt-in before creating a commit.

### PRE-08 — Review category validation concern is inaccurate as phrased

- **Severity:** N/A — no defect confirmed on the claim that categories are
  unvalidated
- **Phase:** 3 — AI reliability
- **Status:** Not a defect as phrased
- **Evidence:** The parser validates categories against `REVIEW_CATEGORIES` at
  `src/core/ai/helpers/review-result.ts:26-38` and
  `src/core/ai/helpers/review-result.ts:152-154`. The prompt uses the same
  category list at `src/ai/prompts.ts:77`.
- **Expected:** Remove a finding that says there is no category allowlist. A
  claim that the allowlist lacks a required category needs a concrete
  requirement or reproducible response.
- **Related finding:** The distinct gap in validating file paths against
  supplied evidence is recorded as `MISS-02`.

### PRE-09 — AI chat requests lack an explicit shared timeout

- **Severity:** High
- **Phase:** 3 — AI reliability
- **Status:** Partially confirmed
- **Evidence:** Gemini, OpenRouter, and Ollama chat requests use plain `fetch`
  at `src/providers/gemini/gemini.provider.ts:54`,
  `src/providers/openrouter/openrouter.provider.ts:32`, and
  `src/providers/ollama/ollama.provider.ts:30`. The shared timeout helper is
  used for health probes at `src/core/ai/helpers/provider-health.ts:117`, not
  these chat calls. Groq uses its SDK without an explicit timeout in
  `src/providers/groq/groq.provider.ts:36`.
- **Expected:** Bound chat requests consistently and classify timeout errors
  for retry/fallback.
- **Scope note:** The inspected source does not establish whether the Groq SDK
  has an internal default timeout; verify that before claiming Groq has no
  timeout at all.

### PRE-10 — Retry/fallback is implemented, but has a secondary-provider gap

- **Severity:** Medium
- **Phase:** 3 — AI reliability
- **Status:** Partially confirmed
- **Evidence:** Bounded retries are implemented in
  `src/core/ai/helpers/retry.ts:4-15` and invoked by
  `src/core/ai/provider.orchestrator.ts:61-64`. Transient failures can advance
  to another provider. Non-retryable failures stop immediately at
  `src/core/ai/provider.orchestrator.ts:76-80`, and missing API keys are
  non-retryable at `src/core/ai/helpers/provider-error.ts:80-89`.
- **Expected:** Do not classify retries/fallback as wholly absent. Decide and
  document fail-fast behavior for the selected provider; handle unavailable
  secondary providers so they do not prevent reaching later viable providers.
- **Related finding:** The specific secondary-provider case is `MISS-03`.

### PRE-11 — `review --language` is accepted but unused

- **Severity:** Medium
- **Phase:** 2 — Command usefulness; Phase 7 — Terminal UI and documentation
- **Status:** Confirmed
- **Evidence:** Commander advertises the option at `src/index.ts:44-46`;
  `src/commands/review.ts:45` accepts it as `_language` and does not use it.
  The README also records the limitation at `README.md:287`.
- **Expected:** Either make language affect review behavior or remove the
  unused option and example.

### PRE-12 — Explain scope complaint is not established by source

- **Severity:** Medium
- **Phase:** 2 — Command usefulness; Phase 3 — AI reliability
- **Status:** Requires reproduction
- **Evidence:** `src/utils/git.ts:34-39` obtains `git show` output, and
  `src/commands/explain.ts:26-41` passes that diff into the prompt.
  `src/ai/prompts.ts:141-143` asks for changes, likely need, and impacts.
- **Expected:** Reproduce the reported omission with a specific commit and
  provider before asserting that ordinary commits are not covered. Track the
  separate large-input risk in `MISS-06`.

### PRE-13 — CLI banner is stale about the provider

- **Severity:** Low
- **Phase:** 7 — Terminal UI and documentation
- **Status:** Confirmed
- **Evidence:** The no-argument banner says “powered by Groq” at
  `src/index.ts:129`; the provider registry includes Groq, OpenRouter, Gemini,
  and Ollama at `src/core/ai/provider.registry.ts:24-31`.
- **Expected:** Use provider-neutral wording or reflect the configured provider.

### PRE-14 — README recommends broad staging

- **Severity:** Medium
- **Phase:** 7 — Terminal UI and documentation
- **Status:** Confirmed
- **Evidence:** The getting-started instructions use `git add .` at
  `README.md:154`.
- **Expected:** Demonstrate staging explicit paths and warn users to inspect
  staged changes before invoking review or commit.

### HLP-01 — Command help omits operational details and examples

- **Severity:** Low
- **Phase:** 7 — Terminal UI and documentation
- **Status:** Confirmed
- **Evidence:** Generated help was inspected for all 12 commands. Commander
  declarations are in `src/index.ts:35-116`. No command help provides examples
  or positional-argument descriptions. Only `review` has a custom option;
  its default is shown, but it is inert (`PRE-11`). The help does not disclose
  commit creation/default confirmation (`PRE-07`), changelog overwrite
  (`PRE-06`), tree depth 3, or history limit 10 (`src/commands/tree.ts:8` and
  `src/commands/history.ts:8`).
- **Expected:** Explain argument meaning, relevant defaults, limitations, and
  side effects; add examples where they reduce ambiguity. Avoid duplicating
  details already tracked by the specific findings above.

### MISS-01 — Workspace dependency detection reads only root `package.json`

- **Severity:** Medium
- **Phase:** 1 — Repository intelligence
- **Status:** Confirmed
- **Evidence:** `src/inspect/dependencies.ts:32-49` reads the root
  `package.json`; the profile passes the resolved root at
  `src/inspect/profile.ts:83-98`.
- **Expected:** Inspect supported workspace manifests or explicitly disclose
  that dependency and dependent framework/tool detection is root-only.

### MISS-02 — Review paths are not checked against supplied change evidence

- **Severity:** Medium
- **Phase:** 3 — AI reliability
- **Status:** Confirmed validation gap; consequence inferred
- **Evidence:** `validateReviewIssueFile` validates path shape and traversal at
  `src/core/ai/helpers/review-result.ts:118-136`. `validateIssue` calls it at
  `src/core/ai/helpers/review-result.ts:156-159` without checking membership
  in the changed-file evidence.
- **Expected:** Require each issue path to be among the supplied changed files;
  validate line references against the evidence if they are intended to refer
  to reviewed lines.

### MISS-03 — Missing secondary-provider credentials can stop fallback early

- **Severity:** Medium
- **Phase:** 3 — AI reliability
- **Status:** Confirmed
- **Evidence:** The orchestrator iterates through providers but throws on any
  non-fallback-worthy error at `src/core/ai/provider.orchestrator.ts:51-80`.
  Missing-key errors are non-retryable at
  `src/core/ai/helpers/provider-error.ts:80-89`.
- **Expected:** Skip an unavailable secondary provider and continue to later
  viable providers, or make the intentional stop behavior explicit.

### MISS-04 — Errors and failed reviews can exit successfully

- **Severity:** Medium
- **Phase:** 5 — Shared core improvements; Phase 7 — Terminal UI and documentation
- **Status:** Confirmed
- **Evidence:** Command registrations discard several command promises with
  `void`, for example `src/index.ts:38-60`. The global handler sets exit code
  1 only for rejected parse/action work at `src/index.ts:119-121`. Caught
  command errors print without setting the exit code, and review failure only
  prints a message at `src/commands/review.ts:129-137`. The shared
  `printError` writes to stdout at `src/utils/display.ts:11-12`.
- **Expected:** Use a shared failure policy that sets a nonzero exit code for
  command errors and failed reviews, and writes error diagnostics to stderr.

### MISS-05 — Changelog writes to the current directory, not the resolved root

- **Severity:** Medium
- **Phase:** 5 — Shared core improvements
- **Status:** Confirmed
- **Evidence:** `src/commands/changelog.ts:57-60` writes to
  `process.cwd()/CHANGELOG.md` and reports that it wrote to the project root.
- **Expected:** Resolve and use the repository root consistently, or clearly
  describe the current-directory behavior.

### MISS-06 — Explain sends an unbounded diff to the provider

- **Severity:** Medium
- **Phase:** 2 — Command usefulness; Phase 3 — AI reliability
- **Status:** Inferred risk
- **Evidence:** `src/utils/git.ts:34-39` returns the full `git show` output;
  `src/commands/explain.ts:26-41` passes it directly to the AI request without
  using the `trimDiff` helper used by commit generation.
- **Expected:** Apply an explicit input budget, report truncation, or otherwise
  handle provider context limits. This is a risk, not proof that the current
  explain output omits scope.

## Shared root causes

1. **Shared inventory and ignore rules:** `walkFiles` and
   `defaultIgnoreRules` feed multiple analyzers and tree output. Address
   worktree exclusions centrally rather than adding command-specific filters.
2. **Inconsistent path policy:** Analysis commands resolve repository roots,
   Git operations run relative to the current working directory, and changelog
   output also uses the current directory. Define and reuse one root/output
   policy.
3. **Root-only manifests and heuristic scoring:** Package-derived detectors
   share `loadDependencies`, while confidence derives from relative heuristic
   scores and directory names influence architecture. Improve the shared
   evidence model rather than patching each printed report independently.
4. **Provider orchestration and error classification:** Retry, fallback,
   missing-key errors, and timeouts are related. The timeout helper currently
   protects probes rather than chat requests; secondary-provider
   unavailability also needs a deliberate policy.
5. **Command catches and display helpers:** Commands catch errors locally,
   while shared display helpers use stdout. A shared exit-status and
   stderr/stdout policy would prevent inconsistent automation behavior.
6. **Duplicated help and documentation strings:** Commander descriptions,
   README examples, and the terminal banner are maintained separately. This
   contributes to inert options and stale or missing behavior disclosure.

## Eight-phase allocation

The established eight-phase roadmap is retained without redesign:

1. **Repository intelligence** — `PRE-02`, `PRE-03`, `PRE-04`, `PRE-05`,
   `MISS-01`.
2. **Command usefulness** — `PRE-11`, `PRE-12`, `MISS-06`.
3. **AI reliability** — `PRE-08`, `PRE-09`, `PRE-10`, `MISS-02`, `MISS-03`,
   `MISS-06`.
4. **Command safety** — `PRE-06`, `PRE-07`.
5. **Shared core improvements** — `PRE-01`, `MISS-04`, `MISS-05`.
6. **Performance optimisation** — Measure inventory-scan cost after exclusions
   and scope are corrected; the inspection identified no separate confirmed
   performance defect.
7. **Terminal UI and documentation** — `PRE-11`, `PRE-13`, `PRE-14`,
   `HLP-01`, `MISS-04`.
8. **Final verification and release** — Reproduce inferred findings and verify
   confirmed fixes with focused tests, all 12 generated help outputs, and
   command exit statuses.

## Engineering constraints and verification notes

- Do not treat inferred or reproduction-required findings as confirmed.
- Preserve the eight phases above; shared root causes should be addressed
  centrally rather than duplicated across commands.
- This register creation does not authorize implementation. Implement only
  after approval of the relevant findings and scope.
- For this document task, only this Markdown file is to be created; do not
  modify README/source files, run provider requests, or stage, commit, push,
  tag, or publish changes.
- The source inspection itself made no file changes and issued no provider
  requests. The pre-existing worktree changes are outside this register task.
