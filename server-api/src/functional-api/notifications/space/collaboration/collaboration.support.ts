/**
 * The world of the collaboration notification specs of this directory (callouts, callout comments, post
 * contributions, post comments): a space with a subspace and a sub-subspace, and throwaway people on each level.
 *
 *   L0 ─ L1 ─ L2
 *
 *   l0Admin    admin of L0 (member of L0 only)                — legacy "HA"
 *   l0Member   member of L0 only                              — legacy "HM"
 *   l1Admin    member of L0, admin of L1                      — legacy "CA"
 *   l1Member   member of L0 and L1                            — legacy "CM"
 *   l2Admin    member of L0 and L1, admin of L2               — legacy "OA"
 *   l2Member   member of L0, L1 and L2                        — legacy "OM"
 *   witness    member of all three, never muted: the recipient whose row proves an event was delivered when every
 *              role holder above has the row switched off
 *   outsider   a registered user who is in none of the spaces
 *
 * The platform admin persona (legacy "GA") creates the three spaces, which makes it admin, lead and member of each
 * (read 2026-12-10 on develop 8483734), so it is a recipient like any other member. It is a shared persona: its
 * settings are read (`adminChannels`), never written, and it is expected to be told on exactly the channels it has on.
 *
 * Phoenix model: a legacy callout is a post in a space, a contribution is a post under that post, comments are the
 * post's Matrix room (callout/phoenix-posts.helpers.ts).
 */
import { matrixRoomId, readPost, TestUser, TestUserManager, type GraphqlActor } from '@alkemio/tests-lib';
import { clientFor } from '../../../communications/conversations/conversation.request.params';
import { newSpace, seat, uid, type SpaceRef } from '../../../journey/conversion/move.support';
import { readNotificationPrefs } from '../../../push-notifications/push-notifications.request.params';
import { messageUuid, setPrefs, type Recipient } from '../../notification.helpers';
import { named, type Named } from '../../_support/observed';

export const ADMIN = TestUser.GLOBAL_ADMIN;

export type Tree = {
  l0: SpaceRef;
  l1: SpaceRef;
  l2: SpaceRef;
  l0Admin: Named;
  l0Member: Named;
  l1Admin: Named;
  l1Member: Named;
  l2Admin: Named;
  l2Member: Named;
  witness: Named;
  outsider: Named;
  /** Everyone who holds a role somewhere in the tree. */
  seated: Named[];
  /** The id of the platform admin persona. */
  adminId: string;
};

export const buildTree = async (): Promise<Tree> => {
  const l0 = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId });
  const l1 = await newSpace({ parent: l0.id });
  const l2 = await newSpace({ parent: l1.id });
  const [l0Admin, l0Member, l1Admin, l1Member, l2Admin, l2Member, witness, outsider] = await Promise.all(
    ['Hubadmin', 'Hubmember', 'Subadmin', 'Submember', 'Subsubadmin', 'Subsubmember', 'Witness', 'Outsider'].map(named)
  );
  await seat(l0Admin, [l0], ['admin']);
  await seat(l0Member, [l0]);
  await seat(l1Admin, [l0, l1], ['admin']);
  await seat(l1Member, [l0, l1]);
  await seat(l2Admin, [l0, l1, l2], ['admin']);
  await seat(l2Member, [l0, l1, l2]);
  await seat(witness, [l0, l1, l2]);
  return {
    l0,
    l1,
    l2,
    l0Admin,
    l0Member,
    l1Admin,
    l1Member,
    l2Admin,
    l2Member,
    witness,
    outsider,
    seated: [l0Admin, l0Member, l1Admin, l1Member, l2Admin, l2Member, witness],
    adminId: await TestUserManager.id(ADMIN),
  };
};

/** Sets e-mail and in-app of the given purposes for each user (push is left as it is: it cannot be observed). */
export const switchRows = async (users: Named[], purposes: string[], on: boolean) => {
  const changes = Object.fromEntries(purposes.map(purpose => [purpose, on ? { email: true, inapp: true } : { email: false, inapp: false, push: false }]));
  for (const user of users) await setPrefs(user, changes);
};

export type Channels = { inapp: boolean; email: boolean };

/** The channels the platform admin persona has on for a purpose (read as itself; never written). */
export const adminChannels = async (adminId: string, purpose: string): Promise<Channels> => {
  const prefs = (await readNotificationPrefs(adminId, ADMIN)) as Record<string, Partial<Channels> | undefined>;
  return { inapp: prefs[purpose]?.inapp === true, email: prefs[purpose]?.email === true };
};

/**
 * Adds the platform admin persona to the people who must be told when it has the channel on, and to those who must
 * not be told when it has it off (NTF-06).
 */
export const withAdmin = (on: boolean, told: Recipient[], notTold: Recipient[]): [Recipient[], Recipient[]] =>
  on ? [[...told, ADMIN], notTold] : [told, [...notTold, ADMIN]];

/** A name for a recipient in an assertion message. */
export const label = (who: Recipient) => (typeof who === 'string' ? who : 'firstName' in who ? String(who.firstName) : who.email);

/** `all` without `except`. */
export const others = (all: Named[], ...except: Named[]) => all.filter(who => !except.includes(who));

/** A run-unique display name. */
export const title = (what: string) => `${what} ${uid('n')}`;

/** Posts a comment in the comment room of a post as `author`; returns the room and message ids that in-app refs carry. */
export const comment = async (postId: string, author: GraphqlActor, text: string): Promise<{ room: string; message: string }> => {
  const read = await readPost(postId, author);
  const room = read.data?.post?.room?.id;
  if (!room) throw new Error(`post ${postId} has no comment room its commenter can read: ${JSON.stringify(read.error)}`);
  const eventId = await clientFor(author).sendMessage(await matrixRoomId(room), text);
  return { room, message: messageUuid(eventId) };
};
