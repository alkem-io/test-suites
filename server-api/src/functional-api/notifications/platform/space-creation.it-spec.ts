import { Audience, PlatformRole, TestScenarioFactory, UniqueIDGenerator } from '@alkemio/tests-lib';
import { mailsTo, setPrefs, settle } from '../notification.helpers';
import { holderWithRole, NOT_ROUTED_ROLES, releaseHolders, type Holder } from './platform-roles.helpers';

/**
 * `platform_admin_space_created` is routed to the support and license-manager platform roles (legacy Platform Support
 * and Platform License Manager) — mail "New space created - <space>". Every holder here is a throwaway with exactly
 * one platform role (platform-roles.helpers.ts), so a row can be muted without touching a persona.
 *
 * The spaces are PUBLIC: core delivers a notification only to a recipient who can READ its subject, and a support or
 * license-manager holder cannot read a new non-public space — see the PHOENIX DEFECT case at the end.
 */
const uniqueId = UniqueIDGenerator.getID();
let support: Holder;
let licenseManager: Holder;
let notRouted: Holder[];
const everyone = () => [support, licenseManager, ...(notRouted ?? [])];
const row = (email: boolean) => ({ platform_admin_space_created: { email } });

beforeAll(async () => {
  support = await holderWithRole(PlatformRole.SUPPORT);
  licenseManager = await holderWithRole(PlatformRole.LICENSE_MANAGER);
  notRouted = await Promise.all(NOT_ROUTED_ROLES.map(holderWithRole));
  for (const h of everyone()) await setPrefs(h, row(true));
});

afterAll(async () => {
  await releaseHolders(everyone());
});

/** Creates a space with a run-unique name; returns the subject of the mail it triggers. */
const createSpace = async (tag: string) => {
  const name = `space-created-${tag}-${uniqueId}`;
  await TestScenarioFactory.createBaseScenario({ name, space: { audience: Audience.Public } });
  return `New space created - ${name} L0`;
};

describe('Notifications - Space creation', () => {
  test('Space created - Platform Support(1), Platform License Manager(1) get notifications; no other role holder', async () => {
    const since = Date.now() - 1_000;
    const subject = await createSpace('all');
    await settle();

    expect(await mailsTo(support, since, subject)).toHaveLength(1);
    expect(await mailsTo(licenseManager, since, subject)).toHaveLength(1);
    for (const h of notRouted) expect(await mailsTo(h, since, subject), h.role).toEqual([]);
  });

  test('Space created - Platform Support(0), Platform License Manager(0) with the row switched off, nobody else either', async () => {
    await setPrefs(support, row(false));
    await setPrefs(licenseManager, row(false));
    try {
      const since = Date.now() - 1_000;
      const subject = await createSpace('muted');
      await settle();

      for (const h of everyone()) expect(await mailsTo(h, since, subject), h.role).toEqual([]);
    } finally {
      await setPrefs(support, row(true));
      await setPrefs(licenseManager, row(true));
    }
  });

  test('Space created - Platform Support(1) gets notifications, Platform License Manager(0) with its row switched off', async () => {
    await setPrefs(licenseManager, row(false));
    try {
      const since = Date.now() - 1_000;
      const subject = await createSpace('one');
      await settle();

      expect(await mailsTo(support, since, subject)).toHaveLength(1);
      expect(await mailsTo(licenseManager, since, subject)).toEqual([]);
    } finally {
      await setPrefs(licenseManager, row(true));
    }
  });
});

// Reported fixed by server-go #43 (CTO verdicts, 2026-12-11): the skip is off since that date. What was seen before:
// PHOENIX DEFECT (seen 2026-12-08 on develop 78226a9): a new top-level space that is not PUBLIC is announced only to
// the few people who can already read it. The server's delivery table held 4 "New space created" e-mails for each
// default-audience space made that day (the platform admin and holders of a role that reads all content) against 95
// for a PUBLIC one made in the same minute (every holder of support or license-manager). Delivery filters recipients
// by READ on the new space, which support and license-manager lack. The rule (NTF-20, NTF-26; legacy 065): Platform
// Support and the Platform License Manager are told about every new top-level space. The control is a PUBLIC space
// made right after.
describe('Notifications - Space creation (non-public space)', () => {
  test('Space created (not public) - Platform Support(1), Platform License Manager(1) still get notifications', async () => {
    const since = Date.now() - 1_000;
    const name = `space-created-closed-${uniqueId}`;
    await TestScenarioFactory.createBaseScenario({ name, space: {} });
    const control = await createSpace('control');

    await expect.poll(async () => (await mailsTo(support, since, control)).length, { timeout: 90_000, interval: 2_000 }).toBe(1);
    await expect.poll(async () => (await mailsTo(licenseManager, since, control)).length, { timeout: 90_000, interval: 2_000 }).toBe(1);
    expect(await mailsTo(support, since, `New space created - ${name} L0`)).toHaveLength(1);
    expect(await mailsTo(licenseManager, since, `New space created - ${name} L0`)).toHaveLength(1);
  });
});
