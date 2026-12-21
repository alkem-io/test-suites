import { expect, type Locator, type Page, type Request } from '@playwright/test';
import {
  apply,
  Audience,
  readRequests,
  readSpace,
  RequestDirection,
  RequestState,
  RequestEvent,
  respondToRequest,
  setSpaceAudience,
  TestUser,
  UniqueIDGenerator,
  updateSpace,
  updateSpaceSettings,
} from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import {
  type OrganizationWithSpaceModel,
  type TestScenarioConfig,
  CommunityMembershipPolicy,
  SpacePrivacyMode,
  TestScenarioFactory,
} from '../helpers/scenario.helper';

/**
 * Shared helpers for the Applications area (client-web#10419 invitation-only
 * cases). Not a spec: it needs no nightly registration.
 */

/**
 * Every label `SpaceAboutApplyButton` can render (crd-space `about.*`). "No
 * apply control" means none of these exists as a button in the scope.
 */
export const THE_CONTROL_NAMES = [
  'Apply',
  'Join',
  'Application pending',
  'Parent application pending',
  'Apply not available',
  'Accept invitation',
  'Sign in to apply',
] as const;

/**
 * Area-local replacement for `helpers/notification-settings.helper`
 * `ensureApplicationNotifications`, which still calls the legacy
 * `readUserSettings`/`updateUserSettings` (not in the Phoenix lib). Phoenix
 * keeps notification preferences as `notificationPrefs` JSON (written with
 * `setSettings`), and every channel is on by default; no ported suite turns
 * the application channels off for the personas, so there is nothing to put
 * back. Kept so the walks keep their precondition step; becomes real once the
 * shared helper is ported.
 */
export const ensureApplicationNotifications = async (_personas: TestUser[]): Promise<void> => {
  return;
};

/** The required question the legacy default application form asked on a top-level space. */
export const L0_APPLICATION_QUESTION =
  "If you have a specific idea for how you'd like to contribute, please share it below.";
/** The required question the legacy default application form asked on a subspace. */
export const SUBSPACE_APPLICATION_QUESTION = 'What brings you here?';

/**
 * Gives a space an application form with one required question. Phoenix
 * creates a space with no application form (the Apply dialog then has no
 * question at all), while the legacy server seeded a default form; the walks
 * answer that form, so it is seeded here (`updateSpace(applicationForm)`, the
 * same store the Community settings form editor writes).
 */
export const seedApplicationForm = async (spaceId: string, question: string): Promise<void> => {
  must(
    await updateSpace(
      spaceId,
      { applicationForm: { description: '', questions: [{ question, explanation: '', required: true, max_length: 500, sort_order: 1 }] } },
      TestUser.GLOBAL_ADMIN
    ),
    `seedApplicationForm(${spaceId})`
  );
};

/**
 * `TestScenarioFactory.createBaseScenario` plus the legacy default application
 * form on each PUBLIC level.
 *
 * PHOENIX GAP: a private (RESTRICTED) level gets no form. Phoenix hides a
 * restricted space's `applicationForm` from the applicant (null) yet still
 * enforces its required questions on `apply` ("apply applicationForm.questions[0]:
 * answer is required: invalid", core log 2026-12-03), so a seeded form makes the
 * Apply dialog fail silently with nothing to answer. Without a form the dialog
 * submits with no answers, which is the furthest the walk can go today.
 */
export const createApplicationsScenario = async (config: TestScenarioConfig): Promise<OrganizationWithSpaceModel> => {
  const scenario = await TestScenarioFactory.createBaseScenario(config);
  const isPublic = (mode: unknown) => String(mode ?? '').toUpperCase() === 'PUBLIC';
  if (scenario.space.id && isPublic(config.space?.settings?.privacy?.mode))
    await seedApplicationForm(scenario.space.id, L0_APPLICATION_QUESTION);
  if (scenario.subspace.id && isPublic(config.space?.subspace?.settings?.privacy?.mode))
    await seedApplicationForm(scenario.subspace.id, SUBSPACE_APPLICATION_QUESTION);
  return scenario;
};

