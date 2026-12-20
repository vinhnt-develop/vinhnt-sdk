import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      // Count untouched source files too: with `all: false` an untested file
      // simply disappears from the denominator and coverage looks better than
      // it is. Floors are enforced by scripts/run-coverage.mjs (single source).
      all: true,
      include: ['packages/*/src/**/*.ts'],
      exclude: ['**/*.d.ts', 'packages/*/test/**', 'packages/*/src/**/fixtures/**'],
      reporter: ['text', 'json', 'json-summary'],
      reportsDirectory: './coverage',
      // P1-10: always emit coverage even when pre-existing unit tests fail.
      reportOnFailure: true,
      // Thresholds live in scripts/run-coverage.mjs only (they used to be
      // duplicated here with different values: 60/60/65/25 vs 72/72/78/62).
    },
    projects: [
      'packages/core',
      'packages/config',
      'packages/llm',
      'packages/guard',
      'packages/guardrails',
      'packages/workflow',
      'packages/mcp',
      'packages/trace',
      'packages/event',
      'packages/permission',
      'packages/schema',
      'packages/tools',
      'packages/step-executor',
      'packages/session',
      'packages/sandbox',
      'packages/knowledge',
      'packages/security',
      'packages/plugin',
      'packages/lsp',
      'packages/provider-openai-compatible',
      'packages/tools-browser',
      'evals',
    ],
  },
});
