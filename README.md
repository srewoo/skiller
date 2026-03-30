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
3. Enter your **Anthropic** or **OpenAI** API key
4. Select a model and default depth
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

106 unit tests across 4 test files:

| File | Coverage |
|---|---|
| `test/utils.test.ts` | All utility functions |
| `test/reducer.test.ts` | Full reducer (all 16 action types) |
| `test/planner.test.ts` | `buildPlannerPrompt`, `parsePlannerResponse` |
| `test/skill-generator.test.ts` | `buildSkillPrompt` for all 7 skill types |

```bash
npm test
# Test Files  4 passed (4)
#       Tests  106 passed (106)
```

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

- API keys are stored in `chrome.storage.local` — scoped to the extension, never sent to third parties
- All LLM calls go directly from the background service worker to Anthropic/OpenAI — no proxy
- Content script only runs on pages matching your configured `jiraUrlPattern`
- No telemetry, no analytics, no external tracking

---

## Roadmap

- [ ] Generation history (re-download without re-generating)
- [ ] Manual story input (paste URL or enter details when auto-detect fails)
- [ ] Jira REST API integration (replace DOM scraping)
- [ ] Keyboard navigation and screen reader support
- [ ] Export directly to GitHub/GitLab
- [ ] Bulk processing across a sprint or epic