/**
 * PHOENIX GAP: a non-member cannot read a RESTRICTED (private) space's
 * `applicationForm` (null for the applicant, the full form for the admin;
 * verified 2026-12-03 on the local stack), so the Apply dialog of a private
 * space shows no question even though the walk seeded one. This asserts that
 * state, so the walk goes red — and the answering step must be restored — once
 * Phoenix serves the form to applicants.
 */
export const expectNoApplicationQuestion = async (scope: Locator | Page): Promise<void> => {
  const dialog = 'getByRole' in scope && !('goto' in scope)
    ? scope
    : scope.getByRole('dialog').filter({ has: scope.getByRole('heading', { name: /^Apply to/, level: 2 }) });
  await expect(dialog.getByRole('heading', { name: /^Apply to/, level: 2 })).toBeVisible();
  await expect(dialog.getByRole('textbox')).toHaveCount(0);
};

/**
 * Approves `applicantId`'s open application to `spaceId` as `approver`
 * (`respondToRequest(approve)`), the server call behind the grid's Approve.
 */
export const approveApplicationAs = async (spaceId: string, applicantId: string, approver: TestUser): Promise<void> => {
  // `requests` takes one filter at a time (resource AND actor answers VALIDATION), so the actor is matched here.
  const open = must(await readRequests({ resource: spaceId }, approver), `requests(${spaceId})`)
    .requests.edges.map(e => e.node)
    .find(
      r =>
        r.direction === RequestDirection.Inbound &&
        r.actor?.id === applicantId &&
        r.availableEvents.includes(RequestEvent.APPROVE)
    );
  if (!open) throw new Error(`no open application of ${applicantId} on ${spaceId}`);
  must(await respondToRequest(open.id, RequestEvent.APPROVE, approver), `approve ${open.id}`);
};

/** Legacy membership policy → Phoenix's `membership_policy` setting. */
const PHOENIX_POLICY: Record<CommunityMembershipPolicy, string> = {
  OPEN: 'open',
  APPLICATIONS: 'applications',
  INVITATIONS: 'invitations',
};

/**
 * Sets a space's membership policy as the platform admin (and makes it
 * public, as the legacy helper always sent privacy PUBLIC with the policy).
 * Throws if the server reports an error. Flip L0 first, then L1.
 */
export const setMembershipPolicy = async (
  spaceId: string,
  policy: CommunityMembershipPolicy
): Promise<void> => {
  must(
    await setSpaceAudience(spaceId, Audience.Public, TestUser.GLOBAL_ADMIN),
    `setSpaceAudience(${spaceId}, PUBLIC)`
  );
  must(
    await updateSpaceSettings(
      spaceId,
      { membership_policy: PHOENIX_POLICY[policy], subspace_invites: true },
      TestUser.GLOBAL_ADMIN
    ),
    `setMembershipPolicy(${spaceId}, ${policy})`
  );
};

/**
 * Applies `persona` to `spaceId` through the API (Phoenix `apply`; legacy
 * `applyForEntryRoleOnRoleSet`), answering every question of the space's
 * application form (read by the platform admin) with `answer`.
 */
export const applyAs = async (
  spaceId: string,
  persona: TestUser,
  personaId: string,
  answer: string
): Promise<void> => {
  const space = must(await readSpace(spaceId, TestUser.GLOBAL_ADMIN), `space ${spaceId}`).node as {
    applicationForm?: { questions?: { question: string; sort_order: number }[] } | null;
  } | null;
  const answers = (space?.applicationForm?.questions ?? []).map(q => ({
    question: q.question,
    value: answer,
    sort_order: q.sort_order,
  }));
  must(await apply(spaceId, personaId, answers, persona), `apply(${spaceId}) as ${persona}`);
};

/**
 * The operations the phoenix client's apply surface waits on (observed on the
 * local Phoenix stack, 2026-12-03, as a non-member on an L0 page, its /about
 * route and a subspace page):
 *
 *   NativeRouteResolution  the route resolves (Phoenix `resolve(url:)`;
 *                          replaces the legacy `UrlResolver`)
 *   SpacePage              the resolved space with the viewer's `membership`
 *                          and `can { join apply }` (replaces the legacy
 *                          `ApplicationButton`, which is no longer sent)
 *   V2PendingMemberships   the viewer's open applications / invitations
 *                          (replaces the legacy `UserPendingMemberships`)
 *
 * Since client-web e74c8b93a (2026-12-07) a full page load sends ONE request
 * for all three:
 *
 *   V2SpaceStartup         `resolve(url:)`, the resolved space page
 *                          (`spacePage`, unless `withSpacePage` is false) and
 *                          the viewer with `pageStatus.pendingInvitations` /
 *                          `pendingApplications`
 *
 * The separate operations are still sent on in-app navigation and by older
 * clients, so they stay in the sets; so do the legacy names.
 */
