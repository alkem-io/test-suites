/**
 * Organisation verification (contributor-management knowledge CM-42): verification goes in steps — it is asked for,
 * then Platform Support verifies; a verified organisation can be reset to "not verified".
 *
 * Phoenix: `setOrganizationVerification(id, event)` with the events the client sends. Phoenix does not serve the
 * legacy `nextEvents` list, so each step is asserted by the state it leads to and by the events it refuses.
 */
import {
  createOrganization,
  errorCode,
  PhoenixErrorCode,
  readAdminNode,
  registerTestUser,
  setOrganizationVerification,
  TestUser,
  UniqueIDGenerator,
  VerificationEvent,
} from '@alkemio/tests-lib';

const newOrganization = async () => {
  const name = `orgver${UniqueIDGenerator.getID()}`.toLowerCase();
  const res = await createOrganization({ displayName: name, handle: name }, TestUser.GLOBAL_ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data!.createOrganization.node.id;
};

const stateOf = async (id: string) => ((await readAdminNode(id, TestUser.GLOBAL_ADMIN)).data!.node as any).verification;

describe('Organization verification status', () => {
  let organizationId: string;

  beforeAll(async () => {
    organizationId = await newOrganization();
  });

  // One organisation walks the whole path; the rows run in order.
  test.each`
    setEvent                     | state
    ${VerificationEvent.Request} | ${'PENDING'}
    ${VerificationEvent.Verify}  | ${'VERIFIED'}
    ${VerificationEvent.Reset}   | ${'NOT_VERIFIED'}
  `('should update organization verification status, when set event: "$setEvent" to state: "$state"', async ({ setEvent, state }) => {
    const res = await setOrganizationVerification(organizationId, setEvent, TestUser.GLOBAL_ADMIN);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect(res.data!.setOrganizationVerification.verification).toBe(state);
    expect(await stateOf(organizationId)).toBe(state);
  });

  test('a new organisation starts not verified', async () => {
    expect(await stateOf(await newOrganization())).toBe('NOT_VERIFIED');
  });

  test('an unknown event is refused and the state stays', async () => {
    const id = await newOrganization();
    expect(errorCode(await setOrganizationVerification(id, 'bogus_event', TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
    expect(await stateOf(id)).toBe('NOT_VERIFIED');
  });

  // CM-42: verification cannot be skipped — it must be asked for first.
  test('verifying an organisation that did not ask for it is refused', async () => {
    const id = await newOrganization();
    expect(errorCode(await setOrganizationVerification(id, VerificationEvent.Verify, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
    expect(await stateOf(id)).toBe('NOT_VERIFIED');
  });

  // CM-42: a user with no role on the organisation and no platform role cannot change the verification.
  test('a registered user without a role is refused and the state stays', async () => {
    const id = await newOrganization();
    const user = await registerTestUser({ prefix: 'orgver-plain' });
    const res = await setOrganizationVerification(id, VerificationEvent.Request, { session: user.session });
    expect(errorCode(res)).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(await stateOf(id)).toBe('NOT_VERIFIED');
  });
});
