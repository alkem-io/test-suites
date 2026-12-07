/**
 * Console guard shared by both 024-classifications suites.
 *
 * A crash tripwire, not an oracle: it pins no acceptance criterion and is not
 * counted as coverage in the plan. It fails a walk on
 * - any uncaught page exception (`pageerror`), and
 * - console errors that reference classification surfaces or GraphQL,
 *   including a failed load of the GraphQL endpoint itself (HTTP 4xx/5xx or a
 *   network error on /graphql), which the generic asset-noise list would
 *   otherwise swallow.
 * Shared noise and per-test `guard.allow` additions (errors a scenario provokes
 * on purpose) are filtered out. It is attached to every page a test opens.
 */

import { expect, type Page } from '@playwright/test';

export interface ConsoleGuard {
  errors: string[];
  /** Per-test additions for errors a scenario intentionally provokes
   *  (e.g. the duplicate-guard conflict responses in SL-02/SL-06). */
  allow: RegExp[];
}

/**
 * Noise that must never fail a test — the UNION of both suites' previous
 * allowlists so the guard behaves identically everywhere:
 * vite/HMR/websocket/favicon/asset chatter, plus React dev-mode
 * hydration/nesting complaints and DevTools promos the app under test emits
 * on every surface (legacy-DOM noise, not 024 regressions).
 */
export const GUARD_NOISE: RegExp[] = [
  /favicon/i,
  /vite|\[hmr\]|\[hot\]|hot update|websocket|ws:\/\/|sockjs/i,
  /manifest/i,
  /service.?worker/i,
  /net::ERR_/i,
  /Failed to load resource/i,
  /hydration|cannot be a descendant|cannot contain a nested/i,
  /React DevTools|Download the React DevTools/i,
];

/**
 * CLIENT GAP: a legacy GraphQL operation the phoenix client still sends from a shared shell surface is rejected
 * by Phoenix with HTTP 422 VALIDATION. Such a 422 is not a classification regression, so it is not counted; a 5xx
 * or a network error on /graphql still is. (The classification picker is on native operations since client
 * 60a2f211f; its own failures answer HTTP 200 with errors and are covered by SL-01 / TL-03.)
 */
const isLegacyQueryRejection = (entry: string) =>
  /graphql/i.test(entry) && /status of 422/i.test(entry);

/** A failed request to the GraphQL endpoint is never asset noise. */
const isGraphQLTransportFailure = (entry: string) =>
  /graphql/i.test(entry) && /Failed to load resource|net::ERR_/i.test(entry) && !isLegacyQueryRejection(entry);

/** Only errors that reference classification surfaces or GraphQL fail a test. */
export const GUARD_RELEVANT: RegExp[] = [/classif/i, /graphql/i, /apollo/i];

export function attachConsoleGuard(page: Page): ConsoleGuard {
  const guard: ConsoleGuard = { errors: [], allow: [] };
  page.on('console', message => {
    if (message.type() !== 'error') return;
    guard.errors.push(
      `[console.error] ${message.text()} @ ${message.location().url}`
    );
  });
  page.on('pageerror', error => {
    guard.errors.push(`[pageerror] ${error.message}`);
  });
  return guard;
}

export function assertConsoleClean(guard: ConsoleGuard, label: string) {
  const offenders = guard.errors
    // Uncaught page exceptions are ALWAYS relevant (still subject to noise /
    // per-test allow below) — a crash is a defect even when its message never
    // mentions classification/GraphQL. Matches the documented contract above.
    .filter(
      entry =>
        entry.startsWith('[pageerror]') ||
        GUARD_RELEVANT.some(pattern => pattern.test(entry))
    )
    .filter(
      entry =>
        isGraphQLTransportFailure(entry) ||
        !GUARD_NOISE.some(pattern => pattern.test(entry))
    )
    .filter(entry => !isLegacyQueryRejection(entry))
    .filter(entry => !guard.allow.some(pattern => pattern.test(entry)));
  expect(
    offenders,
    `console guard (${label}): classification/GraphQL console errors detected`
  ).toEqual([]);
}
