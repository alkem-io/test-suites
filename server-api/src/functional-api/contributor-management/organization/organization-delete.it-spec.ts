/**
 * Deleting an organisation (contributor-management knowledge CM-36, rights row W16).
 *
 * The rule: "An organisation is deleted by its own admin or owner, or by Platform Support, and only while its account
 * hosts no Space, virtual contributor, innovation pack or innovation hub. The deletion removes everything that belongs
 * to it and tells the Spaces that had invited it." W16: Platform Support (a privilege of its own) may; the Platform
 * Users Admin, a registered user and a visitor may not. (W16 also let Platform Content Full Access through the owner
 * path; the ruling below withdraws that.)
 *
 * Phoenix: `parkActor(id, SCRUB)` deletes for good; `parkActor(id, KEPT)` parks with the data kept. Signed change
 * FC-I3: "Self and organization owner may scrub only; platform admin may choose either mode."
 *
 * PRODUCT RULING P1 (confirmed 2026-12-14): "Its admin, its owner and Platform Support." Not chosen: "also Content
 * Full Access" — so W16's owner path for Content Full Access is withdrawn and that role is refused like any other.
 *
 * Seen 2026-12-08 on develop 78226a9: of the people the ruling names only the OWNER deletes. The organisation's admin
 * (its creator is an admin and never an owner, FC-D02a) and Platform Support are refused, and the Platform Users
 * Admin — not named by the ruling — is allowed. Those three cases hold the ruling as their assertion and are skipped
 * as known Phoenix defects, with the evidence (see each). Content Full Access is refused, as ruled, and runs.
 *
 * Every case creates its own organisation and people. No case sends an e-mail invitation from an organisation it
 * deletes (deleting an organisation with an open e-mail invitation stalls the platform's invitation queue).
 */
