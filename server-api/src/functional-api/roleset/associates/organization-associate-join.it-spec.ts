/**
 * The live join door of an organisation (legacy 062 US4; contributor-management knowledge CM-10).
 *
 * The rule: a user whose e-mail domain matches a VERIFIED organisation that has the domain switch ON sees "Join as an
 * associate" and joins with one call. The signal and the join both re-check the three conditions (domain match,
 * verification, the switch); when one is missing the door is closed and a direct join call is refused.
 *
 * Phoenix: the signal is `Organization.can { join apply }` read by the viewer (legacy `myAssociateEligibility`:
 * ELIGIBLE_TO_JOIN = join, ELIGIBLE_TO_APPLY = apply without join, ALREADY_ASSOCIATE = neither); the join is
 * `joinOrganization(actor, organization)` by the user themselves; a refused join answers FORBIDDEN (legacy
 * ROLESET_JOIN_NOT_ELIGIBLE). The switch is `allow_domain_join` of the organisation's `org_settings`. The same
 * predicate is applied to every matching organisation when a user registers (FC-D37, signed).
 *
 * Re-checked 2026-12-14 on develop 3f4861a: the 2026-12-08 gap (no way to create an organisation) is closed —
 * `createOrganization` is served, and the signal and the join are both there.
 *
 * Every case creates its own organisation with a run-unique e-mail domain, and its own users, so no other test user
 * can match it. A user registered while the door is closed is not joined at registration, which gives the "has a
 * matching domain and is not an associate yet" state without removing anybody.
 */
