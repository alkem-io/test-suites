/**
 * The Owner role of an organisation (contributor-management knowledge; legacy "Organization Owner").
 *
 * Phoenix: Owner is given with `setRoles` by somebody inside the organisation (its admin or owner) to somebody who is
 * already an associate. At most three owners, and never fewer than one once there is one (the limits are also in
 * roleset/associates/organization-associate-invitation.it-spec.ts). The organisation lists its owners in `owners`.
 */
import { errorCode, execute, invite, RequestEvent, respondToRequest, setRoles } from '@alkemio/tests-lib';
import { newOrganization, personIn, rolesOn, type Org } from '../../roleset/_support/organizations';

const OWNERS = 'query OrgOwners($id: UUID!) { node(id: $id) { ... on Organization { owners { id } } } }';
const ownersOf = async (org: Org) =>
  ((await execute<any, any>(OWNERS as any, { id: org.id }, org.admin.actor)).data.node.owners as { id: string }[]).map(o => o.id).sort();

describe('Organisation owner', () => {
  test('an associate is made owner and is listed as owner', async () => {
    const org = await newOrganization();
    const user = await personIn(org, 'orgowner-first');
    expect(await ownersOf(org)).toEqual([]);

    expect((await setRoles(org.id, user.id, ['associate', 'owner'], org.admin.actor)).error).toBeUndefined();
    expect(await rolesOn(org.id, user.id, org.admin.actor)).toEqual(['associate', 'owner']);
    expect(await ownersOf(org)).toEqual([user.id]);
  });

  test('the same user is owner of two organisations, each on its own', async () => {
    const [a, b] = [await newOrganization(), await newOrganization()];
    const user = await personIn(a, 'orgowner-two', ['associate', 'owner']);
    // Into B by B's own invitation.
    const sent = (await invite(b.id, { actors: [user.id] }, b.admin.actor)).data!.invite[0];
    expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, user.actor)).error).toBeUndefined();
    expect((await setRoles(b.id, user.id, ['associate', 'owner'], b.admin.actor)).error).toBeUndefined();

    expect(await ownersOf(a)).toEqual([user.id]);
    expect(await ownersOf(b)).toEqual([user.id]);

    // Stepping down in B (after a second owner exists there) leaves A untouched.
    const second = await personIn(b, 'orgowner-two-b', ['associate', 'owner']);
    expect((await setRoles(b.id, user.id, ['associate'], b.admin.actor)).error).toBeUndefined();
    expect(await ownersOf(b)).toEqual([second.id]);
    expect(await ownersOf(a)).toEqual([user.id]);
  });

  test('one of two owners is removed as owner and stays an associate', async () => {
    const org = await newOrganization();
    const first = await personIn(org, 'orgowner-keep', ['associate', 'owner']);
    const second = await personIn(org, 'orgowner-drop', ['associate', 'owner']);

    expect((await setRoles(org.id, second.id, ['associate'], org.admin.actor)).error).toBeUndefined();
    expect(await ownersOf(org)).toEqual([first.id]);
    expect(await rolesOn(org.id, second.id, org.admin.actor)).toEqual(['associate']);
  });

  test('the only owner cannot be removed as owner, nor taken out of the organisation', async () => {
    const org = await newOrganization();
    const only = await personIn(org, 'orgowner-only', ['associate', 'owner']);

    expect(errorCode(await setRoles(org.id, only.id, ['associate'], org.admin.actor))).toBe('VALIDATION');
    expect(errorCode(await setRoles(org.id, only.id, [], org.admin.actor))).toBe('VALIDATION');
    expect(await ownersOf(org)).toEqual([only.id]);
    expect(await rolesOn(org.id, only.id, org.admin.actor)).toEqual(['associate', 'owner']);
  });

  test('taking the owner role from somebody who is not owner changes nothing', async () => {
    const org = await newOrganization();
    const owner = await personIn(org, 'orgowner-real', ['associate', 'owner']);
    const plain = await personIn(org, 'orgowner-plain');

    expect((await setRoles(org.id, plain.id, ['associate'], org.admin.actor)).error).toBeUndefined();
    expect(await rolesOn(org.id, plain.id, org.admin.actor)).toEqual(['associate']);
    expect(await ownersOf(org)).toEqual([owner.id]);
  });

  test('giving the owner role twice leaves one owner entry', async () => {
    const org = await newOrganization();
    const user = await personIn(org, 'orgowner-twice', ['associate', 'owner']);

    expect((await setRoles(org.id, user.id, ['associate', 'owner'], org.admin.actor)).error).toBeUndefined();
    expect(await ownersOf(org)).toEqual([user.id]);
    expect(await rolesOn(org.id, user.id, org.admin.actor)).toEqual(['associate', 'owner']);
  });
});
