import { readPost, TestUser, UniqueIDGenerator, updatePost } from '@alkemio/tests-lib';
import { CalloutFramingType, createCalloutOnCalloutsSet, updateCallout } from '../callouts.request.params';
import {
  createFormCallout,
  createFormCalloutRaw,
  defaultFormQuestions,
  errorCode,
  FormCallout,
  isForbiddenByPolicy,
  uniqueFormName,
} from './form.request.params';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

/**
 * A FORM framing is created through `createCalloutOnCalloutsSet` by a space
 * admin, or — since ruling R25 (server#6435) amended D-7 — through the template
 * carriers: a callout template, a space template's content space, and the
 * (sub)spaces / collaborations built from a space template. Every other path
 * that builds framings (knowledge bases, the create-subspace request's own
 * callouts, conversions, transfers) must refuse it. Each negative below is
 * paired with a positive control that runs the SAME carrier with a
 * NONE-framing callout and succeeds, so a refusal means "FORM was rejected",
 * never "the carrier is broken". The R25 carriers themselves are covered in
 * `templates/callout/poll-form-callout-templates.it-spec.ts` and
 * `templates/space/space-templates-poll-form.it-spec.ts`.
 *
 * Phoenix: a FORM callout is a post of kind `form` (form.request.params.ts). What runs: who may create it, and that
 * the kind is fixed. PHOENIX GAP for the rest: no virtual contributors / knowledge bases, createTemplate of kind
 * POST / SPACE answers UNAVAILABLE ("needs a structural body", templates/phoenix-templates.helpers.ts), no
 * create-subspace request carrying callouts (createSpace takes a space blueprint; posts are created afterwards),
 * and `movePost` to another space answers UNAVAILABLE for every post (so the FORM refusal is not discriminating).
 */

const uniqueId = UniqueIDGenerator.getID();

const noCallouts = {
  addPostCallout: false,
  addPostCollectionCallout: false,
  addWhiteboardCallout: false,
  addTutorialCallouts: false,
};

const scenarioConfig: TestScenarioConfig = {
  name: 'form-placement-guards',
  space: {
    collaboration: noCallouts,
    settings: { collaboration: { allowMembersToCreateCallouts: true } },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN],
    },
    subspace: { collaboration: noCallouts },
  },
};

let baseScenario: OrganizationWithSpaceModel;

const spaceSetId = () => baseScenario.space.collaboration.calloutsSetId;
const subspaceSetId = () => baseScenario.subspace.collaboration.calloutsSetId;
const kindOf = async (postId: string) => (await readPost(postId, TestUser.GLOBAL_ADMIN)).data?.post?.contentKind;

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
});

