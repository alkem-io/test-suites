/**
 * A whiteboard contribution to a published callout tells the members of that exact space and, as a notification of
 * its own, its admins — the same rule as a post contribution (notifications knowledge NTF-46, NTF-11, NTF-12,
 * NTF-15, NTF-06; post-contribution.it-spec.ts has the notify switch, the draft callout and the lead cases).
 *
 * The rule: every member of the space is told (the member notification) and every admin of the space is told (the
 * admin notification), each once and each except the person who contributed; an admin or member of the parent space
 * only is told neither, and neither is a recipient who switched the row off.
 *
 * Phoenix purposes: `response_received` (members; e-mail
 * `<space>: New whiteboard contribution created by <first name>, have a look!`) and
 * `space_admin_collaboration_callout_contribution_created` (admins; the same subject without ", have a look!").
 * Both in-app rows name the space, the contributor and the contribution. A whiteboard contribution is a document
 * post (`excalidraw`) under the post of a callout that collects whiteboards.
 *
 * The subject does not name the contribution, so a mail is tied to its contribution by the contribution's name in the
 * body.
 */
import { PostKind, type GraphqlActor } from '@alkemio/tests-lib';
import { createCallout, createDocumentPost } from '../../../callout/phoenix-posts.helpers';
import { type SpaceRef } from '../../../journey/conversion/move.support';
import { mailText, type Recipient } from '../../notification.helpers';
import { eventually, mailsLike, mark, MAIL_WAIT_MS, rowsAbout, toldInApp, type Mark, type Named } from '../../_support/observed';
import { ADMIN, adminChannels, buildTree, label, others, switchRows, title, type Channels, type Tree } from './collaboration.support';

const TO_MEMBERS = 'response_received';
const TO_ADMINS = 'space_admin_collaboration_callout_contribution_created';
const KINDS = [TO_MEMBERS, TO_ADMINS];
const HAVE_A_LOOK = ', have a look!';

type Contributor = { id: string; firstName?: string };
type Whiteboard = { id: string; name: string; space: SpaceRef; since: Mark; by: Contributor };
type Audience = { members: Named[]; admins: Named[] };

let t: Tree;
/** The platform admin persona made the spaces: it is member and admin of each, told on the channels it has on. */
let ga: Record<string, Channels>;
let GA: Contributor;
const collection: Record<string, string> = {};

beforeAll(async () => {
  t = await buildTree();
  await switchRows(t.seated, KINDS, true);
  ga = { [TO_MEMBERS]: await adminChannels(t.adminId, TO_MEMBERS), [TO_ADMINS]: await adminChannels(t.adminId, TO_ADMINS) };
  GA = { id: t.adminId };
  // A published callout that collects whiteboards on every level, made without announcing it.
  for (const space of [t.l0, t.l1, t.l2]) {
    collection[space.id] = (
      await createCallout(
        space.id,
        { displayName: title('Boards'), responseKind: PostKind.DOCUMENT, responsePolicy: { allowed_document_types: ['excalidraw'] }, publish: true },
        ADMIN
      )
    ).id;
  }
});

/** `actor` adds a whiteboard to the collection of `space`, leaving the notify switch at its default. */
const contribute = async (space: SpaceRef, actor: GraphqlActor, by: Contributor): Promise<Whiteboard> => {
  const since = mark();
  const name = title('Board');
  const created = await createDocumentPost(collection[space.id], name, 'excalidraw', actor, { publish: true });
  return { id: created.id, name, space, since, by };
};

const subjectStart = (w: Whiteboard) => `${w.space.displayName}: New whiteboard contribution created by `;

/** The mails to `who` about this whiteboard on one kind's template. */
const mailsAbout = async (who: Recipient, w: Whiteboard, purpose: string) =>
  (await mailsLike(who, w.since, subjectStart(w)))
    .filter(mail => mailText(mail).includes(w.name))
    .filter(mail => mail.subject.endsWith(HAVE_A_LOOK) === (purpose === TO_MEMBERS));

/** The subject of a kind's mail; the contributor's first name is checked when this file knows it. */
const expectSubject = (subject: string, w: Whiteboard, purpose: string) => {
  const fixed = subjectStart(w);
  const tail = purpose === TO_MEMBERS ? HAVE_A_LOOK : '';
  if (w.by.firstName) expect(subject).toBe(`${fixed}${w.by.firstName}${tail}`);
  else expect(subject.startsWith(fixed) && subject.endsWith(tail) && subject.length > fixed.length + tail.length, subject).toBe(true);
};

/** Who must be told of a kind, and who must not: the platform admin persona is told when it has the channel on. */
const split = (w: Whiteboard, purpose: string, told: Named[], channel: keyof Channels): [Recipient[], Recipient[]] => {
  const rest: Recipient[] = [...t.seated.filter(who => !told.includes(who)), t.outsider];
  return w.by.id !== t.adminId && ga[purpose][channel] ? [[...told, ADMIN], rest] : [told, [...rest, ADMIN]];
};

