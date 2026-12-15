/**
 * A new reaction on a callout tells the callout's publisher and nobody else (notifications knowledge NTF-55, NTF-14,
 * NTF-15, NTF-02, NTF-03, NTF-05; legacy spec 041).
 *
 * The rule: a genuine new reaction gives the publisher one in-app notification each time; changing the emoji,
 * repeating the same reaction or removing it tells nobody, and the person who reacted is never told. The publisher
 * is whoever published the callout last. E-mail is off by default and, when on, is sent only for the first reaction
 * on that callout inside a quiet window; the later ones inside the window are dropped, not deferred, and the window
 * is per publisher and per callout. In-app is never held back by the window.
 *
 * Phoenix purpose: `space_collaboration_callout_reaction` — in-app row naming the space, the post and the reactor;
 * e-mail `<reactor> reacted <emoji> to your Post "<callout>" in <space>` (this file ties a mail to its reaction by
 * the callout's and the reactor's run-unique names, not by the wording). A callout is a post in a space, a reaction
 * is `react(post, emoji)` and `react(post, null)` removes it. The quiet window is the purpose's e-mail debounce
 * (`config.notificationKinds`, 300 s in the seed).
 *
 * The publisher is a throwaway admin of the space (the legacy file used the platform admin persona and rewrote its
 * settings; a shared persona's settings are never written here). Every case makes a callout of its own, so no window
 * and no row of one case can reach another. A case in which the publisher must NOT be told sends a second, genuine
 * reaction straight after and reads the silence only once that one has arrived.
 *
 * PHOENIX GAP, the two push cases and the push half of "all channels OFF": push cannot be observed — core posts
 * web-push to the subscription's endpoint itself, there is no queue to read (notification.helpers.ts).
 */
import { execute, PostEvent, react, setPostStatus, setSetting, unwrap, type GraphqlActor } from '@alkemio/tests-lib';
import { createCallout, must } from '../../callout/phoenix-posts.helpers';
import { seat, type SpaceRef } from '../../journey/conversion/move.support';
import { readNotificationPrefs } from '../../push-notifications/push-notifications.request.params';
import { mailText, setPrefs, type Recipient } from '../notification.helpers';
import { eventually, mailsLike, mark, MAIL_WAIT_MS, named, rowsAbout, toldInApp, type Mark, type Named } from '../_support/observed';
import { ADMIN, buildTree, label, title, type Tree } from '../space/collaboration/collaboration.support';

const REACTION = 'space_collaboration_callout_reaction';
const DESCRIPTION = 'the description of a callout made for the reaction notification cases';
const DEFAULTS = { email: false, inapp: true, push: true };

type Callout = { id: string; name: string; space: SpaceRef; since: Mark };
type KindInfo = { type: string; channels: string[]; defaults: Record<string, boolean>; email: { quiet: number } };

let t: Tree;
/** The publisher of every callout unless a case says otherwise: an admin of the top-level space. */
let publisher: Named;
/** Three members of the space who react. */
let a: Named;
let b: Named;
let c: Named;
/** Everyone who must never be told about a reaction on the publisher's callout. */
let bystanders: Recipient[];

beforeAll(async () => {
  t = await buildTree();
  publisher = t.l0Admin;
  [a, b, c] = [t.l0Member, t.witness, t.l1Member];
  bystanders = [...t.seated.filter(who => who !== publisher), ADMIN, t.outsider];
  // E-mail is off by default (FR-007): on, so that the e-mail cases have something to read.
  await setPrefs(publisher, { [REACTION]: { email: true, inapp: true, push: true } });
});

afterAll(async () => {
  if (publisher) await setPrefs(publisher, { [REACTION]: { email: true, inapp: true, push: true } });
});

/** A published callout in the top-level space, made (and so published) by `by` without announcing it. */
const calloutBy = async (by: GraphqlActor = publisher.actor): Promise<Callout> => {
  const since = mark();
  const name = title('Callout');
  const created = await createCallout(t.l0.id, { displayName: name, description: DESCRIPTION, publish: true, notify: false }, by);
  return { id: created.id, name, space: t.l0, since };
};

/** `who` sets their reaction on the callout (a new one, or a swap when they already have one). */
const reacts = async (callout: Callout, who: Named, emoji: string) => must(await react(callout.id, emoji, who.actor), `${who.firstName} reacts ${emoji}`).react;

/** `who` takes their reaction off the callout. */
const unreacts = async (callout: Callout, who: Named) => must(await react(callout.id, null, who.actor), `${who.firstName} removes the reaction`).react;

