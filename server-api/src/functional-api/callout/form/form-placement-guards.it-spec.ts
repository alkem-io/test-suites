import {
  convertAgentKnowledge,
  createAgent,
  createPost,
  deletePost,
  execute,
  PlatformRole,
  PostKind,
  readPost,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  updatePost,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { platformUser } from '../../_support/platform-users';
import { newSpace, type SpaceRef } from '../../journey/conversion/move.support';
import { createCallout, createFormPostRaw, formDefinition, must, spacePostsOf } from '../phoenix-posts.helpers';
import { CalloutFramingType, createCalloutOnCalloutsSet, updateCallout } from '../callouts.request.params';
import {
  createFormCallout,
  createFormCalloutRaw,
  defaultFormQuestions,
  errorCode,
  FormCallout,
  type FormQuestion,
  getFormDefinition,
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
 * Phoenix (re-checked 2026-12-08 on develop 78226a9): a FORM callout is a post of kind `form`
 * (form.request.params.ts). What runs: who may create it, that the kind is fixed, the two template carriers
 * (`createTemplate(scope, kind: POST | SPACE, source)` copies a Form with its questions — R25) and the refusal to
 * convert a virtual contributor's space into a knowledge base while it holds a Form. What stays skipped, each with
 * its reason beside it: seeding a knowledge base, adding to an existing knowledge base (its id is not served),
 * a create-subspace request carrying callouts, and moving a post to another space.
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
const ADMIN = TestUser.GLOBAL_ADMIN;
const uid = (prefix: string) => `${prefix}${UniqueIDGenerator.getID()}`.toLowerCase();
const ONE_QUESTION = [{ prompt: 'Name?', type: 'short_text' as const, required: true }];

const CREATE_TEMPLATE = `mutation CreateTemplateFrom($scope: UUID!, $kind: TemplateKind!, $source: UUID, $about: UpdateAboutInput) {
  createTemplate(scope: $scope, kind: $kind, source: $source, about: $about) {
    node { id ... on Template { kind body { id } } }
    omissions { path code }
  }
}`;

/** A template in `scope`'s library copied from an existing post (kind POST) or space (kind SPACE). */
const createTemplateFrom = (scope: string, kind: 'POST' | 'SPACE', source: string, displayName: string) =>
  execute<any, any>(CREATE_TEMPLATE as any, { scope, kind, source, about: { displayName } }, ADMIN);

const KNOWLEDGE = 'query KnowledgeOfAgent($id: UUID!) { node(id: $id) { ... on Agent { knowledgeKind knowledge { id } } } }';

/** What a virtual contributor uses as knowledge, as `actor` reads it. */
const knowledgeOf = async (agentId: string, actor: GraphqlActor): Promise<{ knowledgeKind: string; knowledge: { id: string } | null } | null> =>
  must(await execute<any, any>(KNOWLEDGE as any, { id: agentId }, actor), 'agent knowledge').node;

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
  // PHOENIX GAP, seen 2026-12-08 on develop 78226a9: a knowledge base cannot be seeded. createAgent takes a blueprint
  // of one node (the virtual contributor); a blueprint that adds a post under the agent, or a knowledge_base node
  // with a post, answers VALIDATION for a text post as well, so the FORM refusal has no control.
  test.skip('a virtual contributor knowledge base cannot be seeded with a FORM callout', () => {});
  test.skip('positive control: the same knowledge base is created with a NONE callout', () => {});

  // PHOENIX DEFECT (candidate, needs a ruling), seen 2026-12-08 on develop 78226a9: the knowledge base of a virtual
  // contributor cannot be addressed. `Agent.knowledge` answers null for the owner and for a platform admin as soon as
  // `knowledgeKind` is `knowledge_base` (it answers the space while the kind is `space`), and reading a post that
  // the conversion moved into the knowledge base answers UNAVAILABLE. The guard itself exists (phoenix
  // internal/app/content_create.go authorizePostCreation: kind form under a knowledge_base → VALIDATION) and was
  // seen working during diagnosis with a knowledge base id read from the database: FORM → VALIDATION, text → ok.
  // The body is the rule; it runs as soon as the knowledge base id is served.
  test.skip('a FORM callout cannot be added to an existing knowledge base (US1-AS3)', async () => {
    const owner = await platformUser('form-guard-kb', PlatformRole.FEATURE_VC_CAMPAIGN);
    const created = await createAgent(owner.accountId, { displayName: uid('form-guard-kb-'), knowledgeSource: 'owned' }, owner.actor);
    const agentId = must(created, 'virtual contributor').createAgent.node.id;
    const knowledgeBaseId = (await knowledgeOf(agentId, owner.actor))?.knowledge?.id ?? '';
    expect(knowledgeBaseId).not.toBe('');

    const refused = await createFormPostRaw(knowledgeBaseId, uniqueFormName('kb-direct'), formDefinition(ONE_QUESTION), {}, owner.actor);

    expect(errorCode(refused)).toBe('VALIDATION');
    // Positive control: the same owner adds a plain callout to the same knowledge base.
    const plain = await createPost({ parent: knowledgeBaseId, displayName: uid('kb-plain-'), kind: PostKind.TEXT, publish: true }, owner.actor);
    expect(plain.error, JSON.stringify(plain.error)).toBeUndefined();
    expect((await spacePostsOf(knowledgeBaseId, owner.actor)).map(post => post.contentKind)).not.toContain('form');
  });

  describe('callout templates', () => {
    let library: SpaceRef;
    let source: SpaceRef;

    beforeAll(async () => {
      library = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
      source = await newSpace({ parent: library.id }, 'PUBLIC');
    });

    test('a callout template carries a FORM definition (R25)', async () => {
      const form = await createFormCallout(source.id, { displayName: uniqueFormName('tpl-source') });

      const created = await createTemplateFrom(library.id, 'POST', form.calloutId, uid('tpl-form-'));

      expect(created.error, JSON.stringify(created.error)).toBeUndefined();
      expect(created.data.createTemplate.omissions).toEqual([]);
      expect(created.data.createTemplate.node.kind).toBe('POST');
      // The template holds its own copy of the Form, with every question.
      const bodyId = created.data.createTemplate.node.body.id;
      expect(bodyId).not.toBe(form.calloutId);
      expect(await kindOf(bodyId)).toBe('form');
      const copied = (await getFormDefinition(bodyId)).data?.lookup.callout?.framing.form.questions ?? [];
      expect(copied).toHaveLength(defaultFormQuestions().length);
      expect(copied.map((q: FormQuestion) => q.prompt)).toEqual(form.questions.map(q => q.prompt));
    });

    test('positive control: a NONE callout template is created', async () => {
      const plain = await createCallout(source.id, { displayName: uid('tpl-plain-'), kind: PostKind.TEXT }, ADMIN);

      const created = await createTemplateFrom(library.id, 'POST', plain.id, uid('tpl-none-'));

      expect(created.error, JSON.stringify(created.error)).toBeUndefined();
      expect(await kindOf(created.data.createTemplate.node.body.id)).toBe('text');
    });
  });

  // PHOENIX GAP, seen 2026-12-08 on develop 78226a9: no create-subspace request carries callouts. createSpace takes a
  // space blueprint of one root space; a blueprint with a post under it answers VALIDATION ("blueprint.nodes: one
  // root space") for a text post as well as for a Form, so the FORM refusal has no control.
  test.skip('a subspace cannot be created with a FORM callout in its request', () => {});
  test.skip('positive control: a subspace is created with a NONE callout in its request', () => {});
});

