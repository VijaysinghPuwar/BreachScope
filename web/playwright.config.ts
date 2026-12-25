import { defineConfig } from '@playwright/test';

// GitHub's runners draw WebGL in software on two cores, several times slower
// than a laptop, so CI gets longer limits and one retry. Locally the limits
// stay tight so slow regressions show up.
const ci = !!process.env.CI;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: ci ? 180_000 : 60_000,
  expect: { timeout: ci ? 20_000 : 5_000 },
  retries: ci ? 1 : 0,
  reporter: ci ? [['list'], ['github']] : [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true,
    trace: 'retain-on-failure',
    // Most specs test the console itself, so the first-visit guide starts
    // dismissed. onboarding.spec.ts clears this to test the guide.
    storageState: {
      cookies: [],
      origins: [
        {
          origin: 'http://127.0.0.1:4173',
          localStorage: [{ name: 'breachscope.guide.v1', value: 'done' }],
        },
      ],
    },
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
      },
    },
    // The other engines run the core journeys; the full matrix would only
    // repeat the same React code.
    { name: 'firefox', testMatch: 'core.spec.ts', use: { browserName: 'firefox' } },
    { name: 'webkit', testMatch: 'core.spec.ts', use: { browserName: 'webkit' } },
  ],
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
  },
});
