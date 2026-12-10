/**
 * A contribution to a published callout tells the members of that exact space and, as a notification of its own, its
 * admins (notifications knowledge NTF-46, NTF-11, NTF-12, NTF-15, NTF-06; legacy spec 070 for the notify switch).
 *
 * The rule: every member of the space is told (the member notification) and every admin of the space is told (the
 * admin notification), each once and each except the person who contributed; an admin or member of the parent space
 * only is told neither. The contributor can switch both off for one contribution; leaving the switch out notifies.
 * A contribution to a draft callout tells nobody whatever the switch says, the switch never overrides a recipient who
 * turned the row off, and the activity entry is written either way.
 *
 * Phoenix purposes: `response_received` (members; e-mail
 * `<space>: New post contribution created by <first name>, have a look!`) and
 * `space_admin_collaboration_callout_contribution_created` (admins; the same subject without ", have a look!").
 * Both in-app rows name the space, the contributor and the contribution. A contribution is a post under the callout's
 * post; the switch is the `notify` argument of `createPost`.
 *
 * The subject does not name the contribution, so a mail is tied to its contribution by the contribution's name in the
 * body. A case in which nobody may be told sends a second contribution with the notification on straight after and
 * reads the silence of the first only once the second has arrived.
 */
import { PostKind, type GraphqlActor } from '@alkemio/tests-lib';
import { ActivityType, getSpaceActivity, refsOf } from '../../../activity-logs/activity-log-params';
import { createCallout, createDocumentPost, createResponse } from '../../../callout/phoenix-posts.helpers';
import { seat, type SpaceRef } from '../../../journey/conversion/move.support';
import { mailText, type Recipient } from '../../notification.helpers';
import { eventually, mailsLike, mark, MAIL_WAIT_MS, named, rowsAbout, toldInApp, type Mark, type Named } from '../../_support/observed';
import { ADMIN, adminChannels, buildTree, label, others, switchRows, title, type Channels, type Tree } from './collaboration.support';

const TO_MEMBERS = 'response_received';
const TO_ADMINS = 'space_admin_collaboration_callout_contribution_created';
const KINDS = [TO_MEMBERS, TO_ADMINS];
const HAVE_A_LOOK = ', have a look!';

type Contributor = { id: string; firstName?: string };
type Contribution = { id: string; name: string; space: SpaceRef; since: Mark; what: 'post' | 'whiteboard'; by: Contributor };
type Audience = { members: Named[]; admins: Named[] };

let t: Tree;
/** The platform admin persona made the spaces: it is member and admin of each, told on the channels it has on. */
let ga: Record<string, Channels>;
let GA: Contributor;
const collection: Record<string, string> = {};

/** A published callout that collects text posts, made without announcing it. */
const postCollection = async (space: SpaceRef, publish = true) =>
  (await createCallout(space.id, { displayName: title('Collection'), responseKind: PostKind.TEXT, publish }, ADMIN)).id;

beforeAll(async () => {
  t = await buildTree();
  await switchRows(t.seated, KINDS, true);
  ga = { [TO_MEMBERS]: await adminChannels(t.adminId, TO_MEMBERS), [TO_ADMINS]: await adminChannels(t.adminId, TO_ADMINS) };
  GA = { id: t.adminId };
  for (const space of [t.l0, t.l1, t.l2]) collection[space.id] = await postCollection(space);
});

/** `actor` adds a post to `callout` (the collection of `space` unless given); `notify` left out is the wire default. */
const contribute = async (space: SpaceRef, actor: GraphqlActor, by: Contributor, notify?: boolean, callout = collection[space.id]): Promise<Contribution> => {
  const since = mark();
  const name = title('Post');
  const created = await createResponse(callout, { displayName: name, notify }, actor);
  return { id: created.id, name, space, since, what: 'post', by };
};

/** The mails to `who` about this contribution on one kind's template. */
const mailsAbout = async (who: Recipient, c: Contribution, purpose: string) =>
  (await mailsLike(who, c.since, `${c.space.displayName}: New ${c.what} contribution created by `))
    .filter(mail => mailText(mail).includes(c.name))
    .filter(mail => mail.subject.endsWith(HAVE_A_LOOK) === (purpose === TO_MEMBERS));

/** The subject of a kind's mail; the contributor's first name is checked when this file knows it. */
const expectSubject = (subject: string, c: Contribution, purpose: string) => {
  const fixed = `${c.space.displayName}: New ${c.what} contribution created by `;
  const tail = purpose === TO_MEMBERS ? HAVE_A_LOOK : '';
  if (c.by.firstName) expect(subject).toBe(`${fixed}${c.by.firstName}${tail}`);
  else expect(subject.startsWith(fixed) && subject.endsWith(tail) && subject.length > fixed.length + tail.length, subject).toBe(true);
};