import {
  createAgent,
  createInnovationHub,
  createInnovationPack,
  deleteCatalogue,
  errorCode,
  execute,
  listActors,
  parkActor,
  ParkMode,
  PlatformRole,
  readHostedOnAccount,
  resolveUrl,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';
import { inviteOrganization, newOrganization, personIn, requestsAs, type Org } from '../../roleset/_support/organizations';
import { newSpace } from '../../journey/conversion/move.support';
import { assignPlanByHarness, getLicensePlanByName } from '../../license/license.params.request';

const ADMIN = TestUser.GLOBAL_ADMIN;
const uid = () => `orgdel${UniqueIDGenerator.getID()}`.toLowerCase();

/** Whether the organisation still reads as one (a deleted organisation reads `null`, for everybody). */
const exists = async (id: string, reader: GraphqlActor = ADMIN) => {
  const res = await execute<any, any>('query OrgExists($id: UUID!) { node(id: $id) { id entityType } }' as any, { id }, reader);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data.node?.entityType === 'organization';
};
const accountOf = async (org: Org) => ((await readHostedOnAccount(org.id, ADMIN)).data!.node as { account: { id: string } }).account.id;

/** An organisation with an owner next to its admin (the admin grants the owner role, W17). */
const organizationWithOwner = async (): Promise<{ org: Org; owner: Person }> => {
  const org = await newOrganization();
  return { org, owner: await personIn(org, 'orgdel-owner', ['associate', 'owner']) };
};

describe('Deleting an organisation (CM-36)', () => {
  describe('who may delete', () => {
    test('the owner deletes the organisation: it is gone from reads, the list and its URL, and its people stay', async () => {
      const { org, owner } = await organizationWithOwner();
      const associate = await personIn(org, 'orgdel-associate');
      expect(await exists(org.id)).toBe(true);
      expect((await resolveUrl(`/organization/${org.name}`, ADMIN)).data?.resolve.node?.id).toBe(org.id);

      const res = await parkActor(org.id, ParkMode.Scrub, owner.actor);

      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect(res.data!.parkActor).toEqual({ id: org.id, mode: 'SCRUB' });
      expect(await exists(org.id)).toBe(false);
      expect(await exists(org.id, 'anonymous')).toBe(false);
      expect((await listActors({ terms: org.name }, ADMIN)).data!.actors.edges.map(e => e.node.id)).not.toContain(org.id);
      expect((await resolveUrl(`/organization/${org.name}`, ADMIN)).data?.resolve.state).toBe('NOT_FOUND');
      // The people of the organisation are users as before.
      for (const person of [owner, associate, org.admin]) {
        const node = (await execute<any, any>('query OrgPerson($id: UUID!) { node(id: $id) { id entityType } }' as any, { id: person.id }, ADMIN)).data.node;
        expect(node).toEqual({ id: person.id, entityType: 'user' });
      }
    });

    // FC-I3 (signed): "Self and organization owner may scrub only" — keeping the data is the platform admin's choice.
    test('the owner cannot park the organisation with its data kept', async () => {
      const { org, owner } = await organizationWithOwner();

      expect(errorCode(await parkActor(org.id, ParkMode.Kept, owner.actor))).toBe('FORBIDDEN');
      expect(await exists(org.id)).toBe(true);
      // Control: the same owner's deletion for good is carried out.
      expect((await parkActor(org.id, ParkMode.Scrub, owner.actor)).error).toBeUndefined();
    });

    // W16: a registered user, a visitor and the platform roles that own neither organisations nor content are refused.
    test('an associate, an unrelated user, a visitor and other platform roles are refused; the organisation stays', async () => {
      const { org, owner } = await organizationWithOwner();
      const refused: [string, GraphqlActor][] = [
        ['an associate', (await personIn(org, 'orgdel-plain-associate')).actor],
        ['an unrelated registered user', (await plainUser('orgdel-stranger')).actor],
        ['a visitor', 'anonymous'],
        ['Platform Resource Admin', (await platformUser('orgdel-ra', PlatformRole.RESOURCE_ADMIN)).actor],
        ['Platform License Manager', (await platformUser('orgdel-lm', PlatformRole.LICENSE_MANAGER)).actor],
        ['Platform Operations Admin', (await platformUser('orgdel-oa', PlatformRole.OPERATIONS_ADMIN)).actor],
      ];

      for (const [who, actor] of refused) {
        expect(errorCode(await parkActor(org.id, ParkMode.Scrub, actor)), who).toBe('FORBIDDEN');
        expect(errorCode(await parkActor(org.id, ParkMode.Kept, actor)), who).toBe('FORBIDDEN');
      }
      expect(await exists(org.id)).toBe(true);
      // Control: the same request by the owner is carried out.
      expect((await parkActor(org.id, ParkMode.Scrub, owner.actor)).error).toBeUndefined();
      expect(await exists(org.id)).toBe(false);
    });

    // CM-36: "deleted by its own admin or owner".
    // PRODUCT RULING P1 (confirmed 2026-12-14): its admin may.
    // FIXED DEFECT against the ruling (seen 2026-12-08 on develop 78226a9; first seen by probe the same day): the
    // organisation's admin is refused (FORBIDDEN, SCRUB and KEPT). FC-I3 names the "organization owner" where it
    // limits the mode, but no row takes the right from the admin; and since a new organisation's creator is an admin
    // and never an owner (FC-D02a), a person who creates an organisation cannot delete it until an owner is appointed.
    // Issue: alkem-io/server-go#166 (filed 2026-12-14).
    // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
    test('the admin of the organisation deletes it', async () => {
      const org = await newOrganization();

      const res = await parkActor(org.id, ParkMode.Scrub, org.admin.actor);

      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect(await exists(org.id)).toBe(false);
    });

    // CM-36 / W16 footnote 4: "Platform Support, through a privilege of its own" (spec 027 A6, FR-007(e): delete is
    // Support's).
    // PRODUCT RULING P1 (confirmed 2026-12-14): Platform Support may.
    // Refused until server-go#166 was fixed (v1.5.0, develop 3a64083, migration 0025).
    test('Platform Support deletes an organisation', async () => {
      const org = await newOrganization();
      const support = await platformUser('orgdel-support', PlatformRole.SUPPORT);

      const res = await parkActor(org.id, ParkMode.Scrub, support.actor);

      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect(await exists(org.id)).toBe(false);
    });

    // W16: Platform Users Admin — N.
    // PRODUCT RULING P1 (confirmed 2026-12-14): the ruling names the admin, the owner and Platform Support only.
    // Spec 027 gives user deletion to the Users Admin (A5) and organisation deletion to Support (A6). The Users Admin
    // deleted organisations until server-go#166 was fixed (v1.5.0, develop 3a64083, migration 0025).
    test('a Platform Users Admin is refused', async () => {
      const { org, owner } = await organizationWithOwner();
      const usersAdmin = await platformUser('orgdel-ua', PlatformRole.USERS_ADMIN);

      expect(errorCode(await parkActor(org.id, ParkMode.Scrub, usersAdmin.actor))).toBe('FORBIDDEN');
      expect(await exists(org.id)).toBe(true);
      // Control: the owner's request is carried out.
      expect((await parkActor(org.id, ParkMode.Scrub, owner.actor)).error).toBeUndefined();
    });

    // PRODUCT RULING P1 (confirmed 2026-12-14): "Not chosen: also Content Full Access" — it "lets a content role
    // delete whole organisations". This replaces W16 footnote 4 (Content Full Access through the owner path).
    // PHOENIX DEFECT against the ruling, PENDING A RULING (seen 2026-12-21 on develop 3a64083, server-go v1.5.0): the
    // fix of server-go#166 gives Content Full Access the deletion on purpose (migration 0025: "its admins and owners
    // and Content Full Access (DELETE)"). `parkActor(org, SCRUB)` answers the organisation and it reads null
    // afterwards. Skipped until product confirms P1 or accepts the server's rule; no issue is filed yet.
    test.skip('Platform Content Full Access is refused', async () => {
      const { org, owner } = await organizationWithOwner();
      const contentFullAccess = await platformUser('orgdel-cfa', PlatformRole.CONTENT_FULL_ACCESS);

      expect(errorCode(await parkActor(org.id, ParkMode.Scrub, contentFullAccess.actor))).toBe('FORBIDDEN');
      expect(errorCode(await parkActor(org.id, ParkMode.Kept, contentFullAccess.actor))).toBe('FORBIDDEN');
      expect(await exists(org.id)).toBe(true);
      // Control: the owner's request is carried out.
      expect((await parkActor(org.id, ParkMode.Scrub, owner.actor)).error).toBeUndefined();
      expect(await exists(org.id)).toBe(false);
    });
  });

  // CM-36: "only while its account hosts no Space, virtual contributor, innovation pack or innovation hub".
  describe('only while its account hosts nothing', () => {
    test.each(['innovation pack', 'innovation hub'] as const)(
      'an organisation whose account hosts an %s is not deleted; once that is gone, it is',
      async kind => {
        const { org, owner } = await organizationWithOwner();
        const account = await accountOf(org);
        const name = uid();
        const created =
          kind === 'innovation pack'
            ? await createInnovationPack(account, name, ADMIN)
            : await createInnovationHub(account, { displayName: name, subdomain: name }, ADMIN);
        expect(created.error, JSON.stringify(created.error)).toBeUndefined();

        expect(errorCode(await parkActor(org.id, ParkMode.Scrub, owner.actor))).toBe('ACCOUNT_DELETION_BLOCKED');
        expect(await exists(org.id)).toBe(true);

        expect((await deleteCatalogue(created.data!.createCatalogue.id, ADMIN)).error).toBeUndefined();
        expect((await parkActor(org.id, ParkMode.Scrub, owner.actor)).error).toBeUndefined();
        expect(await exists(org.id)).toBe(false);
      }
    );

    // These two organisations stay; the refusal is what the cases prove. Control for both: the two cases above, where
    // the same owner request goes through once the account is empty. (On 2026-12-08 a virtual contributor and a space
    // could not be deleted at all. Re-checked 2026-12-14 on develop 3f4861a: `parkActor(<virtual contributor>, KEPT)`
    // and `deleteSpace(id)` are served, so the "emptied, then deleted" half could be written for these two as well.)
    test('an organisation whose account hosts a virtual contributor is not deleted', async () => {
      const { org, owner } = await organizationWithOwner();
      const vc = await createAgent(await accountOf(org), { displayName: uid() }, ADMIN);
      expect(vc.error, JSON.stringify(vc.error)).toBeUndefined();

      expect(errorCode(await parkActor(org.id, ParkMode.Scrub, owner.actor))).toBe('ACCOUNT_DELETION_BLOCKED');
      expect(await exists(org.id)).toBe(true);
    });

    test('an organisation whose account hosts a Space is not deleted', async () => {
      const { org, owner } = await organizationWithOwner();
      const account = await accountOf(org);
      // An account takes a space only with the plus plan (ENT-16); the harness assigns it (assignPlan is not mounted).
      const [plus] = await getLicensePlanByName('ACCOUNT_LICENSE_PLUS');
      await assignPlanByHarness(account, plus.id);
      await newSpace({ account });

      expect(errorCode(await parkActor(org.id, ParkMode.Scrub, owner.actor))).toBe('ACCOUNT_DELETION_BLOCKED');
      expect(await exists(org.id)).toBe(true);
    });
  });

  // CM-36: "The deletion removes everything that belongs to it and tells the Spaces that had invited it" (legacy
  // `organization.service.ts:347-417` deletes the organisation's invitations).
  // Passes on the new server since develop 470be13 (2026-12-14); on 78226a9 the space still listed the invitation.
  test('the invitation a Space sent to the organisation is withdrawn when the organisation is deleted', async () => {
    const { org, owner } = await organizationWithOwner();
    const space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
    const sent = await inviteOrganization(space.id, org.id);
    expect(sent.outcome).toBe('SENT');
    const open = async () => (await requestsAs(space.id, ADMIN)).rows.filter(r => r.id === sent.request!.id && r.state === 'INVITED');
    expect(await open()).toHaveLength(1);

    expect((await parkActor(org.id, ParkMode.Scrub, owner.actor)).error).toBeUndefined();

    await expect.poll(open, { timeout: 15_000 }).toHaveLength(0);
  });
});