/** The rows of `who` about a reaction of `reactor` on the callout. */
const rowsOf = (who: Recipient, callout: Callout, reactor: Named) => rowsAbout(who, callout.since, REACTION, callout.space.id, callout.id, reactor.id);

/** Waits until `who` has exactly `count` rows about a reaction of `reactor` on the callout. */
const told = (who: Recipient, callout: Callout, reactor: Named, count = 1) =>
  toldInApp(who, callout.since, REACTION, [callout.space.id, callout.id, reactor.id], count);

/** The mails to `who` about a reaction on the callout, by `reactor` when given. */
const mailsOf = async (who: Recipient, callout: Callout, reactor?: Named) =>
  (await mailsLike(who, callout.since, callout.name)).filter(mail => mail.subject.includes(' reacted ') && (!reactor || mail.subject.includes(reactor.displayName)));

/** Waits until `who` has exactly `count` mails about a reaction of `reactor` on the callout. */
const mailed = async (who: Recipient, callout: Callout, reactor: Named, count = 1) => {
  await eventually(async () => (await mailsOf(who, callout, reactor)).length, count, MAIL_WAIT_MS, 2_000);
  return mailsOf(who, callout, reactor);
};

/** Nobody but the publisher has a row or a mail about any reaction on the callout. */
const expectNobodyElse = async (callout: Callout) => {
  for (const who of bystanders) {
    expect(await rowsAbout(who, callout.since, REACTION, callout.id), `row to ${label(who)}`).toEqual([]);
    expect(await mailsOf(who, callout), `mail to ${label(who)}`).toEqual([]);
  }
};

/** The registry entry of the reaction purpose. */
const kindInfo = async (): Promise<KindInfo> => {
  const kinds = unwrap(
    await execute<{ config: { notificationKinds: KindInfo[] } }>(
      'query ReactionKind { config { notificationKinds { type channels defaults email: debounce(channel: "email") { quiet } } } }',
      {},
      'anonymous'
    ),
    'notification kinds'
  ).config.notificationKinds.filter(kind => kind.type === REACTION);
  expect(kinds).toHaveLength(1);
  return kinds[0];
};

describe('Emission invariants (US1/US4)', () => {
  test('US1-AS1 — genuine new reaction notifies exactly the publisher in-app (single recipient)', async () => {
    const callout = await calloutBy();
    await reacts(callout, a, 'heart');

    const [row] = await told(publisher, callout, a);
    expect(row.payload?.refs?.actors).toEqual([a.id]);
    expect(await rowsAbout(publisher, callout.since, REACTION, callout.id)).toHaveLength(1);
    // The reactor, the other members and admins of the space, the platform admin and an outsider are not told.
    for (const who of bystanders) expect(await rowsAbout(who, callout.since, REACTION, callout.id), label(who)).toEqual([]);
  });

  test('US1-AS2 — swap (re-add with different emoji) does NOT produce a new notification (R-1)', async () => {
    const callout = await calloutBy();
    await reacts(callout, a, 'heart');
    await told(publisher, callout, a);

    const swapped = await reacts(callout, a, 'rocket');
    expect(swapped.reactions.myReactionEmoji).toBe('rocket');
    // Someone else's genuine reaction, sent after the swap, has arrived: a row for the swap would be there too.
    await reacts(callout, b, 'heart');
    await told(publisher, callout, b);
    expect(await rowsOf(publisher, callout, a)).toHaveLength(1);
  });

  test('US1-AS3 — idempotent re-add while reaction exists does NOT produce a new notification (R-1)', async () => {
    const callout = await calloutBy();
    await reacts(callout, a, 'heart');
    await told(publisher, callout, a);

    const repeated = await reacts(callout, a, 'heart');
    expect(repeated.reactions.total).toBe(1);
    await reacts(callout, b, 'rocket');
    await told(publisher, callout, b);
    expect(await rowsOf(publisher, callout, a)).toHaveLength(1);
  });

  test('US1-AS3 — remove does NOT produce a notification', async () => {
    const callout = await calloutBy();
    await reacts(callout, a, 'heart');
    await told(publisher, callout, a);

    const removed = await unreacts(callout, a);
    expect(removed.reactions.total).toBe(0);
    await reacts(callout, b, 'rocket');
    await told(publisher, callout, b);
    expect(await rowsOf(publisher, callout, a)).toHaveLength(1);
    expect(await rowsAbout(publisher, callout.since, REACTION, callout.id)).toHaveLength(2);
  });

  test('Edge case — remove then re-add is a genuine new reaction and DOES notify (spec Edge Cases)', async () => {
    const callout = await calloutBy();
    await reacts(callout, a, 'heart');
    await told(publisher, callout, a);
    await unreacts(callout, a);

    await reacts(callout, a, 'heart');
    const rows = await told(publisher, callout, a, 2);
    expect(new Set(rows.map(row => row.id)).size).toBe(2);
  });

  test('US1-AS4 — self-reaction (publisher reacts to own callout) produces zero notifications', async () => {
    const callout = await calloutBy();
    const own = await reacts(callout, publisher, 'bullseye');
    expect(own.reactions.myReactionEmoji).toBe('bullseye');

    // A member's reaction, sent after the publisher's own, has reached the publisher on both channels.
    await reacts(callout, a, 'heart');
    await told(publisher, callout, a);
    await mailed(publisher, callout, a);
    expect(await rowsOf(publisher, callout, publisher)).toEqual([]);
    expect(await rowsAbout(publisher, callout.since, REACTION, callout.id)).toHaveLength(1);
    expect(await mailsOf(publisher, callout)).toHaveLength(1);
    await expectNobodyElse(callout);
  });

  test('US1-AS5 — N distinct reactors produce N separate in-app rows (no aggregation in v1)', async () => {
    const callout = await calloutBy();
    await reacts(callout, a, 'heart');
    await reacts(callout, b, 'rocket');
    await reacts(callout, c, 'light-bulb');

    for (const reactor of [a, b, c]) {
      const [row] = await told(publisher, callout, reactor);
      expect(row.payload?.refs?.actors).toEqual([reactor.id]);
    }
    expect(await rowsAbout(publisher, callout.since, REACTION, callout.id)).toHaveLength(3);
  });
});

