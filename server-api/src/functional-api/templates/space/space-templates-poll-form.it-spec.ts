 
import { createPost, readPost, setPollStatus, TestUser, vote } from '@alkemio/tests-lib';
import { OrganizationWithSpaceModel, TestScenarioFactory } from '@alkemio/tests-lib/legacy/scenario';
import { must, responsesOf } from '../../callout/phoenix-posts.helpers';
import { createLiveR25Form, submitR25Answers, uniqueTemplateName } from '../poll-form-template.request.params';

/**
 * workspace#080, ruling R25 — a space template keeps Poll and Form definitions only (FR-027, FR-027a/b, US5).
 *
 * PHOENIX GAP: no SPACE template can be made through the API. There is no capture mutation
 * (createTemplateFromSpace, createTemplateFromContentSpace, updateTemplateFromSpace — none in
 * phoenix/internal/adapter/graphql/schema), and `createTemplate(scope: <space>, kind: SPACE, …)` answers UNAVAILABLE;
 * core log: "createTemplate transaction: this template kind needs a structural body: unavailable". So there is no
 * template content space to read, no subspace or L0 to create from a template (createSpace(template:) needs one) and
 * nothing for applyTemplate (legacy updateCollaborationFromSpaceTemplate) to add. Those cases are skipped; the positive
 * controls on the live source posts run.
 */
let baseScenario: OrganizationWithSpaceModel;

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario({
    name: 'r25-space-templates',
    space: {
      community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_MEMBER] },
      subspace: {},
    },
  });
});

describe('R25 — a space template keeps Poll and Form definitions only (FR-027)', () => {
  // PHOENIX GAP: no SPACE template (no capture; createTemplate(SPACE) UNAVAILABLE).
  test.skip('the template content space holds the poll (title, options in order, settings) with no votes', async () => {});
  // PHOENIX GAP: no SPACE template (no capture; createTemplate(SPACE) UNAVAILABLE).
  test.skip('the template content space holds the Form (questions without the source ids, settings as-is) with no responses', async () => {});
  // PHOENIX GAP: no SPACE template (no capture; createTemplate(SPACE) UNAVAILABLE).
  test.skip('the template content space keeps the CLOSED Form with the other class of every setting, as-is', async () => {});

  test('positive control: the source keeps its vote, its CLOSED status and its response', async () => {
    const subspaceId = baseScenario.subspace.id;
    const pollPost = must(
      await createPost(
        {
          parent: subspaceId,
          displayName: uniqueTemplateName('poll-source'),
          kind: 'poll',
          publish: true,
          poll: { question: 'Which colour for the logo?', options: ['Red', 'Green', 'Blue', 'Yellow'] },
        },
        TestUser.GLOBAL_ADMIN
      ),
      'create poll'
    ).createPost.node as any;
    const options = (must(await readPost(pollPost.id, TestUser.GLOBAL_ADMIN), 'read poll').post?.content as any).options;
    must(await vote(pollPost.id, [options[0].id], TestUser.GLOBAL_ADMIN), 'vote');
    must(await setPollStatus(pollPost.id, 'close', TestUser.GLOBAL_ADMIN), 'close poll');
    const form = await createLiveR25Form(subspaceId, 'form-source', TestUser.GLOBAL_ADMIN);
    await submitR25Answers(form, TestUser.GLOBAL_ADMIN);

    const poll = (must(await readPost(pollPost.id, TestUser.GLOBAL_ADMIN), 'read poll').post?.content as any) ?? {};
    expect(poll.totalVotes).toBe(1);
    expect(poll.status).toBe('CLOSED');
    expect(poll.options.map((o: any) => o.value)).toEqual(['Red', 'Green', 'Blue', 'Yellow']);
    expect(await responsesOf(form.id, TestUser.GLOBAL_ADMIN)).toHaveLength(1);
  });
});

describe('R25 — a Form inside a template content space never accepts responses (US5-AS6, FR-027b)', () => {
  // PHOENIX GAP: no template content space (no SPACE template).
  test.skip('submitCalloutFormResponse on the template content-space Form is refused with FORM_TEMPLATE_NOT_RESPONDABLE', async () => {});

  test('positive control: the source Form accepts the same answers from the same persona', async () => {
    const form = await createLiveR25Form(baseScenario.subspace.id, 'form-control', TestUser.GLOBAL_ADMIN);
    const responseId = await submitR25Answers(form, TestUser.GLOBAL_ADMIN);
    expect((await responsesOf(form.id, TestUser.GLOBAL_ADMIN)).map(r => r.id)).toContain(responseId);
  });

  // PHOENIX GAP: no updateTemplateFromSpace (no capture mutation).
  test.skip('a Form brought into a template by updateTemplateFromSpace is refused with FORM_TEMPLATE_NOT_RESPONDABLE', async () => {});
});

describe('R25 — a subspace created from the template (US5-AS3/AS5)', () => {
  // PHOENIX GAP: createSpace(template:) needs a SPACE template, which cannot be created.
  test.skip('holds the poll with the same options, OPEN, 0 votes, and the Form with the same questions/settings, fresh ids, 0 responses', async () => {});
  // PHOENIX GAP: no subspace from a template (above).
  test.skip('positive control: the new poll takes a vote and the new Form takes a response (they are live, not templates)', async () => {});
});

describe('R25 — updateCollaborationFromSpaceTemplate adds the Poll and the Form', () => {
  // PHOENIX GAP: applyTemplate(target, template, 'add') needs a SPACE template, which cannot be created.
  test.skip('the target holds neither before the update (control)', async () => {});
  // PHOENIX GAP: applyTemplate needs a SPACE template, which cannot be created.
  test.skip('after the update the target holds an OPEN poll with no votes and a Form with fresh ids and no responses', async () => {});
});

describe('R25 — only the template may carry a Form into a new subspace (FR-027a)', () => {
  // Legacy skip kept (the create-subspace request carries no callouts on Phoenix either: blueprint posts come only
  // from a template), and PHOENIX GAP: no SPACE template.
  test.skip('a FORM in the create-subspace request itself is refused even when a template is used', async () => {});
  // PHOENIX GAP: createSpace(template:) needs a SPACE template, which cannot be created.
  test.skip('positive control: the same template with a NONE callout in the request creates the subspace with the template Form', async () => {});
});

describe('R25 — the other template carriers carry a Form (FR-027a, R25c)', () => {
  // PHOENIX GAP: no createTemplateFromContentSpace mutation.
  test.skip('createTemplateFromContentSpace copies the Form definition into the new template, never respondable', async () => {});
  // PHOENIX GAP: createTemplate(kind: SPACE) UNAVAILABLE ("needs a structural body").
  test.skip('createTemplate (SPACE) accepts a FORM in its own content space, as a never-respondable definition', async () => {});
  // PHOENIX GAP: no SPACE template to create an L0 from.
  test.skip('an L0 created from the template holds an OPEN poll with no votes and Forms as-is with fresh ids and no responses', async () => {});
  // Legacy skip kept; PHOENIX GAP: no SPACE template.
  test.skip('a FORM in the create-space (L0) request itself is refused even when a template is used', async () => {});
});
