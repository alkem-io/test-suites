import { defineConfig } from '@playwright/test';
import { baseConfig, suite } from './playwright.shared';

// Runner config for the second-factor (Kratos MFA) walks.
//
//   pnpm exec playwright test -c config/playwright.config.second-factor.ts   (from client-web/)
//
// Runs against a server-go stack whose Kratos serves the authenticator app,
// recovery codes and security keys, and needs the Kratos admin API
// (`KRATOS_ADMIN_URL`, loopback). No store is read or written: every walk
// registers and removes its own users through the platform, and the walks
// that need a rule past its deadline are skipped (only SQL can age a rule).
// The folder is kept out of the default suite (`playwright.config.ts` ignores
// it) and out of the nightly. Never run it while the API track's
// `second-factor` project runs: both sign in from the runner's one address.
//
// One worker, files in sequence: every walk signs in from the runner's one
// address (one counter at the login proxy) and the rule state is shared.
// No screenshot, trace or video: the authenticator secret, its QR code and the
// recovery codes are on screen in these walks, and reports get published.
// For the same reason no page snapshot either: Playwright writes one into the
// report (error-context) for every failing test that still has a page open.
// That switch is internal to Playwright, read as of @playwright/test 1.58.2:
// after an upgrade, check that a failing walk's report holds no error-context
// attachment before trusting it.
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';

export default defineConfig({
  ...baseConfig({
    globalSetup: './global-setup.second-factor.ts',
    reportFolder: 'playwright-report-second-factor',
    projects: [
      suite({
        name: 'Second factor',
        testMatch: ['**/second-factor/**/*.spec.ts'],
        tier: 'long',
        capture: 'off',
        use: { screenshot: 'off', trace: 'off', video: 'off' },
      }),
    ],
  }),
  workers: 1,
});