// PHOENIX GAP: push cannot be observed from the harness. Legacy counted publishes on the RabbitMQ push queue; Phoenix
// has no such queue, core posts web-push straight to the endpoint of the subscription (notification.helpers.ts;
// server docs/events-notifications-search.md, "Intake" step 6 and the delivery worker).
// Re-checked 2026-12-14 on develop 3f4861a: still open; `PushSubscription` is still id, transport, status, userAgent
// (notifications.graphql) and the schema has no count of pushes sent.
describe('Push emission (US1, FR-012)', () => {
  test.skip('genuine new reaction publishes exactly one push per active subscription of the publisher', () => {});
  test.skip('swap does NOT publish a push (R-1 invariant holds for push channel)', () => {});
});

describe('Settings gating (US2)', () => {
  /** A second admin of the space with every channel on, for the case in which the publisher has none. */
  let other: Named;
  beforeAll(async () => {
    other = await named('Otherpublisher');
    await seat(other, [t.l0], ['admin']);
    await setPrefs(other, { [REACTION]: { email: true, inapp: true, push: true } });
  });

  afterEach(async () => {
    await setPrefs(publisher, { [REACTION]: { email: true, inapp: true, push: true } });
  });

  // Legacy "globalAdmin" is the publisher; here a throwaway admin of the space, whose e-mail was switched on in the
  // beforeAll of this file as the legacy beforeAll did for the persona.
  test('US2-AS1 — defaults for globalAdmin: email ON (set in beforeAll), inApp ON, push ON', async () => {
    const prefs = await readNotificationPrefs(publisher.id, publisher.actor);
    expect(prefs[REACTION]).toEqual({ email: true, inapp: true, push: true });
  });

  test('US2-AS1 — FR-007 default triple for an unmodified user: email OFF, inApp ON, push ON', async () => {
    const fresh = await named('Unmodified');
    const prefs = await readNotificationPrefs(fresh.id, fresh.actor);
    expect(prefs[REACTION]).toEqual(DEFAULTS);

    const kind = await kindInfo();
    expect([...kind.channels].sort()).toEqual(['email', 'inapp', 'push']);
    expect(kind.defaults).toEqual(DEFAULTS);
  });

  test('US2-AS2 — inApp OFF: genuine reaction creates no in-app row for publisher', async () => {
    await setPrefs(publisher, { [REACTION]: { email: true, inapp: false, push: true } });
    const callout = await calloutBy();
    await reacts(callout, a, 'light-bulb');

    // The e-mail of the same reaction has arrived (in-app off takes away in-app only, NTF-02): the row would be there.
    await mailed(publisher, callout, a);
    expect(await rowsAbout(publisher, callout.since, REACTION, callout.id)).toEqual([]);
  });

  test('US2-AS3 — email ON: genuine reaction sends email to publisher', async () => {
    const callout = await calloutBy();
    await reacts(callout, a, 'check-mark');

    const [mail] = await mailed(publisher, callout, a);
    expect(mail.subject).toContain(callout.name);
    expect(await mailsOf(publisher, callout)).toHaveLength(1);
    await expectNobodyElse(callout);
  });

  // The push channel is switched off with the others but cannot be read (see the header).
  test('US2-AS5 — all channels OFF: genuine reaction produces nothing anywhere, and the reaction itself succeeds', async () => {
    await setPrefs(publisher, { [REACTION]: { email: false, inapp: false, push: false } });
    const callout = await calloutBy();
    const reacted = await reacts(callout, a, 'rocket');
    expect(reacted.reactions.total).toBe(1);
    expect(reacted.reactions.myReactionEmoji).toBe('rocket');

    // The publisher has no channel left that could prove delivery, so the same member then reacts on a callout of
    // another publisher who has every channel on: once that one has arrived on both channels, a row or a mail for
    // the first reaction would be there too.
    const control = await calloutBy(other.actor);
    await reacts(control, a, 'heart');
    await told(other, control, a);
    await mailed(other, control, a);
    expect(await rowsAbout(publisher, callout.since, REACTION, callout.id)).toEqual([]);
    expect(await mailsOf(publisher, callout)).toEqual([]);
    await expectNobodyElse(callout);
  });

  /**
   * NTF-05: an account whose stored choices predate the reaction row reads the row at its default and is notified by
   * it. On Phoenix a user's choices are one JSON setting, so "predates the row" is a stored value without the key.
   */
  test('US2-AS4 — defend-on-read: settings query heals gracefully for existing user', async () => {
    const existing = await named('Predating');
    await seat(existing, [t.l0], ['admin']);
    const stored = { ...(await readNotificationPrefs(existing.id, existing.actor)) };
    delete stored[REACTION];
    const written = await setSetting(existing.id, 'core', 'notification_prefs', stored, existing.actor);
    expect(written.error).toBeUndefined();

    const prefs = await readNotificationPrefs(existing.id, existing.actor);
    expect(prefs[REACTION]).toEqual(DEFAULTS);

    // Delivery uses the same default: in-app on.
    const callout = await calloutBy(existing.actor);
    await reacts(callout, a, 'heart');
    await told(existing, callout, a);
  });
});

