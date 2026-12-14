# Gritch

<div align="center">

# Gritch

**A TypeScript CLI for Git workflows with repository-aware AI assistance.**

Gritch combines deterministic repository inspection with a provider-agnostic AI
layer. It helps developers generate commit messages, review staged changes,
explain commits, and produce changelogs while grounding AI requests in the
repository's actual structure and technologies.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-green.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue.svg)](https://www.typescriptlang.org/)

</div>

---

## Table of contents

- [Project identity](#project-identity)
- [Key features and benefits](#key-features-and-benefits)
- [Installation](#installation)
- [Getting started](#getting-started)
- [AI provider configuration](#ai-provider-configuration)
- [Complete CLI reference](#complete-cli-reference)
- [Architecture overview](#architecture-overview)
- [Repository memory](#repository-memory)
- [Code review architecture](#code-review-architecture)
- [Advantages and design principles](#advantages-and-design-principles)
- [Limitations](#limitations)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License and links](#license-and-links)

---

## Project identity

### What Gritch is

Gritch is an open-source command-line tool written in TypeScript. It wraps common
Git workflows with AI assistance that is informed by deterministic repository
analysis. Rather than sending a bare diff to a model, Gritch first inspects the
repository (languages, frameworks, build tools, dependencies, testing, linting,
database, ORM, architecture, health) and uses that context when generating
commit messages, reviewing changes, explaining commits, or generating changelogs.

### The problem it addresses

Developer workflows are fragmented: Git operations, code review, AI chat, and
repository analysis often live in separate tools. Provider availability is also
unreliable (rate limits, downtime, auth failures, timeouts). Gritch reduces
fragmentation by exposing one CLI surface over multiple AI providers with
runtime fallback, while keeping commands provider-agnostic.

### Intended users

- Individual developers wanting faster Git workflows and AI-assisted review.
- Students and learners exploring unfamiliar repositories.
- Open-source contributors needing quick repository understanding.
- Teams wanting consistent repository context and provider flexibility.
- Developers who prefer local inference via Ollama.

### How it differs from Git aliases

Gritch is not a thin wrapper around `git`. It performs deterministic repository
inspection, persists repository metadata in SQLite, composes evidence for review,
validates AI responses against a strict contract, and derives pass/fail
deterministically. AI output is treated as untrusted and never executed as shell
commands.

### Deterministic intelligence plus AI interpretation

- **Deterministic layer:** file inventory, detectors, change evidence, budgets,
  truncation reporting, and validation are rule-based and reproducible.
- **AI layer:** models interpret supplied evidence and return structured
  results. Gritch constrains and validates that output but does not guarantee
  semantic correctness.

---

## Key features and benefits

<table>
<tr><th>Capability</th><th>What it does</th><th>Developer benefit</th></tr>
<tr><td>AI commit messages</td><td>Generates a Conventional Commit message from staged changes plus repository context.</td><td>Faster, consistent commits aligned with project conventions.</td></tr>
<tr><td>Staged review</td><td>Runs an evidence-driven review of staged changes with explicit truncation reporting.</td><td>Reviews reflect actual repository context and clearly state evidence limits.</td></tr>
<tr><td>Changelog generation</td><td>Generates markdown changelog between two Git references and writes <code>CHANGELOG.md</code>.</td><td>Reduces manual release-note work.</td></tr>
<tr><td>Commit explanation</td><td>Explains a commit in plain English using its diff and repository context.</td><td>Makes Git history easier to understand.</td></tr>
<tr><td>Repository inspection</td><td>Detects languages, frameworks, tools, database/ORM, architecture, health.</td><td>Quick onboarding and environment understanding.</td></tr>
<tr><td>Repository context</td><td>Prints deterministic engineering context for AI or human use.</td><td>Reusable, stable project summary.</td></tr>
<tr><td>Architecture inspection</td><td>Reports detected architecture (monorepo/standard, workspace manager).</td><td>Helps reason about placement of changes.</td></tr>
<tr><td>Dependency analysis</td><td>Shows dependencies and package manager from inspection.</td><td>Visibility into project tooling and packages.</td></tr>
<tr><td>Repository statistics</td><td>Deterministic stats from the repository profile.</td><td>Quick project overview.</td></tr>
<tr><td>Health diagnostics</td><td>File-presence based health grade/score and tooling.</td><td>Spot missing tooling/config.</td></tr>
<tr><td>File tree</td><td>Prints repository file tree (depth 3).</td><td>Navigate structure quickly.</td></tr>
<tr><td>History</td><td>Shows recent commits.</td><td>Quick recent activity view.</td></tr>
<tr><td>Multi-provider AI</td><td>Supports Groq, Gemini, OpenRouter, Ollama with fallback.</td><td>Flexibility and resilience across providers.</td></tr>
<tr><td>SQLite repository memory</td><td>Persists profile snapshots and file metadata locally.</td><td>Avoids repeated full rescans; enables retrieval.</td></tr>
<tr><td>Evidence-driven review</td><td>Staged diff + metadata + bounded contents + facts + validation.</td><td>More grounded reviews than diff-only prompts.</td></tr>
</table>

---

## Installation

### Prerequisites

- Node.js 22 or newer
- npm
- Git

Cloud providers require an API key. Ollama requires a running local instance and
a pulled model.

### Global installation

```sh
npm install -g gritch
gritch --version
```

### Local development installation

```sh
git clone https://github.com/dave-8bit/Gritch.git
cd Gritch
npm install
npm run build
npm test
node dist/index.js --version
```

---

## Getting started

1. Install Gritch (global or local).
2. Configure a provider and API key (or Ollama).
3. Navigate to a Git repository.
4. Inspect the repository:

   ```sh
   gritch inspect
   ```

5. Stage changes and review:

   ```sh
   git add <your-changed-files>
   gritch review
   ```

6. Generate a commit message:

   ```sh
   gritch commit
   ```

7. Explain a commit or generate a changelog:

   ```sh
   gritch explain HEAD
   gritch changelog v1.0.0 v1.1.0
   ```

Output is deterministic for repository inspection commands; AI commands depend on
the configured provider and model.

---

## AI provider configuration

Supported providers (registered in `src/core/ai/provider.registry.ts`):

- **Groq** (`groq`) — cloud, OpenAI-compatible chat API.
- **Google Gemini** (`gemini`) — Google AI Studio REST API.
- **OpenRouter** (`openrouter`) — OpenAI-compatible chat API.
- **Ollama** (`ollama`) — local OpenAI-compatible API at
  `http://localhost:11434`.

### Provider selection

1. `GRITCH_PROVIDER` environment variable (if valid).
2. `provider` field in `gritch.config.json`.
3. Default: `groq`.

Unsupported env values fall back to `groq` with a warning.

### Configuration file

`gritch.config.json` (legacy `gitwise.config.json` supported with deprecation
warning):

```json
{
  "provider": "groq",
  "model": "llama-3.3-70b-versatile",
  "maxTokens": 1024,
  "reviewThreshold": 7,
  "conventionalCommits": true
}
```

Precedence: environment variables > config file > defaults. `GRITCH_MODEL`
overrides the configured model.

### Environment variables

| Variable | Purpose |
|---|---|
| `GRITCH_PROVIDER` | Preferred AI provider |
| `GRITCH_MODEL` | Model override |
| `GROQ_API_KEY` | Groq authentication |
| `GEMINI_API_KEY` | Gemini authentication |
| `OPENROUTER_API_KEY` | OpenRouter authentication |

Ollama requires no API key.

### Examples

Groq (PowerShell):

```powershell
$env:GRITCH_PROVIDER="groq"
$env:GROQ_API_KEY="YOUR_API_KEY"
```

Groq (bash):

```sh
export GRITCH_PROVIDER=groq
export GROQ_API_KEY=YOUR_API_KEY
```

Ollama:

```sh
ollama pull qwen2.5-coder:1.5b
export GRITCH_PROVIDER=ollama
export GRITCH_MODEL="qwen2.5-coder:1.5b"
gritch inspect
```

### Fallback behavior

`chatWithFallback` tries the preferred provider first, retries transient errors
with bounded exponential backoff (default 3 attempts), then falls back to other
registered providers. Non-retryable failures (missing API key, auth, HTTP
400/401/403) fail immediately without fallback. All providers exhausted yields
an aggregated error.

### Common configuration errors

- Unsupported `GRITCH_PROVIDER` value → falls back to `groq` with warning.
- Missing API key → non-retryable error, no fallback.
- Invalid config JSON → falls back to defaults with warning.
- Legacy `gitwise.config.json` → deprecation warning.

---

## Complete CLI reference

All commands registered in `src/index.ts`.

| Command | Syntax | Purpose | Example |
|---|---|---|---|
| commit | `gritch commit` | Generate Conventional Commit from staged changes | `gritch commit` |
| review | `gritch review [--language <lang>]` | Evidence-driven review of staged changes | `gritch review --language typescript` |
| changelog | `gritch changelog <from> <to>` | Generate changelog between refs; writes `CHANGELOG.md` | `gritch changelog v1.0.0 v1.1.0` |
| explain | `gritch explain <hash>` | Plain-English commit explanation | `gritch explain HEAD` |
| inspect | `gritch inspect [rootPath]` | Repository technologies and health | `gritch inspect` |
| context | `gritch context [rootPath]` | Deterministic engineering context | `gritch context` |
| architecture | `gritch architecture [rootPath]` | Detected architecture | `gritch architecture` |
| dependencies | `gritch dependencies [rootPath]` | Dependencies and package manager | `gritch dependencies` |
| stats | `gritch stats [rootPath]` | Repository statistics | `gritch stats` |
| doctor | `gritch doctor [rootPath]` | Health and tooling diagnostics | `gritch doctor` |
| tree | `gritch tree [rootPath]` | File tree (depth 3) | `gritch tree` |
| history | `gritch history [rootPath]` | Recent commits | `gritch history` |

Notes:

- `review --language` is accepted but not used in current logic.
- `review` covers staged changes only.
- `changelog` overwrites `CHANGELOG.md` in the current working directory.

---

## Architecture overview

```mermaid
flowchart TD
  A[Developer CLI] --> B[Commands]
  B --> C[AIService]
  C --> D[Provider Orchestrator]
  D --> E[Provider Registry]
  E --> F[Groq / Gemini / OpenRouter / Ollama]
  B --> G[Repository Inspection]
  G --> H[Repository Profile]
  H --> I[Repository Memory SQLite]
  B --> J[Evidence-Driven Review]
  J --> K[Change Evidence]
  K --> L[Change Context Composer]
  L --> M[AI Review + Validation]
```

### Layers

- **CLI layer:** `src/index.ts` registers commands via Commander and dispatches.
- **Commands:** `src/commands/*` implement user-facing workflows.
- **AI layer:** `AIService`, provider registry, orchestrator, helpers (timeout,
  retry, errors, response parsing).
- **Providers:** `src/providers/*` (Groq, Gemini, OpenRouter, Ollama), thin
  HTTP/SDK adapters.
- **Config:** `src/core/config/*` loads and merges configuration.
- **Repository intelligence:** `src/inspect/*` detectors over a shared file
  inventory.
- **Repository memory:** `src/core/repository/*` + `src/core/storage/*` (SQLite
  snapshots and file metadata).
- **Evidence review:** `change-evidence.ts`, `change-context.ts`,
  `change-diff.ts`, `repository-content.ts`, rendering and validation.

### Deterministic vs AI

- Deterministic: inspection, change evidence, budgets, truncation reporting,
  validation shape, pass/fail calculation.
- AI: interpretation of supplied evidence into score/summary/issues.

---

## Repository memory

### Implemented

- Repository identity (`resolveRepositoryIdentity`) using canonical root + key.
- Repository state observation (HEAD revision, worktree state, status
  fingerprint, inspection version).
- SQLite snapshot persistence (`repository_snapshots` table) with validation
  against identity/revision/worktree/state/serialization version.
- File metadata index table (`repository_files`: path, size, mtime, extension,
  metadata version) with SQLite persistence.
- `RepositoryMemoryCoordinator` provides `getSnapshot` (cache hit or rebuild)
  and `refresh` (always rebuild).
- Commands `inspect`, `context`, `architecture`, `dependencies`, `stats`,
  `doctor` use the shared `repositoryMemory` instance.

### Not yet connected

- No CLI command populates or refreshes the file-metadata index in production.
  `RepositoryIndexer.refresh()` exists but has no production caller.
- Review only reads an existing index via `createExistingIndexRetriever()`; if
  absent, related-file lookup is reported as not performed.
- Repository memory snapshots are not used by the review pipeline (review
  recomputes a fresh profile).

### Cache validation

Snapshot validity requires matching root/key, source revision, serialization
version, worktree state, head revision, status fingerprint, and inspection
version. Stale/invalid caches are rebuilt and saved (save failures are
non-fatal).

---

## Code review architecture

`gritch review` runs a staged-change pipeline:

1. Validate Git repository (`validateRepo`).
2. Build change evidence (`ChangeEvidenceBuilder`):
   - Staged `git diff --cached --name-status -M -C -z` for identity.
   - Staged `git diff --cached --numstat -M -C -z` for line stats.
   - Fallback to repository status entries with degradation reporting if
     name-status fails.
   - Per-file metadata: status, path, previous path, similarity, line counts,
     binary, extension, category, subsystem, conflict.
   - Signals: dependency/package/schema/persistence/cli/api/test/config/docs/
     generated/security-sensitive/source changes, test-only, unstaged presence.
   - Risk tier and reasons.
3. Read staged diff (`change-diff.ts`, rename/copy aware, quotePath disabled).
4. Optionally discover related files from existing index (read-only; no
   population).
5. Read repository profile facts filtered by change signals.
6. Read changed/related file contents within budgets.
7. Compose `ChangeContext` with mandatory metadata preserved and explicit
   truncation notes.
8. Render evidence (`review-context-render.ts`).
9. Call AI via `AIService.chatWithFallback`.
10. Reject incomplete provider responses (finish reason length/token limits).
11. Validate JSON contract (`review-result.ts`): score 0–10, non-empty summary,
    issues array (max 50), per-issue severity/category/confidence enums,
    concrete relative path, non-empty description/evidence/suggestion, optional
    positive line/endLine with ordering.
12. Derive `passed = score >= reviewThreshold` deterministically.

### Context budgets (configured in `change-context.ts`)

| Budget | Value |
|---|---:|
| Diff | 12,000 chars |
| File content total | 16,000 chars |
| Per file content | 4,000 chars |
| Repository facts | 800 chars |
| Total context | 32,000 chars |
| Related files total | 24 |
| Related content files | 4 |

### What Gritch does not guarantee

- Review covers staged changes only (index vs HEAD); unstaged/untracked are not
  analyzed.
- No AST/symbol analysis or consumer tracing; relationships are path/heuristic.
- Issue paths/lines are validated for shape, not verified against supplied
  evidence or source ranges.
- AI may still misinterpret evidence; validation cannot guarantee semantic
  correctness.
- Truncation can hide important code; limitations are reported but model
  compliance is not guaranteed.

---

## Advantages and design principles

- **Provider agnostic:** commands use `AIService`, not individual providers.
- **Thin providers:** providers build requests, call APIs, parse responses,
  normalize errors.
- **Deterministic inspection:** repository facts come from detectors not AI.
- **Evidence grounding:** review prompt and context emphasize supplied evidence
  and explicit limits.
- **Explicit limitations:** truncation/unavailable evidence is reported.
- **Repository isolation:** SQLite keyed by repository identity.
- **Safe execution:** `execFileSync` for Git commits (no shell interpolation).
- **Read-only content access:** path safe, fail closed file reader.
- **Bounded reliability:** retries and fallback are capped; terminal errors fail
  fast.
- **Backward compatibility:** legacy config filename supported.

---

## Limitations

- Staged-only review scope.
- File-metadata retrieval depends on a pre-existing SQLite index; no CLI
  population/refresh path.
- Repository facts budget is small (800 chars) and signal-filtered.
- Content/diff budgets can truncate large changes.
- No consumer/impact tracing; relationship discovery is heuristic.
- Issue paths/lines not verified against supplied evidence or source ranges.
- Provider health checks, response timing metadata, and capability negotiation
  are not implemented (per `IMPLEMENTATION.md`).
- No five-agent architecture exists in the codebase; provider orchestration is
  not a multi-agent system.
- No LangChain integration, VS Code extension, or GitHub Actions integration
  exists; these are future plans only.

---

## Roadmap

Planned (not implemented):

- Strengthen repository index lifecycle (population/refresh).
- Improve related-file and impact retrieval.
- Better context selection and budgets.
- Stronger evidence validation (grounding checks).
- Improved review quality and presentation.
- GitHub Actions integration.
- VS Code extension.
- Complete remaining Milestone 4 reliability work (health checks, retry policy
  refinements, response timing, capability groundwork) per `IMPLEMENTATION.md`.

---

## Contributing

No formal contribution guide (e.g., `CONTRIBUTING.md`) is present in the
repository. Contributions are welcome; please keep changes scoped, include tests
where appropriate, preserve backward compatibility, and ensure `npm test` and
`npm run build` pass. Open an issue or discussion before significant
architectural changes.

## License and links

- License: MIT (`LICENSE`).
- Repository: https://github.com/dave-8bit/Gritch
- npm: https://www.npmjs.com/package/gritch
- Issues: https://github.com/dave-8bit/Gritch/issues

---

<div align="center">
Gritch — Understand the repository. Then let AI help you build it.
</div>
EOF
echo done