/** Who must be told of a kind, and who must not: the platform admin persona is told when it has the channel on. */
const split = (c: Contribution, purpose: string, told: Named[], channel: keyof Channels): [Recipient[], Recipient[]] => {
  const rest: Recipient[] = [...t.seated.filter(who => !told.includes(who)), t.outsider];
  return c.by.id !== t.adminId && ga[purpose][channel] ? [[...told, ADMIN], rest] : [told, [...rest, ADMIN]];
};

/** One row per kind for exactly the audience, naming the contributor; nobody else has a row about the contribution. */
const expectRows = async (c: Contribution, audience: Audience) => {
  for (const [purpose, people] of [[TO_MEMBERS, audience.members], [TO_ADMINS, audience.admins]] as const) {
    const [told, notTold] = split(c, purpose, people, 'inapp');
    for (const who of told) {
      const [row] = await toldInApp(who, c.since, purpose, [c.space.id, c.id]);
      expect(row.payload?.refs?.actors, `${purpose} to ${label(who)}`).toEqual([c.by.id]);
    }
    for (const who of notTold) expect(await rowsAbout(who, c.since, purpose, c.id), `${purpose} to ${label(who)}`).toEqual([]);
  }
};

/** One mail per kind for exactly the audience; nobody else has a mail of that kind about the contribution. */
const expectMails = async (c: Contribution, audience: Audience) => {
  for (const [purpose, people] of [[TO_MEMBERS, audience.members], [TO_ADMINS, audience.admins]] as const) {
    const [told, notTold] = split(c, purpose, people, 'email');
    for (const who of told) {
      await eventually(async () => (await mailsAbout(who, c, purpose)).length, 1, MAIL_WAIT_MS, 2_000);
      expectSubject((await mailsAbout(who, c, purpose))[0].subject, c, purpose);
    }
    for (const who of notTold) expect(await mailsAbout(who, c, purpose), `${purpose} to ${label(who)}`).toEqual([]);
  }
};

/**
 * Nobody was told about `silent` on either kind, in-app or by mail — read once `control` (sent after it by the same
 * person in the same space, with the notification on) has reached a member and an admin on both channels.
 */
const expectSilence = async (silent: Contribution, control: Contribution, member: Named, admin: Named) => {
  const everyone: Recipient[] = [...t.seated, ADMIN, t.outsider];
  await toldInApp(member, control.since, TO_MEMBERS, [control.space.id, control.id]);
  await toldInApp(admin, control.since, TO_ADMINS, [control.space.id, control.id]);
  for (const purpose of KINDS) {
    for (const who of everyone) expect(await rowsAbout(who, silent.since, purpose, silent.id), `${purpose} row to ${label(who)}`).toEqual([]);
  }
  await eventually(async () => (await mailsAbout(member, control, TO_MEMBERS)).length, 1, MAIL_WAIT_MS, 2_000);
  await eventually(async () => (await mailsAbout(admin, control, TO_ADMINS)).length, 1, MAIL_WAIT_MS, 2_000);
  for (const who of everyone) {
    const mails = (await mailsLike(who, silent.since, 'contribution created by')).filter(mail => mailText(mail).includes(silent.name));
    expect(mails, `mail to ${label(who)}`).toEqual([]);
  }
};

