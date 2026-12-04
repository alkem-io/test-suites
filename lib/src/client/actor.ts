import { TestUser } from '../scenario/test.user';
import { TestUserManager } from '../scenario/TestUserManager';
import { loginWithPassword, type Session } from './session';

/**
 * Who a lib call acts as. Phoenix authenticates every GraphQL request by the BFF session cookie, so every
 * actor resolves to a Cookie header (or none):
 *
 * - a `TestUser` persona — its session comes from `TestUserManager` (registered and signed in once);
 * - `{ session }` — a session the spec signed in itself (`loginWithPassword`), or a browser context's cookie;
 * - `{ email, password? }` — signed in on first use and cached for the rest of the process;
 * - `'anonymous'` — no cookie.
 */
export type GraphqlActor =
  | TestUser
  | { session: Session }
  | { cookieHeader: string }
  | { email: string; password?: string }
  | 'anonymous';

export const ANONYMOUS = 'anonymous' as const;

const sessionsByEmail = new Map<string, Promise<Session>>();

/** A cached session for an address; signs in on first use. */
export const sessionFor = (email: string, password?: string): Promise<Session> => {
  const key = email.toLowerCase();
  let session = sessionsByEmail.get(key);
  if (!session) {
    session = loginWithPassword(email, password);
    sessionsByEmail.set(key, session);
    session.catch(() => sessionsByEmail.delete(key));
  }
  return session;
};

/** Drops a cached session (after a logout, a password change or a revocation). */
export const forgetSession = (email: string): void => {
  sessionsByEmail.delete(email.toLowerCase());
};

const isPersona = (actor: GraphqlActor): actor is TestUser =>
  typeof actor === 'string' && actor !== ANONYMOUS;

export const resolveActorCookie = async (actor: GraphqlActor): Promise<string | undefined> => {
  if (actor === ANONYMOUS) return undefined;
  if (isPersona(actor)) return (await TestUserManager.session(actor)).cookieHeader;
  if ('session' in actor) return actor.session.cookieHeader;
  if ('cookieHeader' in actor) return actor.cookieHeader;
  return (await sessionFor(actor.email, actor.password)).cookieHeader;
};
