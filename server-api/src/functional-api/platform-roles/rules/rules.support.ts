/**
 * Shared by the rule specs of this folder (027 scenarios R1–R6, G1–G2, S1, F1–F3, I1, A17).
 *
 * Phoenix has one platform-role surface (seen 2026-12-08 on develop d455e66):
 *  - `setPlatformRoles(actor, roles)` writes the subject's exact set; `setPlatformRole(actor, role, held)` changes one
 *    holding. Each added or removed role is checked against that role's own privilege on the platform
 *    (PLATFORM_ROLES_ASSIGN for the ten Platform roles, FEATURE_ROLE_ASSIGN for the four Feature roles).
 *  - `viewer.platformRoles` / `viewer.platformPrivileges` is what somebody holds, read by that person.
 *  - the holder list is the admin actor listing `actors(filter: { types, platformRole, terms })`.
 *  - the audit trail is `auditEntries(subject)`, read by a Platform Audit Reader.
 *
 * Every user made here is a throwaway registration with a run-unique first name (the holder list is searched by it),
 * and whatever role one of them still holds is taken back after the file.
 */
import { afterAll, expect } from 'vitest';
import { errorCode, execute, PlatformRole, registerTestUser, setPlatformRoles, TestUser, UniqueIDGenerator, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';
import type { Person } from '../../_support/platform-users';

export const ADMIN = TestUser.GLOBAL_ADMIN;

export const FEATURE_ROLES: string[] = [
  PlatformRole.FEATURE_BETA_TESTER,
  PlatformRole.FEATURE_VIRTUAL_ASSISTANT,
  PlatformRole.FEATURE_ORGANIZATION_CREATOR,
  PlatformRole.FEATURE_VC_CAMPAIGN,
];
export const PLATFORM_FAMILY: string[] = Object.values(PlatformRole).filter(role => !FEATURE_ROLES.includes(role));

/**
 * Why nothing that needs a Platform Spaces Reader, or a marked service account, can run.
 * PHOENIX DEFECT (seen 2026-12-08 on develop d455e66): the marker is the setting `core.service_profile` with write
 * privilege SET_SERVICE_PROFILE, which a Roles Admin's `viewer.platformPrivileges` lists — but
 * `setSettings(<user>, "core", "service_profile", true)` answers FORBIDDEN to a fresh Roles Admin, to the platform
 * admin persona and to the user itself, and the new `setAttribute({entity, namespace: "core", name: "service_profile",
 * value: true})` answers UNAVAILABLE to a Roles Admin, a Settings Admin and the admin persona. The schema has no
 * mutation that creates a service actor. So `setPlatformRoles(<user>, ["spaces-reader"])` is VALIDATION for everybody.
 * (The server's own notes call the marker write "not built yet: WP-T2.1", specs/000-domain-model/extensibility.md D1.)
 * Issue: alkem-io/server-go#304 (filed 2026-12-16; still seen on develop efbd39c, the code of v1.4.0).
 */
export const NO_SERVICE_PROFILE = 'the service-profile marker cannot be written on Phoenix';

export type Subject = Person & { name: string };

const made = new Set<string>();

/** A new registered user with no platform role and a first name nobody else has. */
export const subject = async (prefix: string): Promise<Subject> => {
  const name = `Rule${UniqueIDGenerator.getID()}`.replace(/[^a-z0-9]/gi, '');
  const user = await registerTestUser({ prefix, name: { first: name, last: 'Subject' } });
  made.add(user.id);
  return { ...user, actor: { session: user.session }, name };
};

/** A new user holding exactly `roles`, given by the platform admin persona. */
export const holder = async (prefix: string, ...roles: string[]): Promise<Subject> => {
  const user = await subject(prefix);
  ok(await setPlatformRoles(user.id, roles, ADMIN), `give ${roles.join(', ')}`);
  return user;
};

// A role left on a throwaway user keeps its holder on every later role-change mail; take them all back.
afterAll(async () => {
  await Promise.all([...made].map(id => setPlatformRoles(id, [], ADMIN).catch(() => undefined)));
  made.clear();
}, 120_000);

/** Set-up steps: throws with the server's answer instead of letting a later assertion fail for the wrong reason. */
export const ok = <T>(res: GraphqlResult<T>, what: string): T => {
  if (res.error) throw new Error(`${what}: ${JSON.stringify(res.error)}`);
  return res.data as T;
};

const VIEWER = 'query RuleAccess { viewer { platformRoles platformPrivileges } }';
export type Access = { roles: string[]; privileges: string[] };

/** What the person holds on the platform, as the person reads it — a read, so it changes nothing. */
export const accessOf = async (actor: GraphqlActor): Promise<Access> => {
  const viewer = ok(await execute<any, any>(VIEWER as any, {}, actor), 'viewer').viewer;
  return { roles: [...viewer.platformRoles].sort(), privileges: [...viewer.platformPrivileges].sort() };
};
export const rolesOf = async (actor: GraphqlActor): Promise<string[]> => (await accessOf(actor)).roles;

const SET_ONE = 'mutation RuleSetOne($actor: UUID!, $role: String!, $held: Boolean!) { setPlatformRole(actor: $actor, role: $role, held: $held) }';
/** Adds (`held: true`) or removes one role and leaves the others as they are. */
export const setOneRole = (target: string, role: string, held: boolean, by: GraphqlActor) =>
  execute<any, any>(SET_ONE as any, { actor: target, role, held }, by);

const HOLDERS = `query RuleHolders($types: [String!], $role: String!, $terms: String) {
  actors(filter: { types: $types, platformRole: $role, terms: $terms }, first: 100) { edges { node { id } } }
}`;
/**
 * Whether `who` is on the holder list of `role`, read by `reader`. The list is narrowed to the holder's own name, so
 * the answer does not depend on how many holders other runs left behind.
 */
export const isListed = async (role: string, who: { id: string; name: string }, kind: 'user' | 'organization' = 'user', reader: GraphqlActor = ADMIN) => {
  const data = ok(await execute<any, any>(HOLDERS as any, { types: [kind], role, terms: who.name }, reader), `holders of ${role}`);
  return (data.actors.edges as { node: { id: string } }[]).some(edge => edge.node.id === who.id);
};

/** A refusal for want of the privilege: FORBIDDEN, or NOT_FOUND where the server hides what the caller may not touch (FC-D36). */
export const expectNotAllowed = (res: GraphqlResult<unknown>) =>
  expect(['FORBIDDEN', 'NOT_FOUND'], JSON.stringify(res.error ?? res.data)).toContain(errorCode(res));

const AUDIT = `query RuleAudit($subject: UUID!) {
  auditEntries(subject: $subject, first: 100) { edges { node { category action outcome initiatorRole subjectId payload initiator { id } } } }
}`;
export type AuditRow = { category: string; action: string; outcome: string | null; initiatorRole: string | null; subjectId: string | null; payload: any; initiator: { id: string } | null };

/** The audit records about `subjectId`, newest first, read by `reader` (a Platform Audit Reader). */
export const auditOf = async (subjectId: string, reader: GraphqlActor): Promise<AuditRow[]> =>
  (ok(await execute<any, any>(AUDIT as any, { subject: subjectId }, reader), 'audit entries').auditEntries.edges as { node: AuditRow }[]).map(edge => edge.node);

/**
 * 027 FR-018/FR-019: a refused assignment is recorded against its target, naming the rule that refused it. Used by
 * the skipped "the refusal is recorded" cases: exactly one more record, and it is a rejection.
 */
export const expectRefusalRecorded = async (subjectId: string, refusedAct: () => Promise<GraphqlResult<unknown>>) => {
  const reader = await holder('rule-auditor', PlatformRole.AUDIT_READER);
  const before = await auditOf(subjectId, reader.actor);
  expect(errorCode(await refusedAct()), 'the act itself must be refused').toBeTruthy();
  const after = await auditOf(subjectId, reader.actor);
  expect(after).toHaveLength(before.length + 1);
  expect(after[0]).toMatchObject({ category: 'platform_role_assignment', subjectId, outcome: expect.stringMatching(/reject|refus|denied/i) });
};
