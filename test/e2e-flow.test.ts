/**
 * E2E happy-path: detect → plan → generate → results.
 *
 * Mocks `fetch` and the `chrome` global, exercises the real planner prompt
 * builder, the real Anthropic client (with streaming), and the real reducer.
 * This catches integration regressions across the prompt/API/state-machine
 * seams without needing a browser.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { reducer, initialState, type Action } from '../src/sidepanel/reducer';
import {
  buildPlannerPrompt,
  parsePlannerResponse,
} from '../src/background/prompts/planner';
import { buildSkillPrompt } from '../src/background/prompts/skill-generator';
import { callAnthropic, streamAnthropic } from '../src/background/api/anthropic';
import { _resetBreakerForTests } from '../src/background/api/retry';
import { validateSkillFile } from '../src/background/validation';
import { makeStory } from './fixtures';
import type { AppState, AppSettings } from '../src/shared/types';

// ─── Test scaffolding ───────────────────────────────────────────────────────

interface SentMessage { type: string; payload?: unknown }

function installChromeStub(): SentMessage[] {
  const sent: SentMessage[] = [];
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      sendMessage: (msg: SentMessage) => { sent.push(msg); return Promise.resolve(); },
      onMessage: { addListener: () => {}, removeListener: () => {} },
      id: 'test-extension-id',
    },
    storage: {
      local: {
        get: () => Promise.resolve({}),
        set: () => Promise.resolve(),
        remove: () => Promise.resolve(),
      },
    },
  };
  return sent;
}

function makeSseStream(events: object[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const e of events) {
        controller.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
      }
      controller.enqueue(enc.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
}

const PERFECT_SKILL_FILE = `---
name: test-case-generation
description: Test cases for TEST-1
argument-hint: "[env-url]"
allowed-tools: Bash, Read, Grep
generated: 2026-04-28
category: testing
depth: Standard
---

## Purpose
Verify acceptance criteria for the user profile flow.

## Context
This story covers the user profile update flow. The authenticated user navigates to
their settings page, edits their display name, and saves. The system validates the
input length, persists to the database, and reflects the change across the UI.
Components include the profile form (React), the user-service REST endpoint
(POST /api/v1/users/:id), and the underlying users table. Background invariants:
the user must be logged in, the new name must be 1-80 chars, and concurrent edits
should resolve last-write-wins.

## Your Task
Run every test case and report PASS/FAIL.

## Steps

### 1. Setup
Verify the env URL is reachable. Confirm a seeded user exists.

### 2. Positive
Submit a valid name. Expect 200 and the new name to appear.

### 3. Negative
Submit empty and 200-char names. Expect 400 each.

### 4. Edge cases
Try unicode and concurrent saves from two tabs.

## Input Format
Provide the env URL.

## Output Format

\`\`\`
TC-001: positive name update
Status: PASS
\`\`\`

## Quality Criteria
- Each test case is independently executable.
- Assertions are deterministic.
- HTTP statuses are explicit.
- Negative cases assert specific codes.
- Edge cases include unicode and concurrency.

## Edge Cases
- Empty username: 400 with field-level error.
- 81-character name: 400 boundary.
- Unicode: stored as-is.
- Concurrent edits: last write wins.

## Exit Behaviour
- All PASS: state "All cases passed."
- Any FAIL: list each with expected vs actual and stop.
- Env unreachable: state "Environment unreachable, abort."`;

const FAKE_SETTINGS: AppSettings = {
  provider: 'anthropic',
  anthropicApiKey: 'sk-ant-test',
  openaiApiKey: '',
  geminiApiKey: '',
  githubPat: '',
  gitlabPat: '',
  model: 'claude-sonnet-4-6',
  defaultDepth: 'Standard',
  jiraUrlPattern: 'atlassian.net',
  targetAgents: ['claude-code'],
  theme: 'dark',
  customSkills: [],
  templates: [],
};

function dispatch(state: AppState, action: Action): AppState {
  return reducer(state, action);
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('e2e — happy path', () => {
  beforeEach(() => {
    _resetBreakerForTests();
    installChromeStub();
  });

  it('runs detect → plan → generate → results end-to-end', async () => {
    const story = makeStory({
      key: 'TEST-1',
      title: 'Update display name',
      description: 'As a user I want to update my display name in profile settings.',
      acceptanceCriteria: 'Given I am logged in, When I save a new name, Then it persists.',
    });

    // ── 1. Detect: dispatch SET_STORY ──────────────────────────────────────
    let state = dispatch(initialState, { type: 'SET_STORY', story });
    expect(state.storyContext?.key).toBe('TEST-1');

    // ── 2. Planner: stub fetch to return a planner JSON, run real client ──
    const plannerJson = {
      classification: ['UI'],
      complexity: 'Low',
      domains: ['UserManagement'],
      recommendedSkills: [
        { skill: 'test-case-generation', depth: 'Standard', reason: 'Core AC coverage', enabled: true },
      ],
      reasoning: 'Simple profile update.',
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(plannerJson) }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const plannerPrompt = buildPlannerPrompt(story);
    // Verify safety preface lands in the prompt
    expect(plannerPrompt).toContain('SAFETY RULES');
    expect(plannerPrompt).toContain('<UNTRUSTED_DESCRIPTION>');

    const plannerRaw = await callAnthropic(FAKE_SETTINGS, plannerPrompt);
    const plannerResult = parsePlannerResponse(plannerRaw, story.key);

    expect(plannerResult.recommendedSkills).toHaveLength(1);
    expect(plannerResult.recommendedSkills[0].skill).toBe('test-case-generation');

    state = dispatch(state, { type: 'SET_PLANNER_RESULT', result: plannerResult });
    expect(state.plannerResult?.complexity).toBe('Low');

    // ── 3. Generation: stub streaming response with the perfect file ─────
    const text = PERFECT_SKILL_FILE;
    // Split into a few chunks to mimic streaming.
    const sliceAt = Math.floor(text.length / 2);
    const events = [
      { type: 'message_start', message: { usage: { input_tokens: 1200, output_tokens: 0 } } },
      { type: 'content_block_delta', delta: { type: 'text_delta', text: text.slice(0, sliceAt) } },
      { type: 'content_block_delta', delta: { type: 'text_delta', text: text.slice(sliceAt) } },
      { type: 'message_delta', usage: { output_tokens: 800 } },
    ];

    fetchSpy.mockResolvedValueOnce(
      new Response(makeSseStream(events), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    );

    state = dispatch(state, { type: 'START_GENERATING' });

    // The real streamAnthropic posts SKILL_STREAM_CHUNK messages via chrome.runtime.sendMessage.
    // We installed a stub that records them — read them back and feed through the reducer.
    const sentBefore = (globalThis as unknown as { chrome: { runtime: { sendMessage: (m: SentMessage) => Promise<void> } } }).chrome.runtime.sendMessage;
    const captured: SentMessage[] = [];
    const stub = (msg: SentMessage) => { captured.push(msg); return Promise.resolve(); };
    (globalThis as unknown as { chrome: { runtime: { sendMessage: typeof stub } } }).chrome.runtime.sendMessage = stub;

    const skillRec = plannerResult.recommendedSkills[0];
    const skillPrompt = buildSkillPrompt(story, skillRec, '', true, true, plannerResult.classification);
    expect(skillPrompt).toContain('SAFETY RULES');

    const usage = await streamAnthropic(
      FAKE_SETTINGS,
      skillPrompt,
      skillRec.skill,
      `${story.key.toLowerCase()}-${skillRec.skill}.skill.md`,
      undefined,
      skillRec.depth
    );

    // Token usage propagated
    expect(usage.inputTokens).toBe(1200);
    expect(usage.outputTokens).toBe(800);

    // Replay captured chunks into the reducer
    for (const m of captured) {
      if (m.type === 'SKILL_STREAM_CHUNK' && m.payload) {
        const p = m.payload as { skill: 'test-case-generation'; filename: string; chunk: string; reset: boolean };
        state = dispatch(state, { type: 'SKILL_STREAM_CHUNK', ...p });
      }
    }

    // Reassemble streamed content and validate it the way the background does
    const reassembled = captured
      .filter((m) => m.type === 'SKILL_STREAM_CHUNK')
      .map((m) => (m.payload as { chunk: string }).chunk)
      .join('');
    expect(reassembled).toBe(text);

    const validation = validateSkillFile(reassembled, 'test-case-generation');
    expect(validation.score).toBeGreaterThanOrEqual(7);

    // ── 4. Completion ────────────────────────────────────────────────────
    state = dispatch(state, {
      type: 'SKILL_COMPLETE',
      skill: 'test-case-generation',
      filename: 'test-1-test-case-generation.skill.md',
      tokenUsage: usage,
      qualityScore: validation.score,
      repaired: false,
    });
    state = dispatch(state, { type: 'ALL_SKILLS_COMPLETE' });

    expect(state.screen).toBe('results');
    expect(state.skillFiles).toHaveLength(1);
    const file = state.skillFiles[0];
    expect(file.status).toBe('done');
    expect(file.qualityScore).toBeGreaterThanOrEqual(7);

    // Restore original sendMessage
    (globalThis as unknown as { chrome: { runtime: { sendMessage: typeof sentBefore } } }).chrome.runtime.sendMessage = sentBefore;
  });
});
