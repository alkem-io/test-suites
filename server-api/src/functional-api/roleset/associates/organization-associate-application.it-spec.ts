/**
 * Applications to an organisation (roles-and-membership knowledge; legacy 061 US3).
 *
 * Phoenix: a registered user applies with `apply(actor, target: <organisation>, answers)`; whoever manages the
 * organisation answers with `respondToRequest(id, approve | reject)`. Every case works on an organisation it creates.
 */
import {
  apply,
  createOrganization,
  invite,
  readMembers,
  readRequests,
  RequestEvent,
  respondToRequest,
  setRoles,
  TestUser,
  UniqueIDGenerator,
} from '@alkemio/tests-lib';
import { plainUser, type Person } from '../../_support/platform-users';

const ADMIN = TestUser.GLOBAL_ADMIN;
const uid = () => `orgapp${UniqueIDGenerator.getID()}`.toLowerCase();

const newOrganization = async () => {
  const name = uid();
  const res = await createOrganization({ displayName: name, handle: name }, ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data!.createOrganization.node.id;
};

const rolesOf = async (org: string, user: string) =>
  [...((await readMembers(org, ADMIN)).data!.members.edges.find(e => e.node.actor.id === user)?.node.roles ?? [])].sort();

const requestsOf = async (org: string, user: string) =>
  (await readRequests({ resource: org }, ADMIN)).data!.requests.edges
    .filter(e => e.node.actor?.id === user)
    .map(e => ({ id: e.node.id, state: e.node.state as string }));

const applyTo = async (org: string, user: Person) => {
  const res = await apply(org, user.id, [], user.actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return (res.data as any).apply.request.id as string;
};

const memberWith = async (org: string, prefix: string, extra: string[] = []): Promise<Person> => {
  const user = await plainUser(prefix);
  const sent = (await invite(org, { actors: [user.id] }, ADMIN)).data!.invite[0] as any;
  expect((await respondToRequest(sent.request.id, RequestEvent.ACCEPT, user.actor)).error).toBeUndefined();
  if (extra.length) expect((await setRoles(org, user.id, ['associate', ...extra], ADMIN)).error).toBeUndefined();
  return user;
};

describe('Organization associate applications', () => {
  let org: string;
  let orgAdmin: Person;
  let associate: Person;

  beforeAll(async () => {
    org = await newOrganization();
    orgAdmin = await memberWith(org, 'orgapp-admin', ['admin']);
    associate = await memberWith(org, 'orgapp-assoc');
  });

  // US3-AS1
  test('a registered user applies: the application is new and the user is not an associate yet', async () => {
    const applicant = await plainUser('orgapp-applicant');
    const id = await applyTo(org, applicant);
    expect(await requestsOf(org, applicant.id)).toEqual([{ id, state: 'NEW' }]);
    expect(await rolesOf(org, applicant.id)).toEqual([]);
  });

  test('a second application while one is open is refused and adds no row', async () => {
    const applicant = await plainUser('orgapp-twice');
    const id = await applyTo(org, applicant);
    expect((await apply(org, applicant.id, [], applicant.actor)).error).toBeDefined();
    expect(await requestsOf(org, applicant.id)).toEqual([{ id, state: 'NEW' }]);
  });

  // contract §4: an associate is refused a duplicate application.
  test('somebody who is already an associate cannot apply', async () => {
    expect((await apply(org, associate.id, [], associate.actor)).error).toBeDefined();
    expect(await requestsOf(org, associate.id).then(rows => rows.filter(r => r.state === 'NEW'))).toEqual([]);
  });

  test('nobody applies on behalf of another user', async () => {
    const applicant = await plainUser('orgapp-victim');
    const other = await plainUser('orgapp-other');
    expect((await apply(org, applicant.id, [], other.actor)).error).toBeDefined();
    expect(await requestsOf(org, applicant.id)).toEqual([]);
  });

  test('an anonymous visitor cannot apply', async () => {
    const applicant = await plainUser('orgapp-anon');
    expect((await apply(org, applicant.id, [], 'anonymous')).error).toBeDefined();
    expect(await requestsOf(org, applicant.id)).toEqual([]);
  });

  // US3-AS3
  test('an organisation admin approves: the applicant becomes an associate', async () => {
    const applicant = await plainUser('orgapp-approve');
    const id = await applyTo(org, applicant);
    expect((await respondToRequest(id, RequestEvent.APPROVE, orgAdmin.actor)).error).toBeUndefined();
    expect(await rolesOf(org, applicant.id)).toEqual(['associate']);
  });

  // US3-AS4
  test('an organisation admin rejects: the applicant stays out and may apply again', async () => {
    const applicant = await plainUser('orgapp-reject');
    const id = await applyTo(org, applicant);
    expect((await respondToRequest(id, RequestEvent.REJECT, orgAdmin.actor)).error).toBeUndefined();
    expect(await rolesOf(org, applicant.id)).toEqual([]);
    expect((await requestsOf(org, applicant.id)).find(r => r.id === id)?.state).toBe('REJECTED');

    const again = await applyTo(org, applicant);
    expect(again).not.toBe(id);
  });

  test('a plain associate cannot approve or reject an application', async () => {
    const applicant = await plainUser('orgapp-noassoc');
    const id = await applyTo(org, applicant);
    for (const event of [RequestEvent.APPROVE, RequestEvent.REJECT]) {
      expect((await respondToRequest(id, event, associate.actor)).error).toBeDefined();
    }
    expect(await requestsOf(org, applicant.id)).toEqual([{ id, state: 'NEW' }]);
    expect(await rolesOf(org, applicant.id)).toEqual([]);
  });

  test('the applicant cannot approve their own application', async () => {
    const applicant = await plainUser('orgapp-self');
    const id = await applyTo(org, applicant);
    expect((await respondToRequest(id, RequestEvent.APPROVE, applicant.actor)).error).toBeDefined();
    expect(await rolesOf(org, applicant.id)).toEqual([]);
  });

  test('an approved application cannot be approved or rejected again', async () => {
    const applicant = await plainUser('orgapp-done');
    const id = await applyTo(org, applicant);
    expect((await respondToRequest(id, RequestEvent.APPROVE, orgAdmin.actor)).error).toBeUndefined();
    expect((await respondToRequest(id, RequestEvent.REJECT, orgAdmin.actor)).error).toBeDefined();
    expect(await rolesOf(org, applicant.id)).toEqual(['associate']);
  });

  // 090 FR-011 / FC-REQUEST-READ-PARTIES: the pending list is not for everyone.
  test('the pending applications are not readable by an outsider or a plain associate', async () => {
    const applicant = await plainUser('orgapp-private');
    const id = await applyTo(org, applicant);
    const outsider = await plainUser('orgapp-outsider');
    for (const actor of [outsider.actor, associate.actor]) {
      const res = await readRequests({ resource: org }, actor);
      const ids = res.data?.requests.edges.map(e => e.node.id) ?? [];
      expect(ids).not.toContain(id);
    }
    const asAdmin = await readRequests({ resource: org }, orgAdmin.actor);
    expect(asAdmin.data?.requests.edges.map(e => e.node.id)).toContain(id);
  });
});