describe('Notifications - post', () => {
  describe('GA create space post', () => {
    let c: Contribution;
    let audience: Audience;
    beforeAll(async () => {
      c = await contribute(t.l0, ADMIN, GA);
      audience = { members: t.seated, admins: [t.l0Admin] };
    });

    test('GA create space post - GA(1), HA (2), HM(6) get notifications', async () => {
      await expectRows(c, audience);
    });

    test('GA create space post - the members and the admin are e-mailed, the contributor is not', async () => {
      await expectMails(c, audience);
    });
  });

  describe('HA create space post', () => {
    let c: Contribution;
    let audience: Audience;
    beforeAll(async () => {
      c = await contribute(t.l0, t.l0Admin.actor, t.l0Admin);
      audience = { members: others(t.seated, t.l0Admin), admins: [] };
    });

    test('HA create space post - GA(1), HA (1), HM(6) get notifications', async () => {
      await expectRows(c, audience);
    });

    test('HA create space post - the members are e-mailed, the contributor is not, as member or as admin', async () => {
      await expectMails(c, audience);
    });
  });

  describe('HA create subspace post', () => {
    let c: Contribution;
    let audience: Audience;
    beforeAll(async () => {
      // The contributor is the admin of the parent space; it is not a member of the subspace.
      c = await contribute(t.l1, t.l0Admin.actor, t.l0Admin);
      audience = { members: [t.l1Admin, t.l1Member, t.l2Admin, t.l2Member, t.witness], admins: [t.l1Admin] };
    });

    test('HA create subspace post - GA(1), HA (1), CA(1), CM(3),  get notifications', async () => {
      await expectRows(c, audience);
    });

    test('HA create subspace post - the subspace members and its admin are e-mailed, the people of the parent space only are not', async () => {
      await expectMails(c, audience);
    });
  });

  describe('OM create subsubspace post', () => {
    let c: Contribution;
    let audience: Audience;
    beforeAll(async () => {
      c = await contribute(t.l2, t.l2Member.actor, t.l2Member);
      audience = { members: [t.l2Admin, t.witness], admins: [t.l2Admin] };
    });

    // The admins of the spaces above are not told as admins (NTF-12).
    test('OM create subsubspace post - HA(2), CA(1), OA(2), OM(4), get notifications', async () => {
      await expectRows(c, audience);
    });

    test('OM create subsubspace post - the sub-subspace members and its admin are e-mailed, the admins of the spaces above are not', async () => {
      await expectMails(c, audience);
    });
  });

  describe('all roles with notifications disabled', () => {
    let c: Contribution;
    let muted: Named[];
    let audience: Audience;
    beforeAll(async () => {
      muted = others(t.seated, t.witness);
      await switchRows(muted, KINDS, false);
      c = await contribute(t.l2, t.l2Admin.actor, t.l2Admin);
      // The witness, a member whose row is on, proves the contribution was delivered.
      audience = { members: [t.witness], admins: [] };
    });

    afterAll(async () => {
      await switchRows(muted, KINDS, true);
    });

    test('OA create subsubspace post - 0 notifications - all roles with notifications disabled', async () => {
      await expectRows(c, audience);
    });

    test('OA create subsubspace post - no e-mail to anyone with notifications disabled', async () => {
      await expectMails(c, audience);
    });
  });
});

