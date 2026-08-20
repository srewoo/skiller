import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: [
        'src/sidepanel/reducer.ts',
        'src/sidepanel/lib/utils.ts',
        'src/background/prompts/**/*.ts',
        'src/background/handlers/repo-sync.ts',
        'src/background/api/models.ts',
        'src/background/api/openai-params.ts',
        'src/shared/crypto.ts',
        'src/shared/normalize.ts',
        'src/background/handlers/jira-related.ts',
        'src/background/handlers/jira-adf.ts',
        'src/shared/sanitize.ts',
      ],
      reporter: ['text', 'lcov'],
      thresholds: {
        statements: 80,
        branches: 75,
        functions: 80,
        lines: 80,
      },
    },
  },
});