/** One row per kind for exactly the audience, naming the contributor; nobody else has a row about the whiteboard. */
const expectRows = async (w: Whiteboard, audience: Audience) => {
  for (const [purpose, people] of [[TO_MEMBERS, audience.members], [TO_ADMINS, audience.admins]] as const) {
    const [told, notTold] = split(w, purpose, people, 'inapp');
    for (const who of told) {
      const [row] = await toldInApp(who, w.since, purpose, [w.space.id, w.id]);
      expect(row.payload?.refs?.actors, `${purpose} to ${label(who)}`).toEqual([w.by.id]);
    }
    for (const who of notTold) expect(await rowsAbout(who, w.since, purpose, w.id), `${purpose} to ${label(who)}`).toEqual([]);
  }
};

/** One mail per kind for exactly the audience; nobody else has a mail of that kind about the whiteboard. */
const expectMails = async (w: Whiteboard, audience: Audience) => {
  for (const [purpose, people] of [[TO_MEMBERS, audience.members], [TO_ADMINS, audience.admins]] as const) {
    const [told, notTold] = split(w, purpose, people, 'email');
    for (const who of told) {
      await eventually(async () => (await mailsAbout(who, w, purpose)).length, 1, MAIL_WAIT_MS, 2_000);
      expectSubject((await mailsAbout(who, w, purpose))[0].subject, w, purpose);
    }
    for (const who of notTold) expect(await mailsAbout(who, w, purpose), `${purpose} to ${label(who)}`).toEqual([]);
  }
};

describe('Notifications - whiteboard', () => {
  describe('GA create space whiteboard', () => {
    let w: Whiteboard;
    let audience: Audience;
    beforeAll(async () => {
      w = await contribute(t.l0, ADMIN, GA);
      audience = { members: t.seated, admins: [t.l0Admin] };
    });

    test('GA create space whiteboard - GA(1), HA (2), HM(6) get notifications', async () => {
      await expectRows(w, audience);
    });

    test('GA create space whiteboard - the members and the admin are e-mailed, the contributor is not', async () => {
      await expectMails(w, audience);
    });
  });

  describe('HA create space whiteboard', () => {
    let w: Whiteboard;
    let audience: Audience;
    beforeAll(async () => {
      w = await contribute(t.l0, t.l0Admin.actor, t.l0Admin);
      audience = { members: others(t.seated, t.l0Admin), admins: [] };
    });

    test('HA create space whiteboard - GA(1), HA (1), HM(6) get notifications', async () => {
      await expectRows(w, audience);
    });

    test('HA create space whiteboard - the members are e-mailed, the contributor is not, as member or as admin', async () => {
      await expectMails(w, audience);
    });
  });

  describe('HA create subspace whiteboard', () => {
    let w: Whiteboard;
    let audience: Audience;
    beforeAll(async () => {
      // The contributor is the admin of the parent space; it is not a member of the subspace.
      w = await contribute(t.l1, t.l0Admin.actor, t.l0Admin);
      audience = { members: [t.l1Admin, t.l1Member, t.l2Admin, t.l2Member, t.witness], admins: [t.l1Admin] };
    });

    test('HA create subspace whiteboard - GA(1), HA (1), CA(1), CM(3),  get notifications', async () => {
      await expectRows(w, audience);
    });

    test('HA create subspace whiteboard - the subspace members and its admin are e-mailed, the people of the parent space only are not', async () => {
      await expectMails(w, audience);
    });
  });

  describe('OM create subsubspace whiteboard', () => {
    let w: Whiteboard;
    let audience: Audience;
    beforeAll(async () => {
      w = await contribute(t.l2, t.l2Member.actor, t.l2Member);
      audience = { members: [t.l2Admin, t.witness], admins: [t.l2Admin] };
    });

    // The admins of the spaces above are not told as admins (NTF-12).
    test('OM create subsubspace whiteboard - HA(2), CA(1), OA(2), OM(4), get notifications', async () => {
      await expectRows(w, audience);
    });

    test('OM create subsubspace whiteboard - the sub-subspace members and its admin are e-mailed, the admins of the spaces above are not', async () => {
      await expectMails(w, audience);
    });
  });

  describe('all roles with notifications disabled', () => {
    let w: Whiteboard;
    let muted: Named[];
    let audience: Audience;
    beforeAll(async () => {
      muted = others(t.seated, t.witness);
      await switchRows(muted, KINDS, false);
      // A member contributes, not the admin of the legacy title: the admin, with both rows off, is then left out for
      // its settings alone — as contributor it would be left out anyway (NTF-15), whatever the server made of them.
      w = await contribute(t.l2, t.l2Member.actor, t.l2Member);
      // The witness, a member whose row is on, proves the contribution was delivered.
      audience = { members: [t.witness], admins: [] };
    });

    afterAll(async () => {
      await switchRows(muted, KINDS, true);
    });

    test('OA create subsubspace whiteboard - 0 notifications - all roles with notifications disabled', async () => {
      await expectRows(w, audience);
    });

    test('OA create subsubspace whiteboard - no e-mail to anyone with notifications disabled', async () => {
      await expectMails(w, audience);
    });
  });
});
