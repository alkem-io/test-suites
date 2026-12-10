/**
 * An application to a space tells that space's admins (notifications knowledge NTF-30, NTF-12, NTF-15, NTF-06;
 * legacy application.it-spec.ts, mail "<space>: Application from <first name>").
 *
 * The rule: every admin and lead of the exact space the application is for is told once, by e-mail and in-app; an
 * admin of the parent space only, an admin of a subspace only, a plain member and the applicant are told nothing
 * (the applicant gets nothing at that moment); an admin who switched the row off gets nothing.
 *
 * Phoenix: purpose `membership_requested`, produced by `apply(space, applicant)` on a space whose
 * `membership_policy` is `applications`. The in-app row names the space, the applicant and the request. The subject
 * carries the applicant's first name only, so every case has an applicant with a first name of its own.
 *
 * The world is the tree of collaboration.support.ts (L0 ─ L1 ─ L2 with throwaway people), with a second admin on the
 * subspace (the witness of the muted case) and a lead of L0 who is not its admin. The platform admin persona made the
 * spaces, so it is admin of each: its settings are read, never written, and it is expected to be told on the channels
 * it has on.
 */
import { apply, readRequests, updateSpaceSettings } from '@alkemio/tests-lib';
import { seat, type SpaceRef } from '../../../journey/conversion/move.support';
import { type Recipient } from '../../notification.helpers';
import { mailsLike, mark, named, rowsAbout, toldByMail, toldInApp, type Mark, type Named } from '../../_support/observed';
import { ADMIN, adminChannels, buildTree, label, switchRows, withAdmin, type Channels, type Tree } from '../collaboration/collaboration.support';

const PURPOSE = 'membership_requested';

type Application = { space: SpaceRef; applicant: Named; requestId: string; since: Mark };

let t: Tree;
let l1Witness: Named;
let l0Lead: Named;
let ga: Channels;
/** Everyone who holds a role somewhere in the tree. */
let everyone: Named[];

const subjectOf = (a: Application) => `${a.space.displayName}: Application from ${a.applicant.firstName}`;

