# skiller AI

**Agent-ready QA skill files from Jira stories — in seconds.**

skiller AI is a Chrome extension that reads a Jira story and uses an LLM (Anthropic Claude or OpenAI) to generate structured SKILL.md files that coding agents (Claude Code, Cursor, Copilot, Devin) can execute autonomously to test your software.

---

## What it does

1. Open a Jira story in Chrome
2. skiller AI reads the title, description, and acceptance criteria
3. Click **Analyze & Plan** — the AI selects the right skill types and depth
4. Click **Generate** — streaming skill files are written in real time
5. Download as individual `.skill.md` files or a `.zip`

### Context it reads from a Jira story

Every request rides your existing Atlassian session cookie — no PAT needed, and
Confluence works because it shares the `*.atlassian.net` origin.

| Source | What is read |
|---|---|
| The story itself | Title, description, AC, labels, points, status, components, comments |
| Parent / Epic | Summary + description — the feature intent the story sits under |
| Children & subtasks | Summary + description per child (`parent` OR legacy `Epic Link`, up to 50) |
| Linked issues | Summary + description for the first 5; the rest keep their titles |
| Confluence pages | Body text of up to 3 pages attached as remote links |

Not read: Google Docs/Drive (needs OAuth and a new host permission).
`context-fitter.ts` trims these to fit the model's budget — Confluence first,
the parent/Epic last.

### Generated skill types

| Skill | What the agent does |
|---|---|
| **Test Cases** | Executes acceptance-criteria-based test cases step by step |
| **Negative Testing** | Probes for invalid inputs, injection, auth bypass, boundary violations |
| **Edge Cases** | Tests boundary values, concurrency, unicode, timezone anomalies |
| **LLM Evals** | Scores AI output quality, safety, and accuracy against rubrics |
| **Test Datasets** | Generates valid, invalid, and edge-case data for seeding |
| **Risk Analysis** | STRIDE threat model + FMEA risk register with mitigations |
| **Test Plan** | Scope, strategy, coverage matrix, entry/exit criteria, effort estimate |

---

## Installation

### From source (development)

```bash
git clone <repo>
cd skiller
npm install
npm run build
```

Then in Chrome:
1. Go to `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** → select the `dist/` folder

### Configure

1. Click the skiller AI icon in the Chrome toolbar to open the side panel
2. Click the gear icon → **Settings**
3. Enter your **Anthropic**, **OpenAI**, or **Gemini** API key
4. Pick a model — the list is fetched live from your key (cached 24h, **Refresh**
   to re-query). Without a valid key it falls back to a built-in list
5. Save — you're ready

---

## Usage

1. Navigate to any Jira story (URL must match your `jiraUrlPattern` setting, default: `atlassian.net`)
2. The side panel auto-detects the story and shows **Story Detected**
3. Optionally add extra context in the **Additional context** field (e.g. `"only generate test cases"`, `"focus on mobile"`)
4. Click **Analyze & Plan** — the AI recommends skill files (~5–10s)
5. On the review screen, toggle/adjust skill types and depth
6. Click **Generate** — files stream in real time
7. Download individually or as a `.zip`

### Depth levels

| Depth | Test cases | Best for |
|---|---|---|
| Shallow | 5–10 | Quick sanity check, simple stories |
| Standard | 15–25 | Normal sprint stories |
| Deep | 30+ | High-risk features, complex domains |

---

## Architecture

```
src/
├── background/           # Service worker (Manifest V3)
│   ├── index.ts          # Message router + orchestrator
│   ├── api/
│   │   ├── anthropic.ts  # Streaming + non-streaming Anthropic API
│   │   └── openai.ts     # Streaming + non-streaming OpenAI API
│   ├── prompts/
│   │   ├── planner.ts    # Skill selection prompt + JSON parser
│   │   └── skill-generator.ts  # Per-skill SKILL.md prompt builder
│   └── handlers/
│       └── jira.ts       # Jira context extraction via content script
├── content/
│   └── index.ts          # DOM extraction + REFRESH_CONTEXT listener
├── sidepanel/
│   ├── App.tsx            # Root component, Chrome message wiring
│   ├── reducer.ts         # Pure state machine (useReducer)
│   ├── components/        # One component per screen
│   ├── hooks/             # useMessages, useSettings (chrome.storage)
│   └── lib/utils.ts       # Pure utility functions
└── shared/
    ├── types.ts           # All TypeScript interfaces and types
    └── constants.ts       # Skill labels, model lists, default settings