describe('Form placement — moving callouts', () => {
  // PHOENIX GAP, seen 2026-12-08 on develop 78226a9: `movePost(id, parent: <another space>)` answers UNAVAILABLE for
  // a platform admin and FORBIDDEN for a Platform Resource Admin, for a plain text post moved from a subspace to its
  // parent space. With no post that moves, the FORM refusal (CAL-50) is not discriminating.
  test.skip('a FORM callout cannot be transferred and stays where it was', () => {});
  test.skip('positive control: a NONE callout moves between the same two sets', () => {});
});

describe('Form placement — spaces holding a FORM callout', () => {
  test('a template made from the space keeps the FORM callout (R25)', async () => {
    const library = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
    const holder = await newSpace({ parent: library.id }, 'PUBLIC');
    const plainName = uid('plain-holder-');
    await createCallout(holder.id, { displayName: plainName, kind: PostKind.TEXT }, ADMIN);
    const form = await createFormCallout(holder.id, { displayName: uniqueFormName('holder') });

    const created = await createTemplateFrom(library.id, 'SPACE', holder.id, uid('form-space-tpl-'));

    expect(created.error, JSON.stringify(created.error)).toBeUndefined();
    expect(created.data.createTemplate.omissions).toEqual([]);
    const posts = await spacePostsOf(created.data.createTemplate.node.body.id, ADMIN);
    // The plain callout made it into the template ...
    expect(posts.map(post => post.about.displayName)).toContain(plainName);
    // ... and so did the FORM, as a copy with its questions.
    const forms = posts.filter(post => post.contentKind === 'form');
    expect(forms).toHaveLength(1);
    expect(forms[0].id).not.toBe(form.calloutId);
    const copied = (await getFormDefinition(forms[0].id)).data?.lookup.callout?.framing.form.questions ?? [];
    expect(copied).toHaveLength(defaultFormQuestions().length);
    expect(copied.map((q: FormQuestion) => q.prompt)).toEqual(form.questions.map(q => q.prompt));
  });

  test('a virtual contributor cannot be converted to a knowledge base while the space holds a FORM, and the space is left untouched', async () => {
    const owner = await platformUser('form-guard-conv', PlatformRole.FEATURE_VC_CAMPAIGN);
    const holder = await newSpace({ account: owner.accountId }, 'PUBLIC');
    const plain = await createCallout(holder.id, { displayName: uid('plain-conv-'), kind: PostKind.TEXT }, ADMIN);
    const form = await createFormCallout(holder.id, { displayName: uniqueFormName('conv') });
    const created = await createAgent(owner.accountId, { displayName: uid('form-conv-'), knowledgeSource: 'space', knowledge: holder.id }, owner.actor);
    const agentId = must(created, 'virtual contributor').createAgent.node.id;
    const idsIn = async () => (await spacePostsOf(holder.id, ADMIN)).map(post => post.id).sort();
    const before = await idsIn();
    expect(before).toEqual(expect.arrayContaining([form.calloutId, plain.id]));

    const rejected = await convertAgentKnowledge(agentId, ADMIN);

    expect(errorCode(rejected)).toBe('VALIDATION');
    expect(rejected.error?.errors[0].message).toBe('a space with a Form callout cannot be converted to a knowledge base');
    expect(await idsIn()).toEqual(before);
    expect(await knowledgeOf(agentId, ADMIN)).toEqual({ knowledgeKind: 'space', knowledge: { id: holder.id } });

    // Positive control: the same virtual contributor and space convert once the FORM is gone.
    must(await deletePost(form.calloutId, ADMIN), 'delete the Form');
    const converted = await convertAgentKnowledge(agentId, ADMIN);
    expect(converted.error, JSON.stringify(converted.error)).toBeUndefined();
    expect((await knowledgeOf(agentId, ADMIN))?.knowledgeKind).toBe('knowledge_base');
    // The callouts left the space for the knowledge base. Where they landed cannot be read: the knowledge base is not
    // addressable (see the skipped US1-AS3 case above).
    expect(await idsIn()).toEqual([]);
  });
});
