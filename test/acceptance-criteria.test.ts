import { describe, it, expect } from 'vitest';
import { extractAcceptanceCriteria } from '../src/shared/acceptance-criteria';

describe('extractAcceptanceCriteria', () => {
  describe('explicit heading', () => {
    it('matches a plain heading', () => {
      const out = extractAcceptanceCriteria(
        'Intro text.\n\nAcceptance Criteria\n* One must work\n* Two must work\n\n## Notes\nblah'
      );
      expect(out).toContain('One must work');
      expect(out).toContain('Two must work');
      expect(out).not.toContain('blah');
    });

    it('matches a bold heading — the Jira rich-text editor shape', () => {
      const out = extractAcceptanceCriteria(
        'Intro.\n\n**Acceptance Criteria**\n* Flag is site-level\n* Event fires on transcript\n\n**Next section**\nother'
      );
      expect(out).toContain('Flag is site-level');
      expect(out).toContain('Event fires on transcript');
      expect(out).not.toContain('other');
    });

    it('matches a markdown-heading + bold combination', () => {
      const out = extractAcceptanceCriteria(
        '### **Acceptance Criteria**\n\n* Alpha\n* Beta\n\n---\n\n**Other**\nnope'
      );
      expect(out).toContain('Alpha');
      expect(out).toContain('Beta');
      expect(out).not.toContain('nope');
    });

    it('matches the GitHub "## Requirements" shape', () => {
      const out = extractAcceptanceCriteria('## Requirements\n- Must return 200\n- Must log\n\n## Testing\nx');
      expect(out).toContain('Must return 200');
      expect(out).not.toContain('x');
    });

    it('matches "Definition of Done" with a colon', () => {
      const out = extractAcceptanceCriteria('Definition of Done:\n- Deployed\n- Monitored');
      expect(out).toContain('Deployed');
    });

    it('stops at a horizontal rule', () => {
      const out = extractAcceptanceCriteria('**Acceptance Criteria**\n* Keep me\n\n---\n\nDropped content here');
      expect(out).toContain('Keep me');
      expect(out).not.toContain('Dropped content');
    });
  });

  describe('fallbacks', () => {
    it('falls back to BDD blocks', () => {
      const out = extractAcceptanceCriteria('Given a user\nWhen they save\nThen it persists');
      expect(out).toContain('Given a user');
    });

    it('falls back to checkbox lists', () => {
      const out = extractAcceptanceCriteria('Tasks\n- [ ] first\n- [x] second');
      expect(out).toContain('first');
      expect(out).toContain('second');
    });

    it('requires two checkboxes before trusting them', () => {
      expect(extractAcceptanceCriteria('- [ ] lonely')).toBe('');
    });

    it('honours "AC:" shorthand before a numbered list', () => {
      const out = extractAcceptanceCriteria('AC:\n1. does a thing\n2. does another');
      expect(out).toContain('does a thing');
    });

    it('falls back to a table block', () => {
      const out = extractAcceptanceCriteria('Spec\n\n| in | out |\n| 1 | 2 |');
      expect(out).toContain('| in | out |');
    });

    it('returns empty for text with no criteria', () => {
      expect(extractAcceptanceCriteria('Just a sentence about nothing in particular.')).toBe('');
    });
  });

  describe('guards', () => {
    it('handles null/undefined/non-string', () => {
      expect(extractAcceptanceCriteria(undefined)).toBe('');
      expect(extractAcceptanceCriteria(null)).toBe('');
      expect(extractAcceptanceCriteria(42 as unknown as string)).toBe('');
    });

    it('does not treat a sentence ending in "requirements" as a heading', () => {
      // Regression: the old shorthand pattern was unanchored and colon-less,
      // so this captured "4. Competitive Landscape -" as the AC.
      const text = [
        '3. Technical Fit -',
        '',
        '* Technical specifications and requirements',
        '* Infrastructure requirements',
        '',
        '',
        '4. Competitive Landscape -',
        '',
        '* Mentions of other vendors',
      ].join('\n');
      expect(extractAcceptanceCriteria(text)).not.toBe('4. Competitive Landscape -');
    });
  });

  describe('CTT-22155 regression — real ticket description', () => {
    // Trimmed to the structurally relevant parts of the real description:
    // a bold h3 AC heading, then an example prompt containing numbered
    // sections and sentences ending in "requirements".
    const CTT_22155 = [
      '### **Acceptance Criteria**',
      '',
      '* Create a feature flag for this change; we should have the ability to assign the feature flag at the site level',
      '* When a call transcript is processed, an event is triggered to send it to the LLM with a JSON payload',
      '* The request must include the transcript text and the LLM prompt',
      '* The system logs successful API calls for tracking and debugging purposes.',
      '* In case of failure, implement a retry logic and log a failure response',
      '',
      '---',
      '',
      '**Insights structure** ',
      '',
      '* Each insight can have one or more prompts',
      '',
      '**Example Prompt**',
      '',
      'You are a sales conversation analyst examining a call transcript.',
      '',
      '3. Technical Fit -',
      '',
      '* Technical specifications and requirements -',
      '* Infrastructure requirements',
      '',
      '',
      '4. Competitive Landscape -',
      '',
      '* Mentions of other vendors or solutions -',
    ].join('\n');

    it('extracts all five acceptance criteria bullets', () => {
      const out = extractAcceptanceCriteria(CTT_22155);
      expect(out).toContain('Create a feature flag');
      expect(out).toContain('an event is triggered to send it to the LLM');
      expect(out).toContain('must include the transcript text');
      expect(out).toContain('logs successful API calls');
      expect(out).toContain('implement a retry logic');
    });

    it('does not leak the example prompt into the criteria', () => {
      const out = extractAcceptanceCriteria(CTT_22155);
      expect(out).not.toContain('Competitive Landscape');
      expect(out).not.toContain('sales conversation analyst');
      expect(out).not.toContain('Insights structure');
    });
  });
});
