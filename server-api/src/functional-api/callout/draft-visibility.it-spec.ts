/**
 * Who can read a draft: a draft callout, and a draft contribution inside a published callout.
 *
 * Callout knowledge CAL-19: "A draft callout can be read only by the Space's admins, its creator and platform roles
 * with content access. Everyone else loses access until it is published." Decision F3 (Product, 2026-11-20): leads
 * do not see drafts.
 *
 * A draft contribution inside a published callout is an OPEN QUESTION for product (callout knowledge Q-CAL-40,
 * Quality Lead, 2026-12-16: "it is a new feature and needs ruling from product"). On Phoenix a contribution is a post
 * under a post with the same DRAFT / PUBLISHED status as a callout; legacy had no draft contributions and the web
 * client offers none. Until product rules, this file pins only what no ruling would change: the creator and the admins
 * read it and a non-member does not. Whether a lead and another member may read it is the question; those two cases
 * are off.
 *
 * Decision table: what is in draft (a callout made as a draft | a callout taken back to draft | a contribution made
 * as a draft | a contribution taken back to draft) x reader (Space admin | platform admin | the creator | Space lead
 * | another member | non-member). Two ways to reach it: by id, and in the list it belongs to. The readers who may
 * read are the control for each refusal; a hidden post reads as nothing.
 */
import { PostEvent, setPostStatus, TestUser, TestUserManager, type GraphqlActor } from '@alkemio/tests-lib';
import { plainUser, type Person } from '../_support/platform-users';
import { newSpace, seat, uid, type SpaceRef } from '../journey/conversion/move.support';
import { createCallout, createResponse, PostKind, readPostAs, responsesOf, spacePostsOf, type CreatedPost } from './phoenix-posts.helpers';

const ADMIN = TestUser.GLOBAL_ADMIN;

let space: SpaceRef;
let spaceAdmin: Person;
let lead: Person;
let author: Person;
let member: Person;
let outsider: Person;

const statusFor = async (post: string, reader: GraphqlActor): Promise<string | null> => (await readPostAs(post, reader))?.status ?? null;
const listedIn = async (list: (reader: GraphqlActor) => Promise<{ id: string }[]>, post: string, reader: GraphqlActor) =>
  (await list(reader)).some(p => p.id === post);

beforeAll(async () => {
  space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId });
  [spaceAdmin, lead, author, member, outsider] = await Promise.all(
    ['draft-admin', 'draft-lead', 'draft-author', 'draft-member', 'draft-outsider'].map(prefix => plainUser(prefix))
  );
  await seat(spaceAdmin, [space], ['admin']);
  await seat(lead, [space], ['lead']);
  for (const person of [author, member]) await seat(person, [space]);
});