describe('Volume control — email suppression (US3)', () => {
  test('US3-AS1 — N reactions within the suppression window yield exactly ONE email', async () => {
    const callout = await calloutBy();
    await reacts(callout, a, 'heart');
    const [leading] = await mailed(publisher, callout, a);
    expect(leading.subject).toContain(a.displayName);
    expect(leading.subject).toContain(callout.name);
    expect(mailText(leading)).not.toContain(DESCRIPTION);

    await reacts(callout, b, 'rocket');
    await reacts(callout, c, 'light-bulb');
    // Both later reactions were delivered in-app …
    await told(publisher, callout, b);
    await told(publisher, callout, c);
    // … and the mail of a reaction on another callout, sent after them, has arrived: theirs would be there too.
    const later = await calloutBy();
    await reacts(later, a, 'heart');
    await mailed(publisher, later, a);
    expect(await mailsOf(publisher, callout)).toHaveLength(1);
  });

  /**
   * The window cannot be shortened from a spec (it is the purpose's registry value), so this case lasts as long as
   * the window: 300 s in the seed. It does not sleep through it: every 25 s a member removes and re-adds their
   * reaction — each time a genuine new reaction, proven by its in-app row — until one of them is mailed. That mail must
   * not come before the window is over and must come once it is.
   *
   * Two members take the rounds in turn, so that a mail can be tied to the reaction that caused it: the subject names
   * the reactor, and a mail that reaches the sink only after the next round has begun names the other member. It is
   * then not taken for the mail of that next round, and it makes a third mail on the callout, which fails the case.
   * Within one member's mails, the cause is their last reaction sent before the sink received the mail.
   */
  test(
    'US3-AS2 — after the window elapses, a new reaction produces a new leading email',
    async () => {
      const quietMs = (await kindInfo()).email.quiet * 1_000;
      expect(quietMs).toBeGreaterThan(0);
      const callout = await calloutBy();
      const opened = Date.now();
      await reacts(callout, a, 'heart');
      await mailed(publisher, callout, a);

      // The window opens when the first reaction is taken in, a moment after `opened`, and a later reaction is
      // judged when it is taken in, a moment after it was sent: allow for those two moments.
      const SLACK_MS = 5_000;
      const probes = [b, c].map(who => ({ who, sent: [] as number[] }));
      let renewedAfter: number | undefined;
      for (let round = 0; renewedAfter === undefined && Date.now() < opened + quietMs + 60_000; round++) {
        const { who, sent } = probes[round % probes.length];
        await unreacts(callout, who);
        sent.push(Date.now());
        await reacts(callout, who, 'rocket');
        await told(publisher, callout, who, sent.length);
        const mails = await vi
          .waitFor(
            async () => {
              const found = await mailsOf(publisher, callout, who);
              expect(found).toHaveLength(1);
              return found;
            },
            { timeout: 25_000, interval: 2_500 }
          )
          .catch(() => undefined);
        if (!mails) continue;
        // A second of margin, as for a mark: the mail sink stamps on receipt.
        const cause = sent.filter(at => at - 1_000 <= mails[0].receivedMs).pop();
        expect(cause, `the mail about ${who.firstName} came after a reaction of ${who.firstName}`).toBeDefined();
        renewedAfter = (cause as number) - opened;
      }

      expect(renewedAfter, 'a reaction after the window was mailed').toBeDefined();
      expect(renewedAfter as number, 'no reaction inside the window was mailed').toBeGreaterThanOrEqual(quietMs - SLACK_MS);
      expect(await mailsOf(publisher, callout)).toHaveLength(2);
    },
    600_000
  );

  test('US3-AS3 — per-callout key isolation: two callouts in-window each produce exactly one email', async () => {
    const first = await calloutBy();
    const second = await calloutBy();
    await reacts(first, a, 'heart');
    await mailed(publisher, first, a);

    await reacts(second, b, 'rocket');
    await mailed(publisher, second, b);
    expect(await mailsOf(publisher, first)).toHaveLength(1);
    expect(await mailsOf(publisher, second)).toHaveLength(1);
  });

  test('US3-AS7 — in-app rows are NOT suppressed during a burst (one row per genuine reaction)', async () => {
    const callout = await calloutBy();
    await reacts(callout, a, 'heart');
    await reacts(callout, b, 'rocket');

    await told(publisher, callout, a);
    await told(publisher, callout, b);
    expect(await rowsAbout(publisher, callout.since, REACTION, callout.id)).toHaveLength(2);
  });
});