afterAll(async () => {
  // PHOENIX GAP: spaces cannot be deleted (no-op).
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

describe('Form placement — who can create a FORM callout', () => {
  test('a member with create-callouts on cannot create a FORM callout', async () => {
    const result = await createFormCalloutRaw(
      spaceSetId(),
      { displayName: uniqueFormName(`member-${uniqueId}`) },
      TestUser.SPACE_MEMBER
    );

    expect(isForbiddenByPolicy(result)).toBe(true);
    expect(result.data).toBeUndefined();
  });

  test('positive control: the same member creates a NONE-framing callout', async () => {
    const result = await createCalloutOnCalloutsSet(
      spaceSetId(),
      { framing: { profile: { displayName: `plain-member-${uniqueId}` }, type: CalloutFramingType.None } },
      TestUser.SPACE_MEMBER
    );

    expect(result.error).toBeUndefined();
    expect(result.data?.createCalloutOnCalloutsSet.id).toBeDefined();
  });

  test('a space admin creates a FORM callout whose question ids are UUIDs', async () => {
    const form = await createFormCallout(spaceSetId(), { displayName: uniqueFormName(`admin-${uniqueId}`) }, TestUser.SPACE_ADMIN);

    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    expect(await kindOf(form.calloutId)).toBe('form');
    expect(form.questions).toHaveLength(defaultFormQuestions().length);
    for (const question of form.questions) {
      expect(question.id).toMatch(uuid);
      for (const option of question.options ?? []) {
        expect(option.id).toMatch(uuid);
      }
    }
  });
});

describe('Form placement — the framing kind is fixed', () => {
  // Phoenix: updatePost has no kind argument; an attempt to smuggle one through `settings` must be refused and the
  // kind must not change.
  let form: FormCallout;
  let plainCalloutId: string;

  beforeAll(async () => {
    form = await createFormCallout(subspaceSetId(), { displayName: uniqueFormName(`fixed-${uniqueId}`) });
    const plain = await createCalloutOnCalloutsSet(subspaceSetId(), {
      framing: { profile: { displayName: `plain-fixed-${uniqueId}` }, type: CalloutFramingType.None },
    });
    plainCalloutId = plain.data?.createCalloutOnCalloutsSet.id ?? '';
    expect(plainCalloutId).not.toBe('');
  });

  test('a NONE callout cannot become a FORM', async () => {
    const result = await updatePost(plainCalloutId, { settings: { content_kind: 'form' } }, TestUser.GLOBAL_ADMIN);

    expect(errorCode(result)).toBe('VALIDATION');
    expect(await kindOf(plainCalloutId)).toBe('text');
  });

  test('a FORM callout cannot become a NONE callout', async () => {
    const result = await updatePost(form.calloutId, { settings: { content_kind: 'text' } }, TestUser.GLOBAL_ADMIN);

    expect(errorCode(result)).toBe('VALIDATION');
    expect(await kindOf(form.calloutId)).toBe('form');
  });

  test('positive control: the profile of a FORM callout can still be updated', async () => {
    const renamed = `renamed-form-${uniqueId}`;

    const result = await updateCallout(form.calloutId, TestUser.GLOBAL_ADMIN, {
      framing: { profile: { displayName: renamed } },
    });

    expect(result.error).toBeUndefined();
    expect(result.data?.updateCallout.framing.profile.displayName).toBe(renamed);
    expect(await kindOf(form.calloutId)).toBe('form');
  });
});

describe('Form placement — carriers that build framings (only templates accept a FORM, R25)', () => {
  // PHOENIX GAP: no virtual contributors / knowledge bases (no VC creation).
  test.skip('a virtual contributor knowledge base cannot be seeded with a FORM callout', () => {});
  test.skip('positive control: the same knowledge base is created with a NONE callout', () => {});
  test.skip('a FORM callout cannot be added to an existing knowledge base (US1-AS3)', () => {});
  // PHOENIX GAP: createTemplate of kind POST answers UNAVAILABLE ("this template kind needs a structural body").
  test.skip('a callout template carries a FORM definition (R25)', () => {});
  test.skip('positive control: a NONE callout template is created', () => {});
  // PHOENIX GAP: no create-subspace request that carries callouts (createSpace takes a space blueprint).
  test.skip('a subspace cannot be created with a FORM callout in its request', () => {});
  test.skip('positive control: a subspace is created with a NONE callout in its request', () => {});
});

describe('Form placement — moving callouts', () => {
  // PHOENIX GAP: movePost to another space answers UNAVAILABLE for every post (plain ones included), so neither the
  // FORM refusal nor the positive control can be shown.
  test.skip('a FORM callout cannot be transferred and stays where it was', () => {});
  test.skip('positive control: a NONE callout moves between the same two sets', () => {});
});

describe('Form placement — spaces holding a FORM callout', () => {
  // PHOENIX GAP: no space template capture (createTemplate SPACE needs a structural body) and no virtual
  // contributors to convert.
  test.skip('a template made from the space keeps the FORM callout (R25)', () => {});
  test.skip('a virtual contributor cannot be converted to a knowledge base while the space holds a FORM, and the space is left untouched', () => {});
});