describe('070 contribution notify switch', () => {
  /** A contribution of the platform admin on the top-level space tells its seven members and its one other admin. */
  const asToday = (): Audience => ({ members: t.seated, admins: [t.l0Admin] });

  test('sendNotification false suppresses the member AND the admin contribution notification — the admin channel is suppressed by design, not drift', async () => {
    const silent = await contribute(t.l0, ADMIN, GA, false);
    const control = await contribute(t.l0, ADMIN, GA, true);
    await expectSilence(silent, control, t.l0Member, t.l0Admin);
  });

  describe('sendNotification true', () => {
    let c: Contribution;
    beforeAll(async () => {
      c = await contribute(t.l0, ADMIN, GA, true);
    });

    test('sendNotification true notifies exactly as today — same recipients, same content as the omitted-flag path', async () => {
      await expectRows(c, asToday());
    });

    test('sendNotification true — the same e-mails as the omitted-flag path', async () => {
      await expectMails(c, asToday());
    });
  });

  describe('sendNotification omitted', () => {
    let c: Contribution;
    beforeAll(async () => {
      c = await contribute(t.l0, ADMIN, GA);
    });

    test('omitting sendNotification on the flag-aware mutation still notifies everyone — the wire default stays notify, pinned independently of the untouched legacy helper', async () => {
      await expectRows(c, asToday());
    });

    test('omitting sendNotification — the members and the admin are e-mailed', async () => {
      await expectMails(c, asToday());
    });
  });

  test('the activity log entry for the contribution is written even though sendNotification is false', async () => {
    const silent = await contribute(t.l0, ADMIN, GA, false);
    await vi.waitFor(
      async () => {
        const { error, entries } = await getSpaceActivity(t.l0.id, ADMIN, [ActivityType.PostCreated]);
        expect(error).toBeUndefined();
        expect(entries.filter(entry => refsOf(entry).includes(silent.id))).toHaveLength(1);
      },
      { timeout: 30_000, interval: 500 }
    );
  });

  test('US2-AS2: sendNotification true on a DRAFT callout still notifies nobody — the publication rule outranks the switch', async () => {
    const draftCallout = await postCollection(t.l0, false);
    const silent = await contribute(t.l0, ADMIN, GA, true, draftCallout);
    const control = await contribute(t.l0, ADMIN, GA, true);
    await expectSilence(silent, control, t.l0Member, t.l0Admin);
  });

  describe('US2-AS3: a recipient opt-out', () => {
    let c: Contribution;
    let audience: Audience;
    beforeAll(async () => {
      await switchRows([t.l2Member], KINDS, false);
      c = await contribute(t.l0, ADMIN, GA, true);
      audience = { members: others(t.seated, t.l2Member), admins: [t.l0Admin] };
    });

    afterAll(async () => {
      await switchRows([t.l2Member], KINDS, true);
    });

    test('US2-AS3: sendNotification true never overrides a recipient opt-out — the opted-out member gets nothing, everyone else is notified as today', async () => {
      await expectRows(c, audience);
    });

    test('US2-AS3: sendNotification true — no e-mail to the opted-out member, everyone else is e-mailed as today', async () => {
      await expectMails(c, audience);
    });
  });

  /**
   * NTF-12: the admin notification goes to the admins AND the leads of the exact space. No legacy case names a lead,
   * so this one is added: a member who is lead but not admin of L0. The admin's row and mail and the lead's
   * member notification are control cases: a red lead case means "the lead was left out", not "nothing was delivered".
   */
  describe('HM create space post - a lead of the space who is not its admin', () => {
    let c: Contribution;
    let lead: Named;
    beforeAll(async () => {
      lead = await named('Hublead');
      await seat(lead, [t.l0], ['lead']);
      await switchRows([lead], KINDS, true);
      c = await contribute(t.l0, t.l0Member.actor, t.l0Member);
    });

    test('control: the admin of the space gets the admin notification, in-app and by e-mail', async () => {
      await toldInApp(t.l0Admin, c.since, TO_ADMINS, [c.space.id, c.id]);
      await eventually(async () => (await mailsAbout(t.l0Admin, c, TO_ADMINS)).length, 1, MAIL_WAIT_MS, 2_000);
    });

    // PHOENIX DEFECT (seen 2026-12-10 on develop 8483734): a lead who is not admin of the space gets no
    // `space_admin_collaboration_callout_contribution_created` notification, in-app or by e-mail, while the admin of
    // the same space gets both and the lead gets the member notification. Expected by NTF-12: admins and leads.
    // Server: contributionRecipients("admin") in internal/kind/notification_content.go. Register: PHX-116.
    test.skip('NTF-12: the lead gets the admin notification in-app, once', async () => {
      const [row] = await toldInApp(lead, c.since, TO_ADMINS, [c.space.id, c.id]);
      expect(row.payload?.refs?.actors).toEqual([c.by.id]);
    });

    // PHOENIX DEFECT (seen 2026-12-10 on develop 8483734): a lead who is not admin of the space gets no
    // `space_admin_collaboration_callout_contribution_created` notification, in-app or by e-mail, while the admin of
    // the same space gets both and the lead gets the member notification. Expected by NTF-12: admins and leads.
    // Server: contributionRecipients("admin") in internal/kind/notification_content.go. Register: PHX-116.
    test.skip('NTF-12: the lead gets the admin notification by e-mail, once', async () => {
      await eventually(async () => (await mailsAbout(lead, c, TO_ADMINS)).length, 1, MAIL_WAIT_MS, 2_000);
      expectSubject((await mailsAbout(lead, c, TO_ADMINS))[0].subject, c, TO_ADMINS);
    });

    test('the lead is told as a member too (control: the lead is reachable on both channels)', async () => {
      await toldInApp(lead, c.since, TO_MEMBERS, [c.space.id, c.id]);
      await eventually(async () => (await mailsAbout(lead, c, TO_MEMBERS)).length, 1, MAIL_WAIT_MS, 2_000);
    });
  });

  test('FR-006: sendNotification false suppresses a WHITEBOARD contribution too — the gate is uniform across contribution types, not Post-only', async () => {
    const boards = (
      await createCallout(
        t.l0.id,
        { displayName: title('Boards'), responseKind: PostKind.DOCUMENT, responsePolicy: { allowed_document_types: ['excalidraw'] }, publish: true },
        ADMIN
      )
    ).id;
    const board = async (notify: boolean): Promise<Contribution> => {
      const since = mark();
      const name = title('Board');
      const created = await createDocumentPost(boards, name, 'excalidraw', ADMIN, { publish: true, notify });
      return { id: created.id, name, space: t.l0, since, what: 'whiteboard', by: GA };
    };
    const silent = await board(false);
    const control = await board(true);
    await expectSilence(silent, control, t.l0Member, t.l0Admin);
  });
});