```

**State machine screens:** `welcome` → `idle` → `story-detected` → `planning` → `skill-plan-review` → `generating` → `results`

**Message flow:** Side panel ↔ Background service worker ↔ Content script (Jira tab)

---

## Development

```bash
npm run dev          # Vite HMR dev build (load dist/ in Chrome)
npm run build        # Production build
npm test             # Run all tests (Vitest)
npm run test:watch   # Watch mode
npm run test:coverage  # Coverage report
npx tsc --noEmit     # Type-check only
```

### Project conventions

- **TypeScript strict mode** — no `any`, no unused variables
- **One export per file** for components and services
- **No file over 300 lines** — split if larger
- **Pure reducer** — `src/sidepanel/reducer.ts` has zero side effects, fully unit-tested
- **Prompts are code** — version-controlled in `src/background/prompts/`, tested in `test/`

---

## Testing

347 unit tests across 15 test files:

| File | Coverage |
|---|---|
| `test/utils.test.ts` | All utility functions |
| `test/reducer.test.ts` | Full reducer (all action types) |
| `test/planner.test.ts` | `buildPlannerPrompt`, `parsePlannerResponse` |
| `test/skill-generator.test.ts` | `buildSkillPrompt` for every skill type |
| `test/validation.test.ts` | `validateSkillFile` scoring and issue detection |
| `test/context-fitter.test.ts` | Token-budget trim order |
| `test/retry.test.ts` | Backoff and the per-provider circuit breaker |
| `test/sanitize.test.ts` | Injection stripping and secret redaction |
| `test/repo-sync.test.ts` | GitHub/GitLab push, error surfacing, create-vs-update |
| `test/crypto.test.ts` | Secret obfuscation round-trip and recovery failures |
| `test/normalize.test.ts` | Boundary coercion of scraped/REST story fields |
| `test/jira-related.test.ts` | Parent, children, linked-issue hydration, Confluence |
| `test/models.test.ts` | Live model discovery per provider, filtering, merge |
| `test/openai-params.test.ts` | Reasoning-model request shape and self-repair |
| `test/e2e-flow.test.ts` | detect → plan → generate → results |

```bash
npm test
# Test Files  15 passed (15)
#       Tests  347 passed (347)
```

`npm run test:coverage` enforces an 80% threshold over a subset of `src/`. That
gate is currently **red** (~73%) because `prompts/repair.ts` and parts of
`reducer.ts` and `planner.ts` are untested. `handlers/github.ts`,
`handlers/gitlab.ts`, the API clients, and the React components have no tests
at all.

---

## CI/CD

GitHub Actions runs on every push to `main`/`develop` and on pull requests:

1. **Type-check** — `tsc --noEmit`
2. **Tests** — `vitest run`
3. **Build** — `vite build`
4. **Artifact upload** — `dist/` uploaded for 14 days

See `.github/workflows/ci.yml`.

---

## Security notes

- API keys and PATs are **obfuscated, not encrypted**, at rest. `src/shared/crypto.ts`
  wraps them in AES-GCM under a key derived from `chrome.runtime.id` — which is
  public. Anyone who can read the Chrome profile off disk can re-derive that key
  and recover the secrets. It defends against casual storage inspection and
  accidental leaks (screenshots, profile dumps), not against local filesystem
  access or malware. **Treat a leaked profile as a leaked key and rotate at the
  provider.** The threat model is documented in full at the top of that file
- Stored secrets carry an `skv1:` marker. An unrecoverable value resolves to
  "not configured" rather than being passed to a provider as a corrupt key
- All LLM calls go directly from the background service worker to Anthropic/OpenAI — no proxy
- Content script only runs on pages matching your configured `jiraUrlPattern`
- No telemetry, no analytics, no external tracking

---

## Roadmap

- [x] Parent/Epic, hydrated linked issues, and Confluence context
- [ ] Passphrase-backed key vault (the only real upgrade over obfuscation — costs an unlock prompt per service-worker restart)
- [ ] Push to a branch + open a PR/MR instead of committing straight to the target branch
- [ ] Jira REST API integration (replace DOM scraping)
- [ ] Keyboard navigation and screen reader support
- [ ] Export directly to GitHub/GitLab
- [ ] Bulk processing across a sprint or epic