describe('Publisher-resolution chain (US4/FR-002)', () => {
  test('US4-AS1 — republish by another admin switches the recipient to the new publisher', async () => {
    const republisher = await named('Republisher');
    await seat(republisher, [t.l0], ['admin']);
    const callout = await calloutBy();
    must(await setPostStatus(callout.id, PostEvent.UNPUBLISH, republisher.actor, false), 'unpublish');
    must(await setPostStatus(callout.id, PostEvent.PUBLISH, republisher.actor, false), 'republish');

    await reacts(callout, a, 'heart');
    const [row] = await told(republisher, callout, a);
    expect(row.payload?.refs?.actors).toEqual([a.id]);
    expect(await rowsAbout(publisher, callout.since, REACTION, callout.id)).toEqual([]);
  });

  // PHOENIX GAP: a spec cannot make the notification pipeline unreachable. The reaction writes an outbox fact in its
  // own transaction and the notification is resolved from it later (server internal/app/post_poll.go `React`,
  // docs/events-notifications-search.md "Intake"); the legacy case did not fault the pipeline either, it only
  // asserted that a reaction succeeds, which 'US2-AS5' above asserts with every channel off.
  // Re-checked 2026-12-14 on develop 3f4861a: still open; the schema and `ops` (internal/app/ops.go) give no way to
  // stop or fault the notification intake from a spec.
  test.skip('US4-AS4 — reaction mutation succeeds even if notification infrastructure is unreachable (fire-and-forget)', () => {});
});

/**
 * Legacy R-2 guarded the RabbitMQ consumer of the notifications service against endless redelivery. Phoenix has no
 * such consumer; what is left of the case is its happy path: the reaction is consumed and mailed, once.
 */
describe('Bounded redelivery (R-2 mitigation)', () => {
  test('R-2 — happy-path consumption: a genuine reaction is received by the notifications service (email arrives)', async () => {
    const callout = await calloutBy();
    await reacts(callout, a, 'check-mark');
    await mailed(publisher, callout, a);

    // The mail of a reaction on another callout, sent after it, has arrived: a second copy would be there too.
    const later = await calloutBy();
    await reacts(later, a, 'heart');
    await mailed(publisher, later, a);
    expect(await mailsOf(publisher, callout)).toHaveLength(1);
    expect(await rowsAbout(publisher, callout.since, REACTION, callout.id)).toHaveLength(1);
  });
});