const STARTUP_OPERATIONS = new Set(['V2SpaceStartup']);
const RESOLVER_OPERATIONS = new Set(['NativeRouteResolution', 'UrlResolver']);
const PENDING_OPERATIONS = new Set(['V2PendingMemberships', 'UserPendingMemberships']);
const SPACE_OPERATIONS = new Set(['SpacePage', 'ApplicationButton']);

const SETTLE_OPERATIONS = new Set([
  ...STARTUP_OPERATIONS,
  ...RESOLVER_OPERATIONS,
  ...PENDING_OPERATIONS,
  ...SPACE_OPERATIONS,
]);

type GraphqlOperation = {
  operationName?: string;
  variables?: Record<string, unknown>;
};

const readOperation = (request: Request): GraphqlOperation | undefined => {
  if (request.method() !== 'POST' || !request.url().includes('/graphql')) {
    return undefined;
  }
  try {
    // Multipart (file upload) bodies are not JSON; those are ignored.
    return request.postDataJSON() as GraphqlOperation | undefined;
  } catch {
    return undefined;
  }
};

/**
 * Observes the apply flow's own network traffic so an ABSENCE assertion is
 * made against a resolved render, not a loading one (while loading, the
 * About dialogs and the banner render nothing, which is the same DOM as
 * "hidden").
 *
 * "Settled" means: the route resolved, after that a pending-memberships read
 * started and a space read (the viewer's membership and `can`) finished, and
 * every tracked request has finished. A finished `V2SpaceStartup` is all three
 * reads at once. `buttonSpaceId` is kept for the callers'
 * signature: the phoenix client's `SpacePage` is keyed by the resolved route,
 * not by a `spaceId` variable, so any space read after the resolution counts.
 *
 * Create it BEFORE `page.goto`; call `settled()` after the positive anchor is
 * visible; `dispose()` in `finally`.
 */
export const applyFlowSettled = (
  page: Page,
  _buttonSpaceId?: string
): { settled: () => Promise<void>; dispose: () => void } => {
  const inFlight = new Set<Request>();
  let urlResolved = false;
  let pendingStartedAfterResolve = 0;
  let spaceReadAfterResolve = false;

  const onRequest = (request: Request) => {
    const op = readOperation(request);
    if (!op?.operationName || !SETTLE_OPERATIONS.has(op.operationName)) {
      return;
    }
    inFlight.add(request);
    if (PENDING_OPERATIONS.has(op.operationName) && urlResolved) {
      pendingStartedAfterResolve++;
    }
  };
  const onDone = (request: Request) => {
    if (!inFlight.delete(request)) {
      return;
    }
    const op = readOperation(request);
    const name = op?.operationName ?? '';
    if (STARTUP_OPERATIONS.has(name)) {
      // One response carries the route, the viewer's pending requests and,
      // unless the client asked without it, the space page.
      urlResolved = true;
      pendingStartedAfterResolve++;
      if (op?.variables?.withSpacePage !== false) {
        spaceReadAfterResolve = true;
      }
    } else if (RESOLVER_OPERATIONS.has(name)) {
      urlResolved = true;
    } else if (SPACE_OPERATIONS.has(name) && urlResolved) {
      spaceReadAfterResolve = true;
    }
  };

  page.on('request', onRequest);
  page.on('requestfinished', onDone);
  page.on('requestfailed', onDone);

  return {
    settled: async () => {
      await expect
        .poll(
          () =>
            urlResolved &&
            pendingStartedAfterResolve > 0 &&
            inFlight.size === 0 &&
            spaceReadAfterResolve,
          { message: 'the apply flow did not finish loading' }
        )
        .toBe(true);
      // Let React commit the resolved render.
      await page.evaluate(
        () =>
          new Promise(resolve =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => resolve(null))
            )
          )
      );
    },
    dispose: () => {
      page.off('request', onRequest);
      page.off('requestfinished', onDone);
      page.off('requestfailed', onDone);
    },
  };
};

