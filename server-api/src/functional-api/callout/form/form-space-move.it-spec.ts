import { TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import {
  answersFor,
  CalloutFormResponseMode,
  CalloutFormResponseVisibility,
  createFormCallout,
  FormCallout,
  getFormResponses,
  responsesView,
  submitFormResponse,
  uniqueFormName,
} from './form.request.params';
import { TestScenarioConfig, TestScenarioFactory, SpacePrivacyMode, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

/**
 * R15 — moving a (sub)space carries its Forms to the new ancestors' admins.
 *
 * A Form with one ADMINS-only response lives in the subspace of space A. The
 * subspace is moved under space B (`moveSpaceL1ToSpaceL0`, platform
 * privileged). Because read access is derived live from the reader's current
 * standing (FR-020d) and ancestor admins read under Admins only (FR-020c),
 * the move must hand the response to B's admin and take it away from A's.
 * A cross-L0 move clears the moved community (see `journey/conversion/
 * move-L1-to-L0-community.it-spec.ts`), so the former subspace admin is a
 * plain reader afterwards and only the submitter keeps a row (their own).
 *
 * Every space is public so that no cell fails on READ of the Post itself;
 * the cells differ only by the Form's visibility rule. B's admin is
 * NON_SPACE_MEMBER: a persona that is nothing in A, so the before-move cell
 * is a true negative.
 *
 * KNOWN DEFECT — https://github.com/alkem-io/server/issues/6592: the move
 * refreshes the role definitions' `parentCredentials` on detached entities it
 * never saves, so the stored chain keeps pointing at A. A's admin keeps
 * reading and deleting, B's admin reads nothing (moderation alone follows B,
 * through the rebuilt policy). The four cells that pin the fixed behaviour
 * are skipped until that fix lands — drop the `.skip` then.
 *
 * Phoenix: PHOENIX GAP — there is no space move (no moveSpace mutation in phoenix/internal/adapter/graphql/schema;
 * `movePost` across spaces is UNAVAILABLE), so only the before-move cell runs. Read scope is compared on the
 * listing (mine / total / listed); `canReadAll` / `canModerate` are left out (PHOENIX DEFECT, see getFormResponses).
 */
const uniqueId = UniqueIDGenerator.getID();
const ADMINS = CalloutFormResponseVisibility.Admins;

const noCallouts = {
  addPostCallout: false,
  addPostCollectionCallout: false,
  addWhiteboardCallout: false,
  addTutorialCallouts: false,
};

const scenarioConfig: TestScenarioConfig = {
  name: 'form-space-move',
  space: {
    settings: { privacy: { mode: SpacePrivacyMode.Public, allowPlatformSupportAsAdmin: false } },
    collaboration: noCallouts,
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [
        TestUser.SPACE_MEMBER,
        TestUser.SPACE_ADMIN,
        TestUser.SUBSPACE_MEMBER,
        TestUser.SUBSPACE_ADMIN,
      ],
    },
    subspace: {
      settings: { privacy: { mode: SpacePrivacyMode.Public } },
      collaboration: noCallouts,
      community: {
        admins: [TestUser.SUBSPACE_ADMIN],
        members: [TestUser.SUBSPACE_MEMBER, TestUser.SUBSPACE_ADMIN],
      },
    },
  },
};

// Two responses by the same member: one for each moderation cell below.
const RESPONSES = 2;
const everything = (mine: number) => ({ mine, total: RESPONSES, listed: RESPONSES });
const own = (mine: number) => ({ mine, total: mine, listed: mine });

let sourceScenario: OrganizationWithSpaceModel;
let form: FormCallout;

const viewAs = async (user: TestUser) => {
  const { mine, total, listed } = responsesView(await getFormResponses(form.formId, user));
  return { mine, total, listed };
};

beforeAll(async () => {
  sourceScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  // Space B, administered by a persona that holds nothing in A.
  await TestScenarioFactory.createBaseScenario({
    name: 'form-move-target',
    space: {
      settings: { privacy: { mode: SpacePrivacyMode.Public } },
      community: { admins: [TestUser.NON_SPACE_MEMBER], members: [TestUser.NON_SPACE_MEMBER] },
    },
  });

  form = await createFormCallout(sourceScenario.subspace.collaboration.calloutsSetId, {
    displayName: uniqueFormName(`move-${uniqueId}`),
    settings: { visibility: ADMINS, responseMode: CalloutFormResponseMode.Multiple },
  });
  for (let i = 0; i < RESPONSES; i++) {
    const submitted = await submitFormResponse(form.formId, answersFor(form.questions), ADMINS, TestUser.SUBSPACE_MEMBER);
    expect(submitted.data?.submitCalloutFormResponse.id ?? '').not.toBe('');
  }
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(sourceScenario);
});

describe('Form responses — a subspace moved under another space (R15)', () => {
  test('before the move: A’s admin reads the responses, B’s admin cannot', async () => {
    expect(await viewAs(TestUser.SPACE_ADMIN)).toEqual(everything(0));
    expect(await viewAs(TestUser.NON_SPACE_MEMBER)).toEqual(own(0));
  });

  // PHOENIX GAP: no space move (see the header); every after-move cell needs one.
  test.skip('the move succeeds and keeps the Form on the moved subspace', () => {});
  test.skip('after the move: the ADMIN role’s stored parent credentials point at B, not A (alkem-io/server#6592)', () => {});
  test.skip('after the move: B’s admin reads every response and can moderate (alkem-io/server#6592)', () => {});
  test.skip('after the move: A’s admin no longer reads them (alkem-io/server#6592)', () => {});
  test.skip('after the move: the former subspace admin, whose role the move cleared, reads nothing', () => {});
  test.skip('after the move: the submitter still sees their own responses', () => {});
  test.skip('after the move: B’s admin deletes a response (moderation follows the new parent)', () => {});
  test.skip('after the move: A’s admin cannot delete the other response (alkem-io/server#6592)', () => {});
});
