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
  platformRoles: string[];
};

/**
 * Platform roles each persona needs (legacy global roles mapped onto Phoenix's platform roles).
 * `admin@alkem.io` is seeded by Phoenix with roles-admin, operations-admin, users-admin and settings-admin.
 */
const PERSONA_PLATFORM_ROLES: Partial<Record<TestUser, string[]>> = {
  [TestUser.GLOBAL_LICENSE_ADMIN]: ['license-manager'],
  [TestUser.GLOBAL_SUPPORT_ADMIN]: ['support'],
  [TestUser.GLOBAL_BETA_TESTER]: ['feature-beta-tester'],
};

/** Personas whose account gets the harness plan (they create spaces, packs or VCs). */
const PLAN_HOLDERS = new Set<TestUser>([TestUser.GLOBAL_ADMIN, TestUser.SPACE_ADMIN, TestUser.QA_USER]);

export const personaEmail = (persona: TestUser): string =>
  persona === TestUser.GLOBAL_ADMIN ? testConfig.adminEmail : `${persona}@${testConfig.personaEmailDomain}`;

const personaName = (persona: TestUser) => {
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
  private static readonly users = new Map<TestUser, Promise<PersonaUser>>();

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
    let user = this.users.get(persona);
    if (!user) {
      user = this.provision(persona);
      this.users.set(persona, user);
      user.catch(() => this.users.delete(persona));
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

  private static async signIn(persona: TestUser): Promise<Session> {
    const email = personaEmail(persona);
    if (persona !== TestUser.GLOBAL_ADMIN) {
      const state = await ensureVerifiedIdentity(email, personaName(persona));
      if (state !== 'existing') LogManager.getLogger().info(`[personas] ${email}: ${state}`);
    }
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
      unwrap(
        await setPlatformRoles(viewer.id, platformRoles, TestUser.GLOBAL_ADMIN),
        `platform roles of ${persona}`,
      );
    }
    if (PLAN_HOLDERS.has(persona)) await grantHarnessAccountPlan(viewer.account.id);
    return {
      persona,
      email: session.email,
      id: viewer.id,
      accountId: viewer.account.id,
      displayName: viewer.actor.about?.displayName ?? '',
      platformRoles,
    };
  }
}

export { TestUser };