/**
 * Submits an application to a PRIVATE subspace from its routed About dialog,
 * unless one is already pending.
 *
 * `/<space>/challenges/<subspace>/about` renders TWO "Apply" buttons for a
 * non-member: one in the page body (the banner above the flow tabs) and one in
 * the About dialog that the route opens on top of it. The dialog mounts a
 * beat after the body, so an unscoped `getByRole('button', { name: 'Apply' })`
 * either resolves to the body button and then spends the whole hook budget
 * retrying a click the dialog overlay intercepts, or clicks the body button
 * first and the questionnaire mounts UNDER the About dialog, where its fields
 * are `aria-hidden` and never found (nightly 2026-10-28, run 40707979543:
 * seven `beforeEach` time-outs across the two Level-1 files). Scoping every
 * step to the dialog it belongs to removes both races; the dialog is the
 * surface the plan's 1.2 cases walk anyway.
 */
export const applyFromSubspaceAboutDialog = async (
  page: Page,
  subspaceDisplayName: string,
  answer: string
): Promise<void> => {
  const aboutDialog = page.getByRole('dialog').filter({
    has: page.getByRole('heading', { name: subspaceDisplayName, level: 2 }),
  });
  // Both callers run on a scenario created for the test, so the viewer has
  // never applied: anything but "Apply" here (e.g. "Application pending") is
  // a product regression and must fail HERE, not three steps later.
  const apply = aboutDialog.getByRole('button', { name: 'Apply' });
  await expect(apply).toBeVisible({ timeout: 15_000 });
  await apply.click();

  const questionnaire = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: 'Apply to', level: 2 }) });
  await expect(questionnaire).toBeVisible();
  // PHOENIX GAP: the applicant cannot read a private subspace's application
  // form, so there is no question to answer (see expectNoApplicationQuestion);
  // `answer` is kept for the callers' signature.
  void answer;
  await expectNoApplicationQuestion(questionnaire);
  const submit = questionnaire.getByRole('button', { name: 'Apply' });
  await expect(submit).toBeEnabled();
  await submit.click();

  const submitted = page
    .getByRole('dialog')
    .filter({ hasText: 'Application submitted' });
  await expect(
    submitted.getByRole('heading', { name: 'Application submitted', level: 2 })
  ).toBeVisible();
  await submitted.getByRole('button', { name: 'Close' }).click();
  await expect(submitted).not.toBeVisible();
};

/** Asserts none of THE_CONTROL_NAMES exists as a button inside `scope`. */
export const expectNoApplyControl = async (scope: Locator | Page): Promise<void> => {
  for (const name of THE_CONTROL_NAMES) {
    await expect(
      scope.getByRole('button', { name, exact: true }),
      `no "${name}" button`
    ).toHaveCount(0);
  }
};

const BASE_URL = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

/** How long a walk waits for an in-app notification to reach the bell. */
const NOTIFICATION_WAIT_MS = 60_000;

/**
 * Opens the bell on the home page and returns its panel once `entry` is in
 * it. The panel lists what had arrived when it was opened, and a notification
 * is delivered a moment after the action that causes it, later still while
 * other files run. So the page is loaded and the bell opened again until the
 * entry is there, instead of opening it once and hoping.
 *
 * The suite runs on the `long` tier so this wait fits inside the test's
 * budget after seeding, applying and deciding; on a shorter tier the test
 * timeout would end the case before the wait could name the missing entry.
 * The click is bounded so a stuck attempt is retried.
 */
const openBellShowing = async (
  page: Page,
  entry: (panel: Locator) => Locator,
  what: string
): Promise<Locator> => {
  const panel = page.getByRole('dialog');
  await expect(async () => {
    await page.goto(`${BASE_URL}/home`);
    await page
      .getByRole('button', { name: 'Notifications' })
      .click({ timeout: 10_000 });
    await expect(panel).toBeVisible();
    await expect(entry(panel), what).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: NOTIFICATION_WAIT_MS });
  return panel;
};

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * `scenarioConfig` with a run-unique display name for its Level 1 subspace.
 * The scenario factory names a subspace `l1-<scenario name>` (fixed per file)
 * and puts the unique id only in its nameID, while the applicant's bell
 * entries carry the display name: without this, an entry left by an earlier
 * case or night would satisfy {@link applicantNotificationEntry}.
 */
