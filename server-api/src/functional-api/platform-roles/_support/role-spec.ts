import { afterAll, expect, inject, test } from 'vitest';
import { capabilitiesFor } from '../capabilities.data';
import type { Capability, PlatformRole } from '../capabilities.data';
import { invocationFor } from './groups';
import { cleanupCreated, isDenied, PHOENIX_INVOCATIONS } from './phoenix-invocations';

// Posts the invocations created as the admin persona (forum discussions, callouts) are deleted after each file.
afterAll(cleanupCreated, 120_000);

/**
 * The two assertions every `roles/<role>.it-spec.ts` is made of:
 *
 *   expectRefused(role, capability)   the call is DENIED at the authorization gate
 *   expectAllowed(role, capability)   the call succeeds AND what it must visibly
 *                                     change is read back
 *
 * Each registers exactly one test, named after the capability id.
 *
 * Phoenix: the call is the capability's entry in `phoenix-invocations.ts`, made as the role's run-unique single-role
 * user (cookie session by email, seeded by `global-setup.ts`). A capability with no Phoenix entry is SKIPPED, title
 * kept — its group's reason (PHOENIX GAP / COULD NOT MAKE WORK, with evidence) is `GROUP_GAPS[group]` in
 * `phoenix-invocations.ts`. A role whose user could not be seeded (Platform Spaces Reader: PHOENIX GAP, no
 * service-profile marker) skips every case. A reproduced Phoenix defect on a cell skips that cell with its note.
 */

type Half = 'positive' | 'negative';

/** Which rows this project runs (unchanged from legacy: `exclusive` and `not-automated` rows run nowhere here). */
const runsHere = (c: Capability, half: Half): boolean =>
  c[half].status === 'planned' ||
  c[half].status === 'automated' ||
  (c[half].belongs === 'environment' && invocationFor(c.id) !== undefined);

/** A role's view of the capability table, limited to what this project runs. */
export const runnableFor = (role: PlatformRole): { can: Capability[]; cannot: Capability[] } => {
  const { can, cannot } = capabilitiesFor(role);
  return {
    can: can.filter(c => runsHere(c, 'positive')),
    cannot: cannot.filter(c => runsHere(c, 'negative')),
  };
};

/** The role user as a lib actor; throws (in a test) when the role was not seeded. */
const roleActor = (role: PlatformRole) => {
  const ctx = inject('platformRoles');
  const email = ctx.emails[role];
  if (!email) throw new Error(`${role} has no seeded user: ${ctx.unseeded[role] ?? 'unknown'}`);
  return { email };
};

const register = (capability: Capability, role: PlatformRole, half: Half, body: () => Promise<void>): void => {
  const invocation = PHOENIX_INVOCATIONS[capability.id];
  // PHOENIX GAP / COULD NOT MAKE WORK: see GROUP_GAPS[capability.group] for this capability's reason.
  if (!invocation) {
    test.skip(capability.id, () => {});
    return;
  }
  // PHOENIX GAP: Platform Spaces Reader cannot be granted on Phoenix (needs a service-profile marker Phoenix lacks).
  if (role === 'PLATFORM_SPACES_READER') {
    test.skip(capability.id, () => {});
    return;
  }
  // PHOENIX DEFECT on this cell (note in phoenix-invocations.ts).
  const defect = invocation.defects?.[role];
  if (defect && defect.half === half) {
    test.skip(capability.id, body);
    return;
  }
  test(capability.id, body, 120_000);
};

/** NEGATIVE — refused at the gate. */
export const expectRefused = (role: PlatformRole, capability: Capability): void =>
  register(capability, role, 'negative', async () => {
    const invocation = PHOENIX_INVOCATIONS[capability.id];
    const call = await invocation.call(roleActor(role), false);
    const refused = invocation.refused ? invocation.refused(call) : isDenied(call.result, invocation.gate);
    expect(refused, JSON.stringify(call.result.error ?? call.result.data ?? 'allowed')).toBe(true);
  });

/** POSITIVE — allowed, and the declared effect is observed. */
export const expectAllowed = (role: PlatformRole, capability: Capability): void =>
  register(capability, role, 'positive', async () => {
    const invocation = PHOENIX_INVOCATIONS[capability.id];
    const call = await invocation.call(roleActor(role), true);
    expect(call.result.error, JSON.stringify(call.result.error)).toBeUndefined();
    if (invocation.verify) await invocation.verify(call);
  });
