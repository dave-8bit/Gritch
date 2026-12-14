import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 15_000,
    hookTimeout: 15_000,
    projects: [
      {
        test: {
          name: 'parallel',
          environment: 'node',
          testTimeout: 15_000,
          hookTimeout: 15_000,
          include: ['test/**/*.test.ts'],
          exclude: [
            'test/core/repository/repository.identity.test.ts',
            'test/core/repository/change-evidence.test.ts',
          ],
          sequence: { groupOrder: 0 },
        },
      },
      {
        test: {
          name: 'repository identity',
          environment: 'node',
          testTimeout: 15_000,
          hookTimeout: 15_000,
          include: ['test/core/repository/repository.identity.test.ts'],
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
      {
        test: {
          name: 'repository intelligence',
          environment: 'node',
          testTimeout: 15_000,
          hookTimeout: 15_000,
          include: ['test/core/repository/change-evidence.test.ts'],
          fileParallelism: false,
          sequence: { groupOrder: 2 },
        },
      },
    ],
  },
});

