import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest';
import {
  findMyOrganizationId,
  getOrganization,
  getOrganizationSettings,
  type OrganizationDetails,
  setOrganizationSettings,
  updateOrganization,
} from '../src/operations';

/**
 * Organisation rules from docs/qa/server-rebuild/knowledge/contributor-management.md (@691b83ec):
 * only the rows whose status is "proven" — CM-32, CM-34, CM-35, CM-36, CM-38, CM-39, CM-40, CM-42.
 * Disputed, unknown-why and untested rows (CM-33, CM-37, CM-41, CM-43, CM-44) are left out on purpose.
 *
 * State of dev on 2026-12-02: most of these rules cannot be exercised yet.
 *   - `test.skip`  = the operation exists but is broken on dev; the reference is a row of the
 *                    dev-vs-acc walk issue sheet (dev-vs-acc-walk-issues.xlsx). Bodies are written
 *                    from the schema and have NOT been seen green; expect small fixes on un-skip.
 *   - `test.todo`  = the rebuilt server has no operation for it yet, or it needs a throw-away
 *                    organisation, which cannot be created yet (no createOrganization; sheet row 55).
 *
 * The fixture organisation is shared. Nothing here is expected to change it today; the skipped
 * bodies restore what they change and `afterAll` proves the details are as found.
 */
const runTag = `apinext-${Date.now().toString(36)}`;
const details = ({ about, legalName, domain, website, contactEmail, verification, handle }: OrganizationDetails) => ({
  about,
  legalName,
  domain,
  website,
  contactEmail,
  verification,
  handle,
});

let orgId: string;
let before: OrganizationDetails;

beforeAll(async () => {
  orgId = await findMyOrganizationId('orgAdmin', inject('fixtureOrgHandle'));
  before = await getOrganization('orgAdmin', orgId);
  // Preconditions; a failure here is a fixture problem, not a product one.
  expect(before.membership?.roles, 'orgAdmin account must be an admin of the fixture organisation').toContain('admin');
  expect((await getOrganization('spaceMember', orgId)).membership?.roles ?? [], 'spaceMember must hold no role in it').toEqual(
    []
  );
});

afterAll(async () => {
  expect(details(await getOrganization('orgAdmin', orgId)), 'fixture organisation must be as found').toEqual(
    details(before)
  );
});

describe('organisations — lifecycle', () => {
  // CM-32
  test.todo('CM-32 Platform Support creates an organisation; content-full-access alone cannot (no createOrganization on the rebuilt server — sheet row 55)');
  test.todo('CM-32 a taken handle or a taken display name is refused on create (needs createOrganization — sheet row 55)');

  // CM-34: the limits need a throw-away organisation — an owner, once assigned, cannot be removed again.
  test.todo('CM-34 at most 3 owners and 6 admins; the last owner cannot be removed (needs a throw-away organisation — sheet row 55)');
  test.todo('CM-34 assigning an existing owner again adds nothing (needs a throw-away organisation; owners read is a placeholder on dev)');

  // CM-35 — who holds the right to update. Readable today, and it is the oracle for the two cases below.
  test('CM-35 an organisation admin holds the update right; a registered user without a role does not', async () => {
    const asMember = await getOrganization('spaceMember', orgId);

    expect(before.can.privileges).toContain('UPDATE');
    expect(asMember.can.privileges).not.toContain('UPDATE');
  });

  // Known defect on dev (2026-12-02): updateActor on an organisation answers UNAVAILABLE for every
  // caller, the organisation's own admin included. Sheet row 43 ("Organisation profile and settings
  // do not load; profile form cannot be edited").
  test.skip('CM-35 an organisation admin updates legal name, domain, website, contact email and profile', async () => {
    const fields = {
      legalName: `${runTag} legal`,
      domain: `${runTag}.example`,
      website: `https://${runTag}.example`,
      contactEmail: `${runTag}@example.com`,
    };
    const about = { tagline: `${runTag} tagline`, description: `${runTag} description` };
    try {
      const updated = await updateOrganization('orgAdmin', orgId, { fields, about });
      expect(updated.errors).toEqual([]);

      const readBack = await getOrganization('orgAdmin', orgId);
      expect(readBack).toMatchObject({ ...fields, about });
      expect(readBack.handle, 'an ordinary update does not change the URL identifier').toBe(before.handle);
      expect(readBack.about.displayName).toBe(before.about.displayName);
    } finally {
      await updateOrganization('orgAdmin', orgId, {
        fields: {
          legalName: before.legalName ?? '',
          domain: before.domain ?? '',
          website: before.website ?? '',
          contactEmail: before.contactEmail ?? '',
        },
        about: { tagline: before.about.tagline ?? '', description: before.about.description ?? '' },
      });
    }
  });

  // Same defect (sheet row 43): today the refusal is UNAVAILABLE, which every caller gets, so it
  // proves nothing about authorization.
  test.skip('CM-35 a registered user without a role is refused updating an organisation', async () => {
    const refused = await updateOrganization('spaceMember', orgId, { fields: { website: `https://${runTag}.example` } });

    expect(refused.code).toBe('FORBIDDEN');
    expect(details(await getOrganization('orgAdmin', orgId))).toEqual(details(before));
  });

  // CM-36
  test.todo('CM-36 an organisation is deleted by its admin/owner or Platform Support, only while its account hosts nothing (no delete operation for an organisation; needs a throw-away organisation)');
});

describe('organisations — settings, doors, verification', () => {
  // CM-38, refusal half. Green today — but see the next case: the admin is refused too, so on dev
  // this refusal does not yet distinguish roles.
  test('CM-38 a registered user without a role is refused changing organisation settings', async () => {
    const refused = await setOrganizationSettings('spaceMember', orgId, { allow_applications: false });

    expect(refused.code).toBe('FORBIDDEN');
    expect(refused.data).toBeNull();
  });

  // Known defect on dev (2026-12-02): the organisation's own admin is refused (FORBIDDEN) by
  // setSettings, and reading `settings` on an organisation answers UNAVAILABLE. Sheet row 43.
  // CM-39 and CM-40 (the two switches round-trip, default on) ride on the same two operations.
  test.skip('CM-38/39/40 an admin changes one switch; the switches not named keep their value', async () => {
    const read = async () => {
      const result = await getOrganizationSettings('orgAdmin', orgId);
      expect(result.errors).toEqual([]);
      return result.data!.node!.settings ?? {};
    };
    const initial = await read();
    const allowApplications = initial.allow_applications ?? true;
    const allowSpaceInvitations = initial.membership?.allow_space_invitations ?? true;
    try {
      const changed = await setOrganizationSettings('orgAdmin', orgId, { allow_applications: !allowApplications });
      expect(changed.errors).toEqual([]);

      const after = await read();
      expect(after.allow_applications).toBe(!allowApplications);
      expect(after.membership?.allow_space_invitations ?? true, 'a switch not named keeps its value').toBe(
        allowSpaceInvitations
      );
    } finally {
      await setOrganizationSettings('orgAdmin', orgId, { allow_applications: allowApplications });
    }
  });

  // CM-42
  test('CM-42 the verification state of a not-verified organisation reads NOT_VERIFIED', async () => {
    expect(before.verification).toBe('NOT_VERIFIED');
    expect(before.can.privileges, 'its admin may request verification').toContain('REQUEST_ORGANIZATION_VERIFICATION');
  });
  test.todo('CM-42 verification lifecycle: request → pending → verified / rejected → reopened / archived (no verification operation on the rebuilt server)');
});