describe('a draft callout (CAL-19)', () => {
  const hiddenFrom = (): [string, GraphqlActor][] => [
    ['a Space lead', lead.actor],
    ['a member', member.actor],
    ['a non-member', outsider.actor],
  ];

  /** A published callout of the same Space: the control that a reader's list works. */
  let published: CreatedPost;
  beforeAll(async () => {
    published = await createCallout(space.id, { displayName: `Published ${uid()}` }, spaceAdmin.actor);
  });

  const expectAdminsOnly = async (callout: string) => {
    // Controls: the admin who made it, and a platform admin.
    expect(await statusFor(callout, spaceAdmin.actor)).toBe('DRAFT');
    expect(await statusFor(callout, ADMIN)).toBe('DRAFT');
    expect(await listedIn(reader => spacePostsOf(space.id, reader), callout, spaceAdmin.actor)).toBe(true);

    for (const [who, reader] of hiddenFrom()) {
      expect(await statusFor(callout, reader), `read by id as ${who}`).toBeNull();
      // A lead and a member read the Space: their list must come back, with the published control in it, so that
      // "not listed" is the draft being left out and not a list that failed. A non-member may be refused the list.
      const entitled = reader !== outsider.actor;
      const list = (r: GraphqlActor) => (entitled ? spacePostsOf(space.id, r) : spacePostsOf(space.id, r).catch(() => []));
      if (entitled) expect(await listedIn(list, published.id, reader), `published control listed for ${who}`).toBe(true);
      expect(await listedIn(list, callout, reader), `listed for ${who}`).toBe(false);
    }
  };

  test('made as a draft: its creator and the admins read it; a lead, a member and a non-member do not, by id or in the list', async () => {
    const draft = await createCallout(space.id, { displayName: `Draft ${uid()}`, publish: false }, spaceAdmin.actor);
    await expectAdminsOnly(draft.id);
  });

  test('taken back to draft: the same readers, and its published contribution is hidden from another member too', async () => {
    const callout = await createCallout(space.id, { displayName: `Callout ${uid()}`, responseKind: PostKind.TEXT }, spaceAdmin.actor);
    const contribution = await createResponse(callout.id, { displayName: `Contribution ${uid()}` }, author.actor);
    expect(await statusFor(callout.id, member.actor)).toBe('PUBLISHED');
    expect(await statusFor(contribution.id, member.actor)).toBe('PUBLISHED');

    expect((await setPostStatus(callout.id, PostEvent.UNPUBLISH, spaceAdmin.actor)).error).toBeUndefined();

    await expectAdminsOnly(callout.id);
    expect(await statusFor(contribution.id, member.actor)).toBeNull();
    expect(await statusFor(contribution.id, lead.actor)).toBeNull();
    expect(await statusFor(contribution.id, spaceAdmin.actor)).toBe('PUBLISHED');
  });
});

describe('a draft contribution inside a published callout', () => {
  let callout: CreatedPost;
  beforeAll(async () => {
    callout = await createCallout(space.id, { displayName: `Collection ${uid()}`, responseKind: PostKind.TEXT }, spaceAdmin.actor);
  });

  const draftContribution = async (how: 'made as a draft' | 'taken back to draft'): Promise<string> => {
    if (how === 'made as a draft') return (await createResponse(callout.id, { displayName: `Draft ${uid()}`, publish: false }, author.actor)).id;
    const published = await createResponse(callout.id, { displayName: `Published ${uid()}` }, author.actor);
    expect(await statusFor(published.id, member.actor)).toBe('PUBLISHED');
    expect((await setPostStatus(published.id, PostEvent.UNPUBLISH, author.actor)).error).toBeUndefined();
    return published.id;
  };
  const WAYS = [['made as a draft'], ['taken back to draft']] as const;

  test.each(WAYS)('%s: its creator, the Space admin and a platform admin read it', async how => {
    const draft = await draftContribution(how);
    for (const reader of [author.actor, spaceAdmin.actor, ADMIN]) expect(await statusFor(draft, reader)).toBe('DRAFT');
    expect(await listedIn(reader => responsesOf(callout.id, reader), draft, author.actor)).toBe(true);
  });

  test.each(WAYS)('%s: a non-member does not read it', async how => {
    expect(await statusFor(await draftContribution(how), outsider.actor)).toBeNull();
  });

  // OPEN QUESTION Q-CAL-40 (callout knowledge; not a defect until product rules): today a draft contribution is
  // readable to every lead and member of the Space, by id and in the callout's list of contributions (seen 2026-12-16
  // on develop 4298429). This case states the answer "as for a draft callout (CAL-19)". Switch it on if product rules
  // so; delete it if product rules that members may read it, or that a contribution cannot be in draft.
  // alkem-io/server-go#287 was filed for it and closed the same day, pending the ruling.
  test.skip.each(WAYS)('%s: a Space lead and another member do not read it, by id or in the list of contributions', async how => {
    const draft = await draftContribution(how);
    for (const reader of [lead.actor, member.actor]) {
      expect(await statusFor(draft, reader)).toBeNull();
      expect(await listedIn(r => responsesOf(callout.id, r), draft, reader)).toBe(false);
    }
  });
});
