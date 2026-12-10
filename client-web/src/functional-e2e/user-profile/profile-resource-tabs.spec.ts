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

// STILL BLOCKED ON PHOENIX (re-checked 2026-12-07 on phoenix 78226a9 + client-web 60a2f211f). The legacy walk
// (seeding over the legacy API, 1.4k lines) is in git history before the Phoenix port (test-suites d0a79b7). Two
// things stop it today; neither is the old reason (the page no longer reads the legacy UserModelFull /
// UserHostedResources queries, and organisations, agents, packs and hubs can be created: `createOrganization`,
// `createAgent`, `createCatalogue` are in the Phoenix schema).
//
//   PHOENIX GAP — `User.hosted` / `Organization.hosted` are not served on an actor node. The profile page reads its
//     Other Resources through the native `NativePublicProfileHosted` query (`node(id) { ... on User { hosted { agents
//     packs homepages } } }`); Phoenix answers the whole node UNAVAILABLE for every viewer (the owner, the platform
//     admin, an unrelated registered user alike), also when only `hosted { __typename }` is selected. `hosted` is
//     outside the actor face Phoenix has built (phoenix internal/app/boot.go `ActorFaceFields` → `CheckActorFace`
//     answers the not-built marker; phoenix specs/024-actor-community-reads tasks.md T006 "Hosted on profiles" is
//     open). `node.account.hosted` and `viewer.account.hosted` ARE served, but only to the owner and admins.
//     What the page shows instead: the client keeps the Other Resources tab whenever that read fails, so EVERY user
//     profile has an "Other Resources" tab reading "This content is not available yet." for every signed-in viewer:
//       /user/<bare user>            → tabs [Member Of, Other Resources]            (PT-2, PT-2o expect [Member Of])
//       /user/<user leading spaces>  → tabs [Leading, Member Of, Other Resources]   (PT-3 expects [Leading, Member Of])
//     and the tab never lists a pack, hub or VC (PT-1, PT-1o, PT-12 expect the "Template Packs" heading and the pack).
//     The rest of the strip works: Leading comes first and is the landing tab, Member Of shows "No memberships yet."
//     when empty, the old "Resources Hosted" name is gone.
//   PHOENIX DEFECT (DEFECT-1) — every `/organization/<handle>` page shows the error page ("Oops! … unavailable"), for
//     a guest and a signed-in visitor alike: the client's `NativeOrganizationProfile` selects `can { invite }`, which
//     Phoenix answers UNAVAILABLE on an organization. No organisation tab strip renders at all, so every organisation
//     case stops at its first step; behind it the same `hosted` gap waits.

import { test } from '@playwright/test';

const HOSTED_GAP =
  'PHOENIX GAP: User.hosted is not served on an actor node (NativePublicProfileHosted → UNAVAILABLE), so every ' +
  'user profile shows an "Other Resources" tab reading "This content is not available yet." and lists no resource';
const NOT_PORTED =
  'TEST NOT PORTED: organization pages open again since server-go 802cf14 (2026-12-10; DEFECT-1, Organization.can.invite, is fixed), but the body of this case has not been ported to Phoenix yet (alkem-io/test-suites#799)';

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
  for (const title of CASES.user) test.skip(`${title} (${HOSTED_GAP})`, () => {});
});

test.describe('Public profile resource tabs — organisation (client-web#10179)', () => {
  for (const title of CASES.organisation) test.skip(`${title} (${NOT_PORTED})`, () => {});
});

test.describe('Public profile resource tabs — visibility tiers', () => {
  // PT-12 is a user-profile case; every other tier case opens an organisation page.
  for (const title of CASES.tiers) test.skip(`${title} (${title.startsWith('PT-12 ') ? HOSTED_GAP : NOT_PORTED})`, () => {});
});