export const withUniqueSubspaceName = (
  scenarioConfig: TestScenarioConfig
): TestScenarioConfig => {
  const space = scenarioConfig.space ?? {};
  const subspace = space.subspace ?? {};
  return {
    ...scenarioConfig,
    space: {
      ...space,
      subspace: {
        ...subspace,
        about: {
          ...subspace.about,
          profile: {
            ...subspace.about?.profile,
            displayName: `l1-${scenarioConfig.name}-${UniqueIDGenerator.getID()}`,
          },
        },
      },
    },
  };
};

/**
 * The applicant's in-app notification about THIS space's application, inside
 * an open bell panel. The applicant is a shared persona with notification
 * history from earlier cases and earlier nights, so an unscoped `/declined/i`
 * or `/Welcome to the community/i` on the panel proves nothing; the entry is
 * matched by its full subject, which carries the run-unique space name
 * (crd `components.inAppNotifications.type.*.subject`):
 *
 *   approved  `<space> - Welcome to the community!`   (USER_SPACE_COMMUNITY_JOINED)
 *   declined  `<admin> declined your application to join <space>`
 *             (USER_SPACE_COMMUNITY_APPLICATION_DECLINED)
 */
export const applicantNotificationEntry = (
  panel: Locator,
  outcome: 'approved' | 'declined',
  spaceDisplayName: string
): Locator => {
  const space = escapeRegExp(spaceDisplayName);
  const subject =
    outcome === 'approved'
      ? new RegExp(`${space} - Welcome to the community!`)
      : new RegExp(`declined your application to join ${space}(?![\\w-])`);
  // By accessible name: the entry's button carries its subject as a label and
  // has no text of its own (the visible subject is a sibling element).
  return panel.getByRole('button', { name: subject });
};

/** Opens the applicant's bell and waits for THIS space's entry in it. */
export const expectApplicantNotified = async (
  page: Page,
  outcome: 'approved' | 'declined',
  spaceDisplayName: string
): Promise<void> => {
  await openBellShowing(
    page,
    panel => applicantNotificationEntry(panel, outcome, spaceDisplayName),
    `the applicant's "${outcome}" notification for ${spaceDisplayName}`
  );
};

/**
 * Opens the admin's bell and returns the "applied to join" entry of THIS
 * space, matched by its run-unique name: the admin persona is shared, so the
 * newest "applied to join" entry may belong to another file's Space.
 */
export const adminApplicationNotification = async (
  page: Page,
  spaceDisplayName: string
): Promise<Locator> => {
  const entry = (panel: Locator) =>
    panel
      .getByRole('button', {
        // By accessible name (the button has no text of its own), case-insensitive.
        name: new RegExp(
          `applied to join ${escapeRegExp(spaceDisplayName)}(?![\\w-])`,
          'i'
        ),
      })
      .first();
  const panel = await openBellShowing(
    page,
    entry,
    `the admin's "applied to join" notification for ${spaceDisplayName}`
  );
  return entry(panel);
};

/**
 * The lifecycle state of every application (inbound request) on a space, as
 * the server holds it (read by the platform admin), lower-cased to the legacy
 * names (`new`, `approved`, `rejected`, `archived`). The scenario's own
 * accepted invitations are outbound requests and are not counted.
 *
 * Without `state` this is the default list, which since server-go#204 (v1.5.0)
 * leaves out the closed requests (archived, cancelled); name the state to read
 * those.
 */
export const applicationStates = async (spaceId: string, state?: RequestState): Promise<string[]> =>
  must(await readRequests({ resource: spaceId, state }, TestUser.GLOBAL_ADMIN), `requests(${spaceId})`)
    .requests.edges.map(e => e.node)
    .filter(r => r.direction === RequestDirection.Inbound)
    .map(r => (r.state ?? '').toLowerCase());
