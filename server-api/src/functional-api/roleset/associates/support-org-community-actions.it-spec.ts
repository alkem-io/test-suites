/**
 * The audit trail of changes to an organisation's people (legacy 090: actions A-01 … A-12).
 *
 * The legacy rule: every community action Platform Support takes in an organisation leaves one audit row attributed
 * to Support, and the same action by the organisation's own admin leaves none — the trail exists to show what an
 * outside role did.
 *
 * Phoenix (develop 78226a9) records by action, not by who acted: every change of somebody's roles in an organisation
 * writes one row in the category `organization_administration` (action `set_roles`, the subject, the initiator, what
 * was granted and removed), whoever made it. Support may only invite (support-org-community-scope.it-spec.ts): its
 * invitation and the acceptance of it are recorded (PRODUCT RULING P21, server-go#171), while an organisation admin's
 * invitations and plain acceptances are not. Rows are read by an Audit Reader.
 */
import { errorCode, invite, PlatformRole, readAuditEntries, RequestEvent, respondToRequest, setRoles } from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';
import { newOrganization, personIn, rolesOn, type Org } from '../_support/organizations';

const CATEGORY = 'organization_administration';

type Row = { action: string; outcome: string | null; initiator: string | undefined; initiatorRole: string | null; subject: string | null; correlationId: string | null; payload: any };

describe('Audit trail of an organisation\'s people', () => {
  let org: Org;
  let reader: Person;

  const rowsAbout = async (subject: string): Promise<Row[]> => {
    const res = await readAuditEntries({ subject, category: CATEGORY }, reader.actor);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    return res.data!.auditEntries.edges
      .map(e => e.node)
      .filter(n => (n.payload as any)?.resource === org.id)
      .map(n => ({ action: n.action, outcome: n.outcome ?? null, initiator: (n.initiator as any)?.id, initiatorRole: n.initiatorRole ?? null, subject: (n as any).subjectId ?? null, correlationId: n.correlationId ?? null, payload: n.payload }));
  };

  beforeAll(async () => {
    org = await newOrganization();
    reader = await platformUser('supact-audit', PlatformRole.AUDIT_READER);
  });

  // A-05
  test('a promotion, a demotion and a removal each write exactly one row, naming who did it, to whom, and what changed', async () => {
    const user = await personIn(org, 'supact-member');
    const start = (await rowsAbout(user.id)).length;

    expect((await setRoles(org.id, user.id, ['associate', 'admin'], org.admin.actor)).error).toBeUndefined();
    const afterPromotion = await rowsAbout(user.id);
    expect(afterPromotion).toHaveLength(start + 1);

    expect((await setRoles(org.id, user.id, ['associate'], org.admin.actor)).error).toBeUndefined();
    const afterDemotion = await rowsAbout(user.id);
    expect(afterDemotion).toHaveLength(start + 2);

    expect((await setRoles(org.id, user.id, [], org.admin.actor)).error).toBeUndefined();
    const afterRemoval = await rowsAbout(user.id);
    expect(afterRemoval).toHaveLength(start + 3);

    for (const row of afterRemoval) {
      expect(row).toMatchObject({ action: 'set_roles', outcome: 'committed', initiator: org.admin.id, subject: user.id });
      expect(row.payload.actor).toBe(user.id);
    }
    const changes = afterRemoval.map(r => `+${[...r.payload.granted].sort().join()} -${[...r.payload.removed, ...r.payload.revoked].sort().join()}`).sort();
    expect(changes).toContain('+admin -');
    expect(changes.some(c => c.startsWith('+ -') && c.includes('admin'))).toBe(true);
    expect(changes.some(c => c.startsWith('+ -') && c.includes('associate'))).toBe(true);
  });

  // A-08: a refused change is not recorded as if it had happened.
  test('a refused change writes no row: the last owner cannot be removed', async () => {
    const owner = await personIn(org, 'supact-owner', ['associate', 'owner']);
    const before = await rowsAbout(owner.id);

    expect(errorCode(await setRoles(org.id, owner.id, ['associate'], org.admin.actor))).toBe('ORGANIZATION_OWNER_REQUIRED');
    expect(await rolesOn(org.id, owner.id, org.admin.actor)).toEqual(['associate', 'owner']);
    expect(await rowsAbout(owner.id)).toHaveLength(before.length);
  });

  test('a change by somebody without the right writes no row', async () => {
    const user = await personIn(org, 'supact-target');
    const outsider = await plainUser('supact-outsider');
    const before = (await rowsAbout(user.id)).length;

    expect(['FORBIDDEN', 'NOT_FOUND']).toContain(errorCode(await setRoles(org.id, user.id, ['associate', 'admin'], outsider.actor)));
    expect(await rowsAbout(user.id)).toHaveLength(before);
  });

  test('writing the roles somebody already has writes no further row', async () => {
    const user = await personIn(org, 'supact-same', ['associate', 'admin']);
    const before = (await rowsAbout(user.id)).length;
    expect(before).toBeGreaterThan(0);

    expect((await setRoles(org.id, user.id, ['associate', 'admin'], org.admin.actor)).error).toBeUndefined();
    expect(await rowsAbout(user.id)).toHaveLength(before);
  });

  test('the rows are for the Audit Reader: a plain user and the organisation admin are given none', async () => {
    const user = await personIn(org, 'supact-private', ['associate', 'admin']);
    expect((await rowsAbout(user.id)).length).toBeGreaterThan(0);

    for (const actor of [org.admin.actor, user.actor]) {
      const res = await readAuditEntries({ subject: user.id, category: CATEGORY }, actor);
      expect(!!res.error || res.data!.auditEntries.edges.length === 0).toBe(true);
    }
  });

  // P21: Support's invitation and its acceptance are recorded, attributed to Support (server-go#171).
  test('an invitation by Platform Support, and its acceptance, are in the trail and attributed to Support', async () => {
    const support = await platformUser('supact-support', PlatformRole.SUPPORT);
    const user = await plainUser('supact-invitee');
    const sent = (await invite(org.id, { actors: [user.id] }, support.actor)).data!.invite[0];
    expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, user.actor)).error).toBeUndefined();

    const rows = await rowsAbout(user.id);
    expect(rows.map(r => r.action).sort()).toEqual(['accept_membership_invitation', 'send_membership_invitation']);
    expect(rows.every(r => r.initiator === support.id)).toBe(true);
    expect(rows.every(r => r.initiatorRole === 'platform_support')).toBe(true);
    expect(rows.every(r => r.correlationId === sent.request!.id)).toBe(true);
  });
});