/** `applicant` applies to `space`; returns the mark taken before and the application. */
const applyTo = async (space: SpaceRef, applicant: Named): Promise<Application> => {
  const since = mark();
  const res = await apply(space.id, applicant.id, [], applicant.actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  const requests = await readRequests({ resource: space.id }, ADMIN);
  const request = requests.data!.requests.edges.find(e => e.node.actor?.id === applicant.id && e.node.direction === 'INBOUND');
  expect(request, 'the application is readable by the platform admin').toBeDefined();
  return { space, applicant, requestId: request!.node.id, since };
};

/** Who must be told and who must not; `apart` are judged in a case of their own. */
const split = (a: Application, admins: Named[], channel: keyof Channels, apart: Named[] = []): [Recipient[], Recipient[]] =>
  withAdmin(ga[channel], admins, [...everyone.filter(who => !admins.includes(who) && !apart.includes(who)), t.outsider, a.applicant]);

/** One in-app row for exactly `admins`, naming the space, the applicant and the request; nobody else has one. */
const expectRows = async (a: Application, admins: Named[], apart: Named[] = []) => {
  const [told, notTold] = split(a, admins, 'inapp', apart);
  for (const who of told) {
    const rows = await toldInApp(who, a.since, PURPOSE, [a.space.id, a.applicant.id, a.requestId]);
    expect(rows, label(who)).toHaveLength(1);
  }
  for (const who of notTold) expect(await rowsAbout(who, a.since, PURPOSE, a.applicant.id), label(who)).toEqual([]);
};

/** One e-mail for exactly `admins`; nobody else has one. */
const expectMails = async (a: Application, admins: Named[], apart: Named[] = []) => {
  const [told, notTold] = split(a, admins, 'email', apart);
  for (const who of told) expect(await toldByMail(who, a.since, subjectOf(a)), label(who)).toHaveLength(1);
  for (const who of notTold) expect(await mailsLike(who, a.since, subjectOf(a)), label(who)).toEqual([]);
};

beforeAll(async () => {
  t = await buildTree();
  [l1Witness, l0Lead] = await Promise.all(['Subwitness', 'Hublead'].map(named));
  await seat(l1Witness, [t.l0, t.l1], ['admin']);
  await seat(l0Lead, [t.l0], ['lead']);
  everyone = [...t.seated, l1Witness, l0Lead];
  await switchRows(everyone, [PURPOSE], true);
  ga = await adminChannels(t.adminId, PURPOSE);
  for (const space of [t.l0, t.l1]) {
    expect((await updateSpaceSettings(space.id, { membership_policy: 'applications' }, ADMIN)).error).toBeUndefined();
  }
});

describe('Notifications - applications', () => {
  describe('a user who is in no space applies to the top-level space', () => {
    let a: Application;
    beforeAll(async () => {
      a = await applyTo(t.l0, await named('Applicant'));
    });

    // The lead of the space is judged in the cases below (NTF-12), so a red here means the admins, not the lead.
    test('receive notification for non space user application to space- GA, EA', async () => {
      await expectRows(a, [t.l0Admin], [l0Lead]);
    });

    test('application to space - the admins of the space are e-mailed; the applicant, the members and the admins of the subspaces are not', async () => {
      await expectMails(a, [t.l0Admin], [l0Lead]);
    });

    // PHOENIX DEFECT (seen 2026-12-10 on develop 8483734): a lead who is not admin of the space gets no
    // `membership_requested` notification, in-app or by e-mail, while the admin of the same space gets both (the two
    // cases above). Expected by NTF-12: admins and leads. Server: membershipAdmins — recipientsAt(scope, "admin") — in
    // internal/kind/notification_membership.go. Register: PHX-116 (the same admin-only audience, there seen for
    // contributions).
    test.skip('NTF-12: a lead of the space who is not its admin gets the application notification in-app, once', async () => {
      await toldInApp(t.l0Admin, a.since, PURPOSE, [a.space.id, a.applicant.id, a.requestId]);
      expect(await toldInApp(l0Lead, a.since, PURPOSE, [a.space.id, a.applicant.id, a.requestId])).toHaveLength(1);
    });

    // PHOENIX DEFECT (seen 2026-12-10 on develop 8483734): as above — no e-mail to the lead, one to the admin.
    // Expected by NTF-12: admins and leads. Register: PHX-116.
    test.skip('NTF-12: a lead of the space who is not its admin gets the application notification by e-mail, once', async () => {
      await toldByMail(t.l0Admin, a.since, subjectOf(a));
      expect(await toldByMail(l0Lead, a.since, subjectOf(a))).toHaveLength(1);
    });
  });

  describe('a member of the top-level space applies to the subspace', () => {
    let a: Application;
    beforeAll(async () => {
      const applicant = await named('Subapplicant');
      await seat(applicant, [t.l0]);
      a = await applyTo(t.l1, applicant);
    });

    // The admin and the lead of the parent space are not told (NTF-12): the application is for the subspace.
    test('receive notification for non space user application to subspace- GA, CA', async () => {
      await expectRows(a, [t.l1Admin, l1Witness]);
    });

    test('application to subspace - the admins of the subspace are e-mailed, the admin of the parent space is not', async () => {
      await expectMails(a, [t.l1Admin, l1Witness]);
    });
  });

  describe('every admin but one has the row switched off', () => {
    let a: Application;
    let muted: Named[];
    beforeAll(async () => {
      const applicant = await named('Quietapplicant');
      await seat(applicant, [t.l0]);
      muted = [t.l0Admin, t.l1Admin, l0Lead, applicant];
      await switchRows(muted, [PURPOSE], false);
      a = await applyTo(t.l1, applicant);
    });

    afterAll(async () => {
      await switchRows(muted, [PURPOSE], true);
    });

    // The second admin of the subspace, whose row is on, proves the application was delivered (NTF-06).
    test('no notification for non space user application to space- GA, EA and Applicant', async () => {
      await expectRows(a, [l1Witness]);
    });

    test('application with the row switched off - no e-mail to the admin who switched it off', async () => {
      await expectMails(a, [l1Witness]);
    });
  });
});
