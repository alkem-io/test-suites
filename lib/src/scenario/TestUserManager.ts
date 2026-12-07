import { testConfig } from '../config/config';
import { loginWithPassword, type Session } from '../client/session';
import { execute, unwrap } from '../client/graphql';
import { ViewerDocument } from '../generated/graphql';
import { ensureVerifiedIdentity } from '../identity/kratos';
import { grantHarnessAccountPlan } from '../harness/db';
import { setPlatformRoles } from '../domain/membership';
import { LogManager } from '../utils/LogManager';
import { TestUser } from './test.user';

export type PersonaUser = {
  persona: TestUser;
  email: string;
  /** The user's actor id (= user id). */
  id: string;
  accountId: string;
  displayName: string;
  /** The user's URL handle (legacy nameID): the profile is at `/user/<handle>`. */
  handle: string;
  /** Legacy name of `handle` (the user's nameID), kept so the walks read as before. */
  nameId: string;
  platformRoles: string[];
};

/** Legacy persona keys (`TestUserManager.users.spaceAdmin`), kept so specs read naturally. */
export const PERSONA_KEYS = {
  globalAdmin: TestUser.GLOBAL_ADMIN,
  globalLicenseAdmin: TestUser.GLOBAL_LICENSE_ADMIN,
  globalSupportAdmin: TestUser.GLOBAL_SUPPORT_ADMIN,
  spaceAdmin: TestUser.SPACE_ADMIN,
  spaceMember: TestUser.SPACE_MEMBER,
  subspaceAdmin: TestUser.SUBSPACE_ADMIN,
  subspaceMember: TestUser.SUBSPACE_MEMBER,
  subsubspaceAdmin: TestUser.SUBSUBSPACE_ADMIN,
  subsubspaceMember: TestUser.SUBSUBSPACE_MEMBER,
  nonSpaceMember: TestUser.NON_SPACE_MEMBER,
  qaUser: TestUser.QA_USER,
  betaTester: TestUser.GLOBAL_BETA_TESTER,
  organizationAdmin: TestUser.ORGANIZATION_ADMIN,
} as const;
export type PersonaKey = keyof typeof PERSONA_KEYS;

/**
 * Platform roles each persona needs (legacy global roles mapped onto Phoenix's platform roles).
 * `admin@alkem.io` is seeded by Phoenix with roles-admin, operations-admin, users-admin and settings-admin.
 */
const PERSONA_PLATFORM_ROLES: Partial<Record<TestUser, string[]>> = {
  // The legacy global admin held every platform power; Phoenix splits it into roles. The admin persona gets the
  // content, resource, licence and support roles on top of the four it is seeded with (audit-reader is exclusive,
  // spaces-reader needs a service profile).
  [TestUser.GLOBAL_ADMIN]: ['content-full-access', 'resource-admin', 'license-manager', 'support'],
  [TestUser.GLOBAL_LICENSE_ADMIN]: ['license-manager'],
  [TestUser.GLOBAL_SUPPORT_ADMIN]: ['support'],
  [TestUser.GLOBAL_BETA_TESTER]: ['feature-beta-tester'],
};

/** Personas whose account gets the harness plan (they create spaces, packs or VCs). */
const PLAN_HOLDERS = new Set<TestUser>([TestUser.GLOBAL_ADMIN, TestUser.SPACE_ADMIN, TestUser.QA_USER]);

export const personaEmail = (persona: TestUser): string =>
  persona === TestUser.GLOBAL_ADMIN ? testConfig.adminEmail : `${persona}@${testConfig.personaEmailDomain}`;

/** The display name core derives at registration ("<first> <last>"), e.g. "space admin". */
/**
 * Phoenix refuses an actor setting its own platform roles, and on a fresh stack the admin is the only roles-admin.
 * The harness therefore keeps a deputy identity that the admin makes roles-admin; the deputy then sets the admin's
 * own extra roles.
 */
const DEPUTY_EMAIL = () => `harness.roles-deputy@${testConfig.personaEmailDomain}`;

const personaName = (persona: TestUser) => {
  if (persona === TestUser.GLOBAL_ADMIN) return { first: 'admin', last: 'alkemio' };
  const [first, ...rest] = persona.split('.');
  return { first, last: rest.join(' ') || 'persona' };
};

/**
 * The shared harness personas. On first use a persona is registered in Kratos and verified (when it does not
 * exist yet), signed in, its platform roles are set, and — for the personas that create content — its account gets
 * the harness plan. Everything is cached per process. Never mutate a persona's profile or settings in a spec;
 * register a throwaway user instead (`registerTestUser`).
 */
export class TestUserManager {
  private static readonly sessions = new Map<TestUser, Promise<Session>>();
  private static readonly provisioned = new Map<TestUser, Promise<PersonaUser>>();

