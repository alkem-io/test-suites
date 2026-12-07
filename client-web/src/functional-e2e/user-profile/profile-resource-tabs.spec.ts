// spec: client-web/src/functional-e2e/user-profile-test-plan.md
//
// Public profile resource tabs (`/user/<nameID>`, `/organization/<nameID>`):
// order (Leading first), the landing tab, tabs hidden when they would be empty,
// the "Other Resources" rename, and no Spaces under Other Resources.
//
// The tablist is asserted with ONE exact-array `toHaveText` per case. On a
// multi-element locator that retries until the count AND each text match in DOM
// order, so it proves the order, the presence of every expected tab and the
// absence of every hidden one (including the old "Resources Hosted") together.
//
// Everything is seeded per run through the API and removed again in afterAll.
// Never a platform admin as the viewer (who reads more than anyone else and
// would hide the viewer-dependent filters this feature rests on):
//   - the registered, non-privileged `non.space` persona for the VISITOR cases
//     (PT-1 … PT-6), which see the PUBLIC packs and VCs and every hub;
//   - the profile's OWNER for the full-view cases (PT-1o, PT-4o, PT-6o, and
//     their empty twins PT-2o, PT-5o): the user on their own page, and a plain
//     user who administers the organisation on its page. They sign in through
//     the shared persona session cache;
//   - the visibility-tier block seeds its own associate, admin and guest viewers.
// All Spaces are PUBLIC: the server drops Spaces the viewer cannot read from
// `rolesUser` / `rolesOrganization`.

// PORTED TO PHOENIX AS GAPS ONLY. The legacy walk (seeding over the legacy API, 1.3k lines) is in git history
// before the Phoenix port (test-suites 3156a764). It cannot run on Phoenix and must be rewritten when the gaps close:
//
//   CLIENT GAP: the public profile page (`/user/<handle>`, `/organization/<handle>`) never leaves its loading
//     skeleton on the phoenix client: it reads the profile and its resource tabs through the legacy
//     `UserModelFull`, `UserHostedResources`, `UserContributions` and `UserOrganizationIds` queries, which Phoenix
//     answers with VALIDATION errors (seen on /user/admin-alkemio as the platform admin, 2026-12-03). No tab ever
//     renders, so no tablist assertion can pass.
//   PHOENIX GAP: most fixtures cannot be created on Phoenix: organisations (`createOrganization` is deferred, see
//     phoenix schema actors.graphql), virtual contributors, innovation packs and hubs (creation), licence plan
//     assignment (`assignPlan` is not mounted), and space / org / VC / pack deletion for the teardown. Only the
//     user-side PT-2/PT-3 preconditions (a bare user; a user leading a subspace) could be seeded today.

import { test } from '@playwright/test';

const GAP =
  'CLIENT GAP: public profile page reads legacy UserModelFull/UserHostedResources (VALIDATION); ' +
  'PHOENIX GAP: organisations, VCs, packs, hubs cannot be created';

const CASES = {
  user: [
    'PT-1 — a user who leads and owns a pack sees Leading, Member Of, Other Resources; lands on Leading',
    'PT-1o — the same user on their OWN profile sees Leading, Member Of, Other Resources; lands on Leading',
    'PT-2 — a user who leads nothing and owns nothing sees only Member Of, selected and empty',
    'PT-2o — the same bare user on their OWN profile sees only Member Of: Other Resources stays hidden although this viewer could see it',
    'PT-3 — a user who leads only a subspace sees Leading and Member Of; the L1 under Leading, the L0 under Member Of',
  ],
  organisation: [
    'PT-4 — an organisation that leads and owns a pack and a hub sees three tabs; Other Resources holds no Spaces',
    'PT-4o — the organisation\'s own admin sees three tabs on its profile; Other Resources holds no Spaces',
    'PT-5 — an organisation with nothing sees only All Memberships, selected and empty',
    'PT-5o — the bare organisation\'s own admin sees only All Memberships: Other Resources stays hidden although this viewer could see it',
    'PT-6 — an organisation that is a member, not a lead, and owns a VC lands on All Memberships; Other Resources shows the VC and not the hosted Space',
    'PT-6o — the organisation\'s own admin lands on All Memberships; Other Resources shows the VC and not the hosted Space',
  ],
  tiers: [
    'PT-7 @forge-acceptance — an unrelated registered visitor sees only the PUBLIC pack: no ACCOUNT or HIDDEN pack, no VC despite its store listing, no guest notice',
    'PT-8 — an associate who holds no Space role sees the PUBLIC and ACCOUNT packs and the ACCOUNT VC card, not the HIDDEN pack',
    'PT-9 — an organisation admin sees every pack, HIDDEN included, and the VC',
    'PT-12 — a user whose only resource is an ACCOUNT pack shows a visitor Member Of only; the owner still sees Other Resources',
    'PT-13 — an organisation whose account owns only an ACCOUNT and a HIDDEN pack shows a visitor no Other Resources tab',
    'PT-10 @forge-acceptance — a guest sees the sign-up notice and no Other Resources, on an organisation with resources and on a bare one alike',
    'PT-11 @forge-acceptance — the guest notice goes away once the guest signs in as an associate, and Other Resources appears',
  ],
};

test.describe('Public profile resource tabs — user (client-web#10179)', () => {
  for (const title of CASES.user) test.skip(`${title} (${GAP})`, () => {});
});

test.describe('Public profile resource tabs — organisation (client-web#10179)', () => {
  for (const title of CASES.organisation) test.skip(`${title} (${GAP})`, () => {});
});

test.describe('Public profile resource tabs — visibility tiers', () => {
  for (const title of CASES.tiers) test.skip(`${title} (${GAP})`, () => {});
});
