/**
 * Publishing a callout tells the members of that exact space (notifications knowledge NTF-45, NTF-11, NTF-15,
 * NTF-06; callout knowledge CAL-20, CAL-21).
 *
 * The rule: every member of the space the callout is in is told, each once, except the publisher; a member of the
 * parent space who is not a member of the subspace is not, and neither is someone outside the space. It happens on
 * every publication (draft → published → draft → published tells twice), only when the publisher left "send
 * notification" on, and never for a recipient who switched the row off.
 *
 * Phoenix purpose: `post_published` — in-app row naming the space, the publisher and the post; e-mail
 * `<space> - New Post is published "<callout>", have a look!`. A callout is a post in a space; it is published at
 * creation (`createPost publish`) or later (`setPostStatus publish`), and "send notification" is the `notify`
 * argument of either. The legacy publish mutation required the flag; the legacy cases that "get notifications" ran
 * with it on, so they pass `notify: true` here.
 *
 * A "sendNotification false" case has no recipient whose row could prove delivery, so it publishes a second callout
 * with the notification on straight after and reads the silence of the first only once the second has arrived.
 */
import { PostEvent, setPostStatus, type GraphqlActor } from '@alkemio/tests-lib';
import { createCallout, createDocumentPost, must } from '../../../callout/phoenix-posts.helpers';
import { type SpaceRef } from '../../../journey/conversion/move.support';
import { type Recipient } from '../../notification.helpers';
import { mailsLike, mark, rowsAbout, toldByMail, toldByMailLike, toldInApp, type Mark, type Named } from '../../_support/observed';
import { ADMIN, adminChannels, buildTree, label, others, switchRows, title, withAdmin, type Channels, type Tree } from './collaboration.support';

const PUBLISHED = 'post_published';
const subjectOf = (space: SpaceRef, callout: string) => `${space.displayName} - New Post is published "${callout}", have a look!`;

type Callout = { id: string; name: string; space: SpaceRef; since: Mark };

let t: Tree;
/** The platform admin persona made the spaces, so it is a member of each: told on the channels it has on. */
let ga: Channels;

beforeAll(async () => {
  t = await buildTree();
  await switchRows(t.seated, [PUBLISHED], true);
  ga = await adminChannels(t.adminId, PUBLISHED);
});

/** A draft callout in `space`, made by `by`. */
const draft = async (space: SpaceRef, by: GraphqlActor): Promise<Callout> => {
  const since = mark();
  const name = title('Callout');
  const created = await createCallout(space.id, { displayName: name, publish: false }, by);
  return { id: created.id, name, space, since };
};

const setStatus = async (callout: Callout, event: string, by: GraphqlActor, notify?: boolean) =>
  must(await setPostStatus(callout.id, event, by, notify), `${event} ${callout.name}`);

/** A draft made and then published by `by` ("PUBLISH"). */
const publishDraft = async (space: SpaceRef, by: GraphqlActor, notify: boolean): Promise<Callout> => {
  const callout = await draft(space, by);
  await setStatus(callout, PostEvent.PUBLISH, by, notify);
  return callout;
};

/** A callout published at creation by `by` ("create PUBLISHED"). */
const createPublished = async (space: SpaceRef, by: GraphqlActor, notify: boolean): Promise<Callout> => {
  const since = mark();
  const name = title('Callout');
  const created = await createCallout(space.id, { displayName: name, publish: true, notify }, by);
  return { id: created.id, name, space, since };
};

/** Each of `told` has exactly one row about the publication, naming the publisher; none of `notTold` has one. */
const expectRows = async (callout: Callout, publisher: string, told: Recipient[], notTold: Recipient[]) => {
  for (const who of told) {
    const [row] = await toldInApp(who, callout.since, PUBLISHED, [callout.space.id, callout.id]);
    expect(row.payload?.refs?.actors, label(who)).toEqual([publisher]);
  }
  for (const who of notTold) {
    expect(await rowsAbout(who, callout.since, PUBLISHED, callout.id), label(who)).toEqual([]);
  }
};

/** Each of `told` has exactly one mail with the publication subject; none of `notTold` has a mail about the callout. */
const expectMails = async (callout: Callout, told: Recipient[], notTold: Recipient[]) => {
  for (const who of told) await toldByMail(who, callout.since, subjectOf(callout.space, callout.name));
  for (const who of notTold) {
    expect(await mailsLike(who, callout.since, callout.name), label(who)).toEqual([]);
  }
};

/**
 * Nobody in `quiet` was told about `silent`, in-app or by mail — read once `control` (published after it, by the
 * same person in the same space, with the notification on) has reached `proof` on both channels.
 */
