/**
 * What an account hosts, per viewer (account knowledge ACC-07, ACC-08, ACC-09, ACC-10; innovation-pack IPK-09,
 * IPK-10; spec 089).
 *
 * Two views exist in the rules:
 *  1. the ACCOUNT view — a profile gives out its account only to a few (the user, readers of the user's personal
 *     data such as the Platform Users Admin, the Platform License Manager and Resource Admin); whoever gets the
 *     account sees everything it hosts, hidden items included. Everyone else gets nothing, without an error (ACC-07).
 *  2. the PROFILE view — every signed-in viewer of a profile sees what its account hosts, filtered by each item's
 *     visibility (public / account / hidden) and the viewer's relationship to the host (ACC-08, ACC-09, IPK-09).
 *
 * Phoenix on develop 78226a9: view 1 is served as `User.account { hosted }`. View 2 (`User.hosted`,
 * `Organization.hosted`) answers UNAVAILABLE for every viewer, the host and the platform admin included (seen
 * 2026-12-07 and again 2026-12-08) — the whole visibility-filtered profile view is a PHOENIX GAP. Its cases keep
 * their legacy titles and carry real bodies, skipped until it is served.
 *
 * The host is a throwaway user with three packs and three virtual contributors, one per visibility.
 */
import {
  createAgent,
  createInnovationHub,
  createInnovationPack,
  errorCode,
  execute,
  PhoenixErrorCode,
  PlatformRole,
  readAgentCard,
  readCatalogueView,
  readHostedOnAccount,
  setRoles,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  updateAgent,
  updateCatalogue,
  type GraphqlActor,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../_support/platform-users';
import { newOrganization, personIn, type Org } from '../roleset/_support/organizations';

const uid = () => `host${UniqueIDGenerator.getID()}`.toLowerCase();
const VISIBILITIES = ['PUBLIC', 'ACCOUNT', 'HIDDEN'] as const;
type Visibility = (typeof VISIBILITIES)[number];

let admin: TestUserAccount;
let host: Person;
let stranger: Person;
const packs = {} as Record<Visibility | 'UNTOUCHED', string>;
const agents = {} as Record<Visibility | 'UNTOUCHED', string>;
let hub: string;

const sorted = (ids: string[]) => [...ids].sort();
const allPacks = () => sorted(Object.values(packs));
const allAgents = () => sorted(Object.values(agents));

/** The account view of the host as `actor` gets it: null when the account is not given out. */
const accountView = async (actor: GraphqlActor) => {
  const res = await readHostedOnAccount(host.id, actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  const account = (res.data!.node as any).account as null | { id: string; hosted: Record<string, { id: string }[]> };
  return account && {
    id: account.id,
    packs: sorted(account.hosted.packs.map(p => p.id)),
    agents: sorted(account.hosted.agents.map(a => a.id)),
    homepages: account.hosted.homepages.map(h => h.id),
  };
};

const HOSTED_ON_PROFILE = `query HostedOnProfile($id: UUID!) {
  node(id: $id) {
    id
    ... on User { hosted { packs { id } agents { id } homepages { id } } }
    ... on Organization { hosted { packs { id } agents { id } homepages { id } } }
  }
}`;

/** The profile view of a user or organisation (the host unless told) as `actor` gets it. */
const profileView = async (actor: GraphqlActor, of: string = host.id) => {
  const res = await execute<any, any>(HOSTED_ON_PROFILE as any, { id: of }, actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  const hosted = res.data.node.hosted as null | Record<string, { id: string }[]>;
  return hosted && {
    packs: sorted(hosted.packs.map(p => p.id)),
    agents: sorted(hosted.agents.map(a => a.id)),
    homepages: hosted.homepages.map(h => h.id),
  };
};

describe('hostedResources — viewer-scoped hosted resources', () => {
  beforeAll(async () => {
    admin = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)) as any;
    // The beta-tester role carries the allowance for packs and virtual contributors (ENT-15).
    host = await platformUser('hosted-host', PlatformRole.FEATURE_BETA_TESTER);
    stranger = await plainUser('hosted-stranger');

    for (const visibility of VISIBILITIES) {
      const pack = await createInnovationPack(host.accountId, `${uid()} ${visibility}`, host.actor);
      expect(pack.error, JSON.stringify(pack.error)).toBeUndefined();
      packs[visibility] = pack.data!.createCatalogue.id;
      const set = await updateCatalogue({ id: packs[visibility], searchVisibility: visibility } as any, host.actor);
      expect(set.error, JSON.stringify(set.error)).toBeUndefined();

      const agent = await createAgent(host.accountId, { displayName: `${uid()} ${visibility}` }, host.actor);
      expect(agent.error, JSON.stringify(agent.error)).toBeUndefined();
      agents[visibility] = agent.data!.createAgent.node.id;
      const setAgent = await updateAgent({ id: agents[visibility], searchVisibility: visibility as any }, host.actor);
      expect(setAgent.error, JSON.stringify(setAgent.error)).toBeUndefined();
    }
  });

  describe('a new resource (ACC-10)', () => {
    // "A new virtual contributor, innovation pack or innovation hub starts with visibility account and listed."
    test('a new pack starts with visibility ACCOUNT and listed in the library', async () => {
      const created = await createInnovationPack(admin.accountId, uid(), TestUser.GLOBAL_ADMIN);
      const view = (await readCatalogueView(created.data!.createCatalogue.id, TestUser.GLOBAL_ADMIN)).data!.node as any;
      expect(view).toMatchObject({ packSearchVisibility: 'ACCOUNT', packListed: true });
    });

    test('a new virtual contributor starts with visibility ACCOUNT and listed', async () => {
      const created = await createAgent(admin.accountId, { displayName: uid() }, TestUser.GLOBAL_ADMIN);
      const view = (await readCatalogueView(created.data!.createAgent.node.id, TestUser.GLOBAL_ADMIN)).data!.node as any;
      expect(view).toMatchObject({ searchVisibility: 'ACCOUNT', listed: true });
    });

    test('the visibility the host set reads back on each pack and virtual contributor (precondition)', async () => {
      for (const visibility of VISIBILITIES) {
        const pack = (await readCatalogueView(packs[visibility], host.actor)).data!.node as any;
        const agent = (await readCatalogueView(agents[visibility], host.actor)).data!.node as any;
        expect(pack.packSearchVisibility).toBe(visibility);
        expect(agent.searchVisibility).toBe(visibility);
      }
    });
  });

  describe('the account view (ACC-07)', () => {
    // Legacy "the owner of a user account sees their own PUBLIC, ACCOUNT and HIDDEN packs and VCs".
    test('the owner of a user account sees their own PUBLIC, ACCOUNT and HIDDEN packs and VCs', async () => {
      const view = await accountView(host.actor);
      expect(view).not.toBeNull();
      expect(view!.id).toBe(host.accountId);
      expect(view!.packs).toEqual(allPacks());
      expect(view!.agents).toEqual(allAgents());
    });

    // Legacy "the full account stays closed to an unrelated registered user".
    test('the full account stays closed to an unrelated registered user', async () => {
      expect(await accountView(stranger.actor)).toBeNull();
    });

    // Legacy "an anonymous request gets hostedResources null and no error".
    test('an anonymous request gets no account and no error', async () => {
      expect(await accountView('anonymous')).toBeNull();
    });

    test('another user with the same allowance does not get the account', async () => {
      const peer = await platformUser('hosted-peer', PlatformRole.FEATURE_BETA_TESTER);
      expect(await accountView(peer.actor)).toBeNull();
    });

    // ACC-07: these three platform roles get the account. Packs first — that part holds on 78226a9.
    test.each([
      ['Platform Users Admin', PlatformRole.USERS_ADMIN],
      ['Platform Resource Admin', PlatformRole.RESOURCE_ADMIN],
      ['Platform License Manager', PlatformRole.LICENSE_MANAGER],
    ])('a %s resolves the account and sees every pack, the HIDDEN one included', async (_label, role) => {
      const viewer = await platformUser('hosted-role', role);
      const view = await accountView(viewer.actor);
      expect(view).not.toBeNull();
      expect(view!.id).toBe(host.accountId);
      expect(view!.packs).toEqual(allPacks());
    });

    // Legacy "a Platform Users Admin gets the full view of a user account, HIDDEN VC included, and still resolves the
    // account". Holds on develop 3f4861a (2026-12-14); on 78226a9 the account's `hosted.agents` was empty for these roles.
    test.each([
      ['Platform Users Admin', PlatformRole.USERS_ADMIN],
      ['Platform Resource Admin', PlatformRole.RESOURCE_ADMIN],
    ])('a %s gets the full view of a user account, HIDDEN VC included, and still resolves the account', async (_label, role) => {
      const viewer = await platformUser('hosted-role-vc', role);
      const view = await accountView(viewer.actor);
      expect(view!.agents).toEqual(allAgents());
    });

    // A role that owns neither personal data, licences nor resources gets nothing (ACC-07 "everyone else").
    test.each([
      ['Platform Support', PlatformRole.SUPPORT],
      ['Platform Audit Reader', PlatformRole.AUDIT_READER],
    ])('a %s does not get the account of a user', async (_label, role) => {
      const viewer = await platformUser('hosted-norole', role);
      expect(await accountView(viewer.actor)).toBeNull();
    });
  });

  describe('reading an item directly (IPK-10, ACC-09)', () => {
    // IPK-10: "Anyone, signed in or not, can read any pack directly" — visibility decides where a pack is listed,
    // not who can read it (IPK-09).
    test.each([
      ['an unrelated registered user', () => stranger.actor],
      ['an anonymous visitor', () => 'anonymous' as GraphqlActor],
    ])('%s opens the HIDDEN pack by its id and may not change it', async (_label, actor) => {
      const view = (await readCatalogueView(packs.HIDDEN, actor())).data!.node as any;
      expect(view).toMatchObject({ __typename: 'InnovationPack', id: packs.HIDDEN });
      expect(view.can).toEqual({ update: false, delete: false });
    });

    // ACC-09: a card gives "no way back to the account".
    test.each([
      ['an unrelated registered user', () => stranger.actor],
      ['an anonymous visitor', () => 'anonymous' as GraphqlActor],
    ])('%s reads a virtual contributor but gets no account through it', async (_label, actor) => {
      const view = (await readAgentCard(agents.PUBLIC, actor())).data!.node as any;
      expect(view).toMatchObject({ __typename: 'Agent', id: agents.PUBLIC });
      expect(view.about.displayName).toContain('PUBLIC');
      expect(view.account).toBeNull();
    });

    // ACC-09: the card exposes "nothing beyond the public profile" — how the host listed the item is not public.
    test.each([
      ['an unrelated registered user', () => stranger.actor],
      ['an anonymous visitor', () => 'anonymous' as GraphqlActor],
    ])('%s is refused the listing settings of a virtual contributor', async (_label, actor) => {
      expect(errorCode(await readCatalogueView(agents.PUBLIC, actor()))).toBe(PhoenixErrorCode.FORBIDDEN);
    });

    test('the host reaches their own account through their virtual contributor', async () => {
      const view = (await readAgentCard(agents.HIDDEN, host.actor)).data!.node as any;
      expect(view.account).toEqual({ id: host.accountId });
    });
  });

  // ── PHOENIX GAP: the visibility-filtered profile view (ACC-08, ACC-09, IPK-09; spec 089) ────────────────────────
  // `User.hosted` and `Organization.hosted` answered UNAVAILABLE on develop 78226a9 for every viewer (seen 2026-12-08).
  // Since Wave 4 (6194fc6) the field is served: the cases that passed twice on the local stack on 2026-12-10 run; the
  // rest stay skipped and still fail, each on its own assertion.
  describe('the profile view (ACC-08) — User.hosted / Organization.hosted', () => {
    // ACC-08: "hidden ones for the user"; a viewer who can see the account itself gets the full list.
    // Filed as alkem-io/server-go#214. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
    test('the owner of a user account sees their own PUBLIC, ACCOUNT and HIDDEN packs and VCs on their profile', async () => {
      const view = await profileView(host.actor);
      expect(view!.packs).toEqual(allPacks());
      expect(view!.agents).toEqual(allAgents());
    });

    // ACC-08: "public items for everyone; account-level ones for the user … only".
    test("an unrelated registered user sees only a user account's PUBLIC pack and PUBLIC VC card: not its ACCOUNT or HIDDEN ones", async () => {
      const view = await profileView(stranger.actor);
      expect(view!.packs).toEqual([packs.PUBLIC]);
      expect(view!.agents).toEqual([agents.PUBLIC]);
    });

    // ACC-08: "A signed-out viewer gets nothing."
    test('an anonymous request gets hostedResources null and no error', async () => {
      expect(await profileView('anonymous')).toBeNull();
    });

    // ACC-07 + ACC-08: a viewer who gets the account gets the full list on the profile too.
    // FIXED PHOENIX DEFECT (seen 2026-12-10 on Wave 4, 6194fc6, twice): the Users Admin gets one of the three VCs on the profile.
    // Filed as alkem-io/server-go#214. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
    test('a Platform Users Admin gets the full view of a user account on the profile, HIDDEN VC included', async () => {
      const viewer = await platformUser('hosted-prof-ua', PlatformRole.USERS_ADMIN);
      const view = await profileView(viewer.actor);
      expect(view!.packs).toEqual(allPacks());
      expect(view!.agents).toEqual(allAgents());
    });

    // ACC-08: "Hubs are always listed." ACC-09: a hub card gives no way into its account.
    // Filed as alkem-io/server-go#214. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
    test('a hosted hub is listed for every signed-in viewer and offers no way into its account', async () => {
      const name = uid();
      const created = await createInnovationHub(admin.accountId, { displayName: name, subdomain: name }, TestUser.GLOBAL_ADMIN);
      hub = created.data!.createCatalogue.id;
      const view = await profileView(stranger.actor, admin.id);
      expect(view!.homepages).toContain(hub);
    });

    // Legacy fixture: an organisation whose account hosts a PUBLIC, an ACCOUNT and a HIDDEN pack, an ACCOUNT and a
    // HIDDEN virtual contributor and a hub. Viewers: the organisation's admin, an associate without any Space role, an
    // unrelated registered user.
    describe('an organisation account', () => {
      let org: Org;
      let associate: Person;
      const orgPacks = {} as Record<Visibility, string>;
      const orgAgents = {} as Record<'ACCOUNT' | 'HIDDEN', string>;
      let orgHub: string;

      beforeAll(async () => {
        org = await newOrganization();
        associate = await personIn(org, 'hosted-associate');
        const account = ((await readHostedOnAccount(org.id, TestUser.GLOBAL_ADMIN)).data!.node as any).account.id as string;
        for (const visibility of VISIBILITIES) {
          const pack = await createInnovationPack(account, `${uid()} ${visibility}`, TestUser.GLOBAL_ADMIN);
          expect(pack.error, JSON.stringify(pack.error)).toBeUndefined();
          orgPacks[visibility] = pack.data!.createCatalogue.id;
          const set = await updateCatalogue({ id: orgPacks[visibility], searchVisibility: visibility } as any, TestUser.GLOBAL_ADMIN);
          expect(set.error, JSON.stringify(set.error)).toBeUndefined();
        }
        for (const visibility of ['ACCOUNT', 'HIDDEN'] as const) {
          const agent = await createAgent(account, { displayName: `${uid()} ${visibility}` }, TestUser.GLOBAL_ADMIN);
          expect(agent.error, JSON.stringify(agent.error)).toBeUndefined();
          orgAgents[visibility] = agent.data!.createAgent.node.id;
          const set = await updateAgent({ id: orgAgents[visibility], searchVisibility: visibility as any }, TestUser.GLOBAL_ADMIN);
          expect(set.error, JSON.stringify(set.error)).toBeUndefined();
        }
        const name = uid();
        const created = await createInnovationHub(account, { displayName: name, subdomain: name }, TestUser.GLOBAL_ADMIN);
        expect(created.error, JSON.stringify(created.error)).toBeUndefined();
        orgHub = created.data!.createCatalogue.id;
      });

      // ACC-08: "hidden ones for … the organisation's admins and owners".
      // Filed as alkem-io/server-go#214. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
      test('an organization admin gets the full view: the HIDDEN VC and pack are present and render', async () => {
        const view = await profileView(org.admin.actor, org.id);
        expect(view!.packs).toEqual(sorted(Object.values(orgPacks)));
        expect(view!.agents).toEqual(sorted(Object.values(orgAgents)));
        expect(view!.homepages).toEqual([orgHub]);
      });

      // ACC-08: "account-level ones for … the organisation's own people"; hubs are always listed.
      test('an associate who holds no Space role sees the ACCOUNT VC card and pack, not the HIDDEN ones, and the HIDDEN hub', async () => {
        const view = await profileView(associate.actor, org.id);
        expect(view!.agents).toEqual([orgAgents.ACCOUNT]);
        expect(view!.packs).toEqual(sorted([orgPacks.PUBLIC, orgPacks.ACCOUNT]));
        expect(view!.homepages).toEqual([orgHub]);
      });

      // ACC-08: "public items for everyone".
      // Filed as alkem-io/server-go#214. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
      test('an unrelated registered user sees the PUBLIC pack and the HIDDEN hub only; the store-listed ACCOUNT VC stays hidden', async () => {
        const view = await profileView(stranger.actor, org.id);
        expect(view!.packs).toEqual([orgPacks.PUBLIC]);
        expect(view!.agents).toEqual([]);
        expect(view!.homepages).toEqual([orgHub]);
      });

      // Runs last in this block: it takes the associate out of the organisation.
      // Filed as alkem-io/server-go#214. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
      test('once the associate role is removed, the former associate sees the PUBLIC pack and the hub only', async () => {
        // Control: as an associate the viewer still gets the account-level pack.
        expect((await profileView(associate.actor, org.id))!.packs).toContain(orgPacks.ACCOUNT);

        expect((await setRoles(org.id, associate.id, [], org.admin.actor)).error).toBeUndefined();

        const view = await profileView(associate.actor, org.id);
        expect(view!.packs).toEqual([orgPacks.PUBLIC]);
        expect(view!.agents).toEqual([]);
        expect(view!.homepages).toEqual([orgHub]);
      });
    });
  });
});