import {
  errorCode,
  execute,
  joinOrganization,
  PhoenixErrorCode,
  readAdminNode,
  registerTestUser,
  setOrganizationVerification,
  setSetting,
  TestUser,
  VerificationEvent,
  type GraphqlActor,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { newOrganization, orgUid, rolesOn, type Org } from '../_support/organizations';

const ADMIN = TestUser.GLOBAL_ADMIN;
const newDomain = () => `${orgUid('orgjoin')}.test`;

const setDomainJoin = async (org: Org, value: boolean) => {
  const { security: _security, ...writable } = ((await readAdminNode(org.id, ADMIN)).data!.node as any).settings;
  const res = await setSetting(org.id, 'core', 'org_settings', { ...writable, allow_domain_join: value }, ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
};

const verify = async (org: Org) => {
  for (const event of [VerificationEvent.Request, VerificationEvent.Verify]) {
    const res = await setOrganizationVerification(org.id, event, ADMIN);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  }
};

/** An organisation with `domain`; verified and with the domain switch on unless told otherwise. */
const organizationAt = async (domain: string, state: { verified?: boolean; domainJoin?: boolean } = {}): Promise<Org> => {
  const org = await newOrganization({ domain });
  if (state.verified ?? true) await verify(org);
  if (state.domainJoin ?? true) await setDomainJoin(org, true);
  return org;
};

const userAt = (domain: string) => registerTestUser({ email: `${orgUid('orgjoin')}@${domain}` });
const as = (user: TestUserAccount): GraphqlActor => ({ session: user.session });

/** What the organisation's page offers the viewer: join directly, or apply. */
const doorFor = async (org: Org, viewer: TestUserAccount): Promise<{ join: boolean; apply: boolean }> => {
  const res = await execute<any, any>(
    'query OrganizationJoinDoor($id: UUID!) { node(id: $id) { ... on Organization { can { join apply } } } }' as any,
    { id: org.id },
    as(viewer)
  );
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data.node.can;
};

const join = (org: Org, user: TestUserAccount) => joinOrganization(org.id, user.id, as(user));

describe('Organization live join door (US4)', () => {
  test('US4-AS1: verified + domain match + switch on → ELIGIBLE_TO_JOIN, and joining makes the viewer an associate', async () => {
    const domain = newDomain();
    const org = await organizationAt(domain, { domainJoin: false });
    // Registered while the switch is off, so registration does not join them (US4-AS5 is the registration path).
    const user = await userAt(domain);
    expect(await rolesOn(org.id, user.id)).toEqual([]);
    expect((await doorFor(org, user)).join).toBe(false);

    await setDomainJoin(org, true);
    expect((await doorFor(org, user)).join).toBe(true);

    const joined = await join(org, user);

    expect(joined.error, JSON.stringify(joined.error)).toBeUndefined();
    expect(await rolesOn(org.id, user.id)).toEqual(['associate']);
  });

  // PHOENIX DEFECT (seen 2026-12-14 on develop 3f4861a): an associate who joined through the door reads
  // `Organization.can { join apply }` and gets `{ join: true, apply: true }` — the same as before joining. The rule
  // (062 US4-AS6) says an associate is offered neither action. `can.join` is the domain predicate only
  // (MembershipDomainOrganizations) and `can.apply` the APPLY verdict and the `allow_applications` setting; neither
  // looks at the viewer's own roles. The calls behind them do: a second join changes nothing and an associate's
  // `apply` is refused (organization-associate-application.it-spec.ts). No functional-changes row signs this.
  // Issue: alkem-io/server-go#240 (filed 2026-12-15; product ruling of 2026-12-15: file).
  test.skip('US4-AS6: an existing associate sees no join or apply action (ALREADY_ASSOCIATE)', async () => {
    const domain = newDomain();
    const org = await organizationAt(domain, { domainJoin: false });
    const user = await userAt(domain);
    await setDomainJoin(org, true);
    // Before joining, the same viewer is offered both actions — so the two `false` below come from being an associate.
    expect(await doorFor(org, user)).toEqual({ join: true, apply: true });
    expect((await join(org, user)).error).toBeUndefined();
    expect(await rolesOn(org.id, user.id)).toEqual(['associate']);

    expect(await doorFor(org, user)).toEqual({ join: false, apply: false });
  });

  // FIXED DEFECT (seen 2026-12-07 on develop 78226a9, again 2026-12-14 on develop 3f4861a): a user registered with
  // a verified address at the domain of a verified organisation with the switch on is still no associate 20 s later
  // (roles `[]`). The domain rule runs only while the "registered" event is handled (InvitationClaimConsumer) and
  // only if the address is already verified at that moment; verified a moment later, the user is never joined.
  // 062 US4-AS5, CM-10 and Phoenix's own FC-D37 (signed) say registration applies the rule. The same defect keeps
  // 'assign new user to organization,domain setting enabled' in organization-settings.it-spec.ts skipped.
  // Issue: alkem-io/server-go#207 (filed 2026-12-15).
  // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
  test('US4-AS5: a fresh registration with a matching domain auto-joins (registration path, unchanged)', async () => {
    const domain = newDomain();
    const org = await organizationAt(domain);

    const user = await userAt(domain);

    await expect.poll(() => rolesOn(org.id, user.id), { timeout: 20_000 }).toEqual(['associate']);
  });

  test('US4-AS2: switch off → ELIGIBLE_TO_APPLY, and a direct join call is refused (ROLESET_JOIN_NOT_ELIGIBLE)', async () => {
    const domain = newDomain();
    const org = await organizationAt(domain, { domainJoin: false });
    const user = await userAt(domain);

    expect(await doorFor(org, user)).toEqual({ join: false, apply: true });
    expect(errorCode(await join(org, user))).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(await rolesOn(org.id, user.id)).toEqual([]);

    // Control: the switch is the only thing in the way — with it on, the same call by the same user is carried out.
    await setDomainJoin(org, true);
    expect((await join(org, user)).error).toBeUndefined();
    expect(await rolesOn(org.id, user.id)).toEqual(['associate']);
  });

  test('US4-AS3: an unverified organization with the switch on still refuses a direct join (verification gate)', async () => {
    const domain = newDomain();
    const org = await organizationAt(domain, { verified: false });
    const user = await userAt(domain);

    expect((await doorFor(org, user)).join).toBe(false);
    expect(errorCode(await join(org, user))).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(await rolesOn(org.id, user.id)).toEqual([]);

    // Control: verification is the only thing in the way — once verified, the same call is carried out.
    await verify(org);
    expect((await doorFor(org, user)).join).toBe(true);
    expect((await join(org, user)).error).toBeUndefined();
    expect(await rolesOn(org.id, user.id)).toEqual(['associate']);
  });

  test('US4-AS4: a user whose domain does not match is refused', async () => {
    const domain = newDomain();
    const org = await organizationAt(domain, { domainJoin: false });
    const stranger = await userAt(newDomain());
    const matching = await userAt(domain);
    await setDomainJoin(org, true);

    expect((await doorFor(org, stranger)).join).toBe(false);
    expect(errorCode(await join(org, stranger))).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(await rolesOn(org.id, stranger.id)).toEqual([]);

    // Control: the same organisation lets a user with the matching domain in.
    expect((await doorFor(org, matching)).join).toBe(true);
    expect((await join(org, matching)).error).toBeUndefined();
    expect(await rolesOn(org.id, matching.id)).toEqual(['associate']);
  });
});