  /**
   * Every persona by its legacy key. `email` is known at import (specs build their persona fixtures at module
   * load); `id`, `accountId`, `displayName` and `handle` are filled in when the persona is provisioned (`ensure()`,
   * `user()`, or any scenario that uses it) and are empty strings before that.
   */
  static readonly users: Record<PersonaKey, PersonaUser> = Object.fromEntries(
    Object.entries(PERSONA_KEYS).map(([key, persona]) => [
      key,
      { persona, email: personaEmail(persona), id: '', accountId: '', displayName: '', handle: '', nameId: '', platformRoles: [] },
    ]),
  ) as unknown as Record<PersonaKey, PersonaUser>;

  private static entry(persona: TestUser): PersonaUser {
    const key = (Object.keys(PERSONA_KEYS) as PersonaKey[]).find(k => PERSONA_KEYS[k] === persona) as PersonaKey;
    return this.users[key];
  }

  static email(persona: TestUser): string {
    return personaEmail(persona);
  }

  static session(persona: TestUser): Promise<Session> {
    let session = this.sessions.get(persona);
    if (!session) {
      session = this.signIn(persona);
      this.sessions.set(persona, session);
      session.catch(() => this.sessions.delete(persona));
    }
    return session;
  }

  /** The persona's user record (id, account, platform roles), provisioning it on first use. */
  static user(persona: TestUser): Promise<PersonaUser> {
    let user = this.provisioned.get(persona);
    if (!user) {
      user = this.provision(persona).then(provisioned => Object.assign(this.entry(persona), provisioned));
      this.provisioned.set(persona, user);
      user.catch(() => this.provisioned.delete(persona));
    }
    return user;
  }

  static async id(persona: TestUser): Promise<string> {
    return (await this.user(persona)).id;
  }

  /** Provisions every persona (or the given ones) up front — e.g. in a global setup. */
  static async ensure(personas: TestUser[] = Object.values(TestUser)): Promise<PersonaUser[]> {
    // The admin first: it sets the others' platform roles.
    await this.user(TestUser.GLOBAL_ADMIN);
    return Promise.all(personas.map(p => this.user(p)));
  }

  /** Forgets a persona's session (after a logout or a revocation test); the next call signs in again. */
  static forgetSession(persona: TestUser): void {
    this.sessions.delete(persona);
  }

  private static deputySession?: Promise<{ session: Session }>;

  /** The roles-admin deputy (see DEPUTY_EMAIL), registered and promoted by the admin on first use. */
  private static deputy(): Promise<{ session: Session }> {
    if (!this.deputySession) {
      this.deputySession = (async () => {
        const email = DEPUTY_EMAIL();
        await ensureVerifiedIdentity(email, { first: 'harness', last: 'deputy' });
        const session = await loginWithPassword(email);
        const viewer = unwrap(await execute(ViewerDocument, {}, { session }), 'viewer of the deputy').viewer;
        if (!viewer.platformRoles.includes('roles-admin')) {
          unwrap(await setPlatformRoles(viewer.id, ['roles-admin'], TestUser.GLOBAL_ADMIN), 'promote the deputy');
        }
        return { session };
      })();
      this.deputySession.catch(() => (this.deputySession = undefined));
    }
    return this.deputySession;
  }

  private static async signIn(persona: TestUser): Promise<Session> {
    const email = personaEmail(persona);
    // The admin too: Phoenix seeds its user, but a fresh Kratos database has no identity for it.
    const state = await ensureVerifiedIdentity(email, personaName(persona));
    if (state !== 'existing') LogManager.getLogger().info(`[personas] ${email}: ${state}`);
    return loginWithPassword(email);
  }

  private static async provision(persona: TestUser): Promise<PersonaUser> {
    const session = await this.session(persona);
    const viewer = unwrap(await execute(ViewerDocument, {}, { session }), `viewer of ${persona}`).viewer;
    if (!viewer.actor || !viewer.account) {
      throw new Error(`persona ${persona}: signed in but core has no user/account for it`);
    }
    let platformRoles = viewer.platformRoles;
    const wanted = PERSONA_PLATFORM_ROLES[persona];
    if (wanted && wanted.some(r => !platformRoles.includes(r))) {
      platformRoles = [...new Set([...platformRoles, ...wanted])];
      const granter = persona === TestUser.GLOBAL_ADMIN ? await this.deputy() : TestUser.GLOBAL_ADMIN;
      unwrap(await setPlatformRoles(viewer.id, platformRoles, granter), `platform roles of ${persona}`);
    }
    if (PLAN_HOLDERS.has(persona)) await grantHarnessAccountPlan(viewer.account.id);
    return {
      persona,
      email: session.email,
      id: viewer.id,
      accountId: viewer.account.id,
      displayName: viewer.actor.about?.displayName ?? '',
      handle: 'handle' in viewer.actor ? (viewer.actor.handle ?? '') : '',
      nameId: 'handle' in viewer.actor ? (viewer.actor.handle ?? '') : '',
      platformRoles,
    };
  }
}

export { TestUser };
