/**
 * The service-profile marker (027: S1; A21, FR-002).
 *
 * An account marked as a service profile is the only kind that may hold Platform Spaces Reader (rule 3). Only a
 * Platform Roles Admin sets or clears the marker; every change is recorded. Nothing reads the marker back for an
 * ordinary caller, so it is observed through the one thing it controls: Spaces Reader is given to a marked account
 * and refused to an unmarked one.
 *
 * FIXED DEFECT (server-go#304, closed 2026-12-21): the scenario was switched on 2026-12-23 and passes on server-go
 * v1.6.0. What was seen on 2026-12-08 on develop d455e66, kept as the record:
 * the marker is the setting `core.service_profile` (write privilege SET_SERVICE_PROFILE, which a Roles Admin's
 * `viewer.platformPrivileges` lists), but nobody can write it.
 *   setSettings(<user>, "core", "service_profile", true)                       → FORBIDDEN for a fresh Roles Admin,
 *                                                                                 the admin persona and the user itself
 *   setAttribute({entity: <user>, namespace: "core", name: "service_profile",  → UNAVAILABLE for a Roles Admin, a
 *                 value: true})  (new in d455e66)                                 Settings Admin and the admin persona
 *   setPlatformRoles(<user>, ["spaces-reader"])                                → VALIDATION, before and after
 * The server's own notes call the marker write "not built yet: WP-T2.1" (specs/000-domain-model/extensibility.md D1).
 * Issue: alkem-io/server-go#304 (filed 2026-12-16; still seen on develop efbd39c, the code of v1.4.0).
 * The thirteen negatives cannot run either: each needs a target whose marker IS set, to show that the refused call
 * left it set — without that control "refused" and "nobody can" are the same answer.
 */
import { errorCode, PhoenixErrorCode, PlatformRole, setPlatformRoles, setSetting, type GraphqlActor } from '@alkemio/tests-lib';
import { ADMIN, auditOf, expectNotAllowed, holder, ok, PLATFORM_FAMILY, FEATURE_ROLES, subject, type Subject } from './rules.support';

const { ROLES_ADMIN, SPACES_READER, AUDIT_READER } = PlatformRole;
const OTHER_ROLES = [...PLATFORM_FAMILY, ...FEATURE_ROLES].filter(role => role !== ROLES_ADMIN);

const mark = (target: Subject, value: boolean, by: GraphqlActor) => setSetting(target.id, 'core', 'service_profile', value, by);

describe('S1.marker-owned-by-roles-admin', () => {
  let rolesAdmin: Subject;
  /** Marked for the whole block; every negative tries to clear it. */
  let marked: Subject;

  /** Gives and takes back Spaces Reader; the grant's answer IS the marker. */
  const spacesReaderGrant = async (target: Subject) => {
    const res = await setPlatformRoles(target.id, [SPACES_READER], rolesAdmin.actor);
    if (!res.error) ok(await setPlatformRoles(target.id, [], rolesAdmin.actor), 'take Spaces Reader back');
    return res;
  };

  beforeAll(async () => {
    rolesAdmin = await holder('s1-roles-admin', ROLES_ADMIN);
    marked = await subject('s1-marked');
    ok(await mark(marked, true, rolesAdmin.actor), 'mark the target');
  }, 120_000);

  test('positive: Roles Admin sets then clears the marker; a cleared account can no longer be granted Spaces Reader', async () => {
    const fresh = await subject('s1-fresh');
    expect(errorCode(await spacesReaderGrant(fresh))).toBe(PhoenixErrorCode.VALIDATION);

    expect((await mark(fresh, true, rolesAdmin.actor)).error).toBeUndefined();
    expect((await spacesReaderGrant(fresh)).error).toBeUndefined();

    expect((await mark(fresh, false, rolesAdmin.actor)).error).toBeUndefined();
    expect(errorCode(await spacesReaderGrant(fresh))).toBe(PhoenixErrorCode.VALIDATION);
  });

  test('positive: each marker change is recorded against the target', async () => {
    const fresh = await subject('s1-recorded');
    const auditor = await holder('s1-auditor', AUDIT_READER);
    const before = await auditOf(fresh.id, auditor.actor);

    ok(await mark(fresh, true, rolesAdmin.actor), 'set');
    const afterSet = await auditOf(fresh.id, auditor.actor);
    expect(afterSet).toHaveLength(before.length + 1);
    expect(afterSet[0]).toMatchObject({ subjectId: fresh.id, initiator: { id: rolesAdmin.id } });
    expect(JSON.stringify(afterSet[0])).toContain('service_profile');

    ok(await mark(fresh, false, rolesAdmin.actor), 'clear');
    const afterClear = await auditOf(fresh.id, auditor.actor);
    expect(afterClear).toHaveLength(before.length + 2);
    expect(afterClear[0]).toMatchObject({ subjectId: fresh.id, initiator: { id: rolesAdmin.id } });
  });

  test.each(OTHER_ROLES)('negative: %s is denied at updateUser and the marker stays set', async role => {
    // A Spaces Reader is itself a marked account; every other role goes to a plain throwaway user.
    const caller = await subject('s1-other');
    if (role === SPACES_READER) ok(await mark(caller, true, rolesAdmin.actor), 'mark the caller');
    ok(await setPlatformRoles(caller.id, [role], ADMIN), `give ${role}`);

    const refused = await mark(marked, false, caller.actor);
    const stillMarked = await spacesReaderGrant(marked);
    // The marker moved: put it back so the next role starts from "set".
    if (stillMarked.error) ok(await mark(marked, true, rolesAdmin.actor), 're-mark');

    expectNotAllowed(refused);
    expect(stillMarked.error).toBeUndefined();
  });
});