const expectSilence = async (silent: Callout, control: Callout, proof: Named, quiet: Recipient[]) => {
  await toldInApp(proof, control.since, PUBLISHED, [control.space.id, control.id]);
  for (const who of quiet) {
    expect(await rowsAbout(who, silent.since, PUBLISHED, silent.id), `row to ${label(who)}`).toEqual([]);
  }
  await toldByMail(proof, control.since, subjectOf(control.space, control.name));
  for (const who of quiet) {
    expect(await mailsLike(who, silent.since, silent.name), `mail to ${label(who)}`).toEqual([]);
  }
};

describe('Notifications - post', () => {
  describe('GA PUBLISH space callout', () => {
    let callout: Callout;
    beforeAll(async () => {
      callout = await publishDraft(t.l0, ADMIN, true);
    });

    test('GA PUBLISH space callout - HM(7) get notifications', async () => {
      await expectRows(callout, t.adminId, t.seated, [ADMIN, t.outsider]);
    });

    test('GA PUBLISH space callout - the members are e-mailed, the publisher and a non-member are not', async () => {
      await expectMails(callout, t.seated, [ADMIN, t.outsider]);
    });
  });

  test("GA PUBLISH space callout with 'sendNotification':'false' - HM(0) get notifications", async () => {
    const silent = await publishDraft(t.l0, ADMIN, false);
    const control = await publishDraft(t.l0, ADMIN, true);
    await expectSilence(silent, control, t.l0Member, [...t.seated, ADMIN]);
  });

  describe('GA create DRAFT -> PUBLISHED -> DRAFT -> PUBLISHED space callout', () => {
    let callout: Callout;
    let members: Named[];
    beforeAll(async () => {
      // The mark is taken before the draft is made, so a row or mail for the draft or for the unpublication would be
      // counted with the two publications.
      callout = await draft(t.l0, ADMIN);
      members = others(t.seated, t.l0Admin);
      // Both publications are made here, so that either case below can be run on its own. Exactly one row each after
      // the first publication: the draft told nobody.
      await setStatus(callout, PostEvent.PUBLISH, t.l0Admin.actor, true);
      for (const who of withAdmin(ga.inapp, members, [])[0]) await toldInApp(who, callout.since, PUBLISHED, [t.l0.id, callout.id], 1);
      await setStatus(callout, PostEvent.UNPUBLISH, t.l0Admin.actor);
      await setStatus(callout, PostEvent.PUBLISH, t.l0Admin.actor, true);
    });

    // The space admin publishes what the platform admin drafted, so the platform admin is told like the other members.
    test('GA create DRAFT -> PUBLISHED -> DRAFT -> PUBLISHED space callout - HM(7) get notifications on PUBLISH event only', async () => {
      const [told, notTold] = withAdmin(ga.inapp, members, [t.l0Admin, t.outsider]);
      // Exactly two: one per publication, none for the draft and none for the unpublication in between.
      for (const who of told) {
        const rows = await toldInApp(who, callout.since, PUBLISHED, [t.l0.id, callout.id], 2);
        expect(rows.map(row => row.payload?.refs?.actors), label(who)).toEqual([[t.l0Admin.id], [t.l0Admin.id]]);
      }
      for (const who of notTold) expect(await rowsAbout(who, callout.since, PUBLISHED, callout.id), label(who)).toEqual([]);
    });

    test('GA create DRAFT -> PUBLISHED -> DRAFT -> PUBLISHED space callout - two e-mails per member, none to the publisher', async () => {
      const [told, notTold] = withAdmin(ga.email, members, [t.l0Admin, t.outsider]);
      for (const who of told) await toldByMail(who, callout.since, subjectOf(t.l0, callout.name), 2);
      for (const who of notTold) expect(await mailsLike(who, callout.since, callout.name), label(who)).toEqual([]);
    });
  });

  describe('HA create PUBLISHED space callout type: POST', () => {
    let callout: Callout;
    beforeAll(async () => {
      callout = await createPublished(t.l0, t.l0Admin.actor, true);
    });

    test('HA create PUBLISHED space callout type: POST - HM(7) get notifications', async () => {
      await expectRows(callout, t.l0Admin.id, ...withAdmin(ga.inapp, others(t.seated, t.l0Admin), [t.l0Admin, t.outsider]));
    });

    test('HA create PUBLISHED space callout type: POST - the members are e-mailed, the publisher is not', async () => {
      await expectMails(callout, ...withAdmin(ga.email, others(t.seated, t.l0Admin), [t.l0Admin, t.outsider]));
    });
  });

  // Knowledge F12: the legacy case was skipped and expected 7 mails where every other publish case expects the
  // members minus the publisher. NTF-15 (the person who caused an event is not told) is the oracle here.
  describe('HA create PUBLISHED space callout type: WHITEBOARD', () => {
    let callout: Callout;
    beforeAll(async () => {
      const since = mark();
      const name = title('Board');
      const created = await createDocumentPost(t.l0.id, name, 'excalidraw', t.l0Admin.actor, { publish: true, notify: true });
      callout = { id: created.id, name, space: t.l0, since };
    });

    test('HA create PUBLISHED space callout type: WHITEBOARD - HM(7) get notifications', async () => {
      await expectRows(callout, t.l0Admin.id, ...withAdmin(ga.inapp, others(t.seated, t.l0Admin), [t.l0Admin, t.outsider]));
    });

    // No legacy case pins the word used for a whiteboard in the subject, so the subject is matched on its fixed parts.
    test('HA create PUBLISHED space callout type: WHITEBOARD - the members are e-mailed, the publisher is not', async () => {
      const [told, notTold] = withAdmin(ga.email, others(t.seated, t.l0Admin), [t.l0Admin, t.outsider]);
      for (const who of told) {
        await toldByMailLike(who, callout.since, [`is published "${callout.name}", have a look!`, `${t.l0.displayName} - New `]);
      }
      for (const who of notTold) expect(await mailsLike(who, callout.since, callout.name), label(who)).toEqual([]);
    });
  });

  describe('HA create PUBLISHED subspace callout type: POST', () => {
    let callout: Callout;
    let members: Named[];
    beforeAll(async () => {
      callout = await createPublished(t.l1, t.l0Admin.actor, true);
      members = [t.l1Admin, t.l1Member, t.l2Admin, t.l2Member, t.witness];
    });

    // The publisher and the member of the parent space are not members of the subspace.
    test('HA create PUBLISHED subspace callout type: POST - CM(5) get notifications', async () => {
      await expectRows(callout, t.l0Admin.id, ...withAdmin(ga.inapp, members, [t.l0Admin, t.l0Member, t.outsider]));
    });

    test('HA create PUBLISHED subspace callout type: POST - the subspace members are e-mailed, a member of the parent space only is not', async () => {
      await expectMails(callout, ...withAdmin(ga.email, members, [t.l0Admin, t.l0Member, t.outsider]));
    });
  });

  test("HA create PUBLISHED subspace callout type: POST with 'sendNotification':'false' - CM(0) get notifications", async () => {
    const silent = await createPublished(t.l1, t.l0Admin.actor, false);
    const control = await createPublished(t.l1, t.l0Admin.actor, true);
    await expectSilence(silent, control, t.l1Member, [...t.seated, ADMIN]);
  });

  describe('OA create PUBLISHED subsubspace callout type: POST', () => {
    let callout: Callout;
    beforeAll(async () => {
      callout = await createPublished(t.l2, t.l2Admin.actor, true);
    });

    test('OA create PUBLISHED subsubspace callout type: POST - OM(4) get notifications', async () => {
      await expectRows(callout, t.l2Admin.id, ...withAdmin(ga.inapp, [t.l2Member, t.witness], [t.l2Admin, t.l1Admin, t.l1Member, t.l0Admin, t.l0Member, t.outsider]));
    });

    test('OA create PUBLISHED subsubspace callout type: POST - the sub-subspace members are e-mailed, members of the spaces above are not', async () => {
      await expectMails(callout, ...withAdmin(ga.email, [t.l2Member, t.witness], [t.l2Admin, t.l1Admin, t.l1Member, t.l0Admin, t.l0Member, t.outsider]));
    });
  });

  test("OA create PUBLISHED subsubspace callout type: POST with 'sendNotification':'false' - OM(0) get notifications", async () => {
    const silent = await createPublished(t.l2, t.l2Admin.actor, false);
    const control = await createPublished(t.l2, t.l2Admin.actor, true);
    await expectSilence(silent, control, t.l2Member, [...t.seated, ADMIN]);
  });

  describe('all roles with notifications disabled', () => {
    let callout: Callout;
    let muted: Named[];
    beforeAll(async () => {
      muted = others(t.seated, t.witness);
      await switchRows(muted, [PUBLISHED], false);
      callout = await createPublished(t.l2, t.l2Admin.actor, true);
    });

    afterAll(async () => {
      await switchRows(muted, [PUBLISHED], true);
    });

    // The witness, a member whose row is on, proves the publication was delivered.
    test('OA create PUBLISHED subsubspace callout type: POST - 0 notifications - all roles with notifications disabled', async () => {
      await expectRows(callout, t.l2Admin.id, ...withAdmin(ga.inapp, [t.witness], muted));
    });

    test('OA create PUBLISHED subsubspace callout type: POST - no e-mail to anyone with notifications disabled', async () => {
      await expectMails(callout, ...withAdmin(ga.email, [t.witness], muted));
    });
  });
});
