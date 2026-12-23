/**
 * workspace#080, ruling R25 (server#6435) — US5-AS1/AS2/AS5/AS6, FR-025–FR-027b.
 *
 * A callout template may carry a Poll or a Form. The template keeps the definition only: a template Form never
 * accepts a response, and its definition is edited by whoever may edit the template (the space admin). Every negative
 * is paired with a positive control that runs the same operation on a live post, or by a persona who may.
 * Rules: docs/qa/server-rebuild/knowledge/templates.md TPL-08, TPL-13, TPL-14, TPL-16, TPL-34; legacy file of the
 * same name (first commit dffbaf09).
 *
 * Phoenix (seen 2026-12-08 on develop 78226a9): a legacy CALLOUT template is a POST template (phoenix
 * specs/000-domain-model/templates.md:29). It is made by saving a live post — `createTemplate(scope, kind: POST,
 * source: <post>)`; a POST template cannot be authored from nothing (without a source: UNAVAILABLE). The template's
 * copy of the post is `Template.body`, read and edited with the ordinary post operations.
 */
import { errorCode, PhoenixErrorCode, readNode, TestUser, TestUserManager, updatePost, vote } from '@alkemio/tests-lib';
import { responsesOf, submitFormResponse, submitFormResponseRaw } from '../../callout/phoenix-posts.helpers';
import { plainUser, type Person } from '../../_support/platform-users';
import { newSpace, seat, uid, type SpaceRef } from '../../journey/conversion/move.support';
import { createLiveR25Form, R25_FORM_QUESTIONS, R25_FORM_SETTINGS } from '../poll-form-template.request.params';
import { answersTo, createPollPost, expectedFormShape, formShape, pollOptionIds, pollShape, type PollDefinition } from '../poll-form-template.support';
import { captureTemplate, postAs, templateIds, type CapturedTemplate } from '../template-capture.support';
import { deleteTemplate, GetTemplateById } from '../template.request.params';

const ADMIN = TestUser.GLOBAL_ADMIN;

const POLL: PollDefinition = {
  question: 'Which colour for the logo?',
  options: ['Red', 'Green', 'Blue', 'Yellow'],
  settings: { min: 1, max: 2, allow_add: true, results_visibility: 'total-only', results_detail: 'count' },
};

let space: SpaceRef;
let spaceAdmin: Person;
let spaceMember: Person;

/** A live R25 Form saved as a callout template by `actor`. */
const formTemplate = async (tag: string, actor = spaceAdmin.actor): Promise<{ template: CapturedTemplate; liveFormId: string }> => {
  const live = await createLiveR25Form(space.id, tag, ADMIN);
  const template = await captureTemplate({ scope: space.id, kind: 'POST', source: live.id, displayName: `${tag}-${uid()}` }, actor);
  return { template, liveFormId: live.id };
};

beforeAll(async () => {
  space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId });
  [spaceAdmin, spaceMember] = await Promise.all([plainUser('r25-tpl-admin'), plainUser('r25-tpl-member')]);
  await seat(spaceAdmin, [space], ['admin']);
  await seat(spaceMember, [space]);
});

describe('R25 — a callout template carries a Poll (US5-AS5, FR-027)', () => {
  test('createTemplate (CALLOUT) keeps the poll title, options in order and settings, with no votes', async () => {
    const livePollId = await createPollPost(space.id, `poll-post-${uid()}`, POLL, ADMIN);
    const liveOptions = pollOptionIds((await postAs(livePollId))!);
    expect((await vote(livePollId, [liveOptions[0]], spaceMember.actor)).error).toBeUndefined();
    expect((await postAs(livePollId))!.content.totalVotes).toBe(1);

    const template = await captureTemplate({ scope: space.id, kind: 'POST', source: livePollId, displayName: `poll-tpl-${uid()}` }, spaceAdmin.actor);

    // Read back what was stored, not what the create answered.
    expect((await GetTemplateById(template.id)).data?.lookup.template?.type).toBe('POST');
    const poll = (await postAs(template.body.id))!;
    expect(poll.contentKind).toBe('poll');
    expect(pollShape(poll)).toEqual(POLL);
    expect(poll.content.totalVotes).toBe(0);
    for (const id of pollOptionIds(poll)) expect(liveOptions).not.toContain(id);
    // TPL-13: a definition, not a live post — no comments room.
    expect(poll.room).toBeNull();
    // The live poll keeps its vote.
    expect((await postAs(livePollId))!.content.totalVotes).toBe(1);
  });
});

describe('R25 — a callout template carries a Form (US5-AS1/AS2, FR-025–FR-027)', () => {
  test('createTemplate (CALLOUT) keeps the Form title, description, questions (types, options, required) and settings', async () => {
    const { template, liveFormId } = await formTemplate('form-tpl');

    const form = (await postAs(template.body.id))!;
    expect(form.contentKind).toBe('form');
    expect(form.responseKind).toBe('form_response');
    expect(formShape(form)).toEqual(expectedFormShape(R25_FORM_QUESTIONS, R25_FORM_SETTINGS));
    expect(form.id).not.toBe(liveFormId);
    expect(form.room).toBeNull();
  });
});

describe('R25 — a template Form never accepts responses (US5-AS6, FR-027b)', () => {
  // FIXED DEFECT (seen 2026-12-08 on develop 78226a9): a template Form accepts a response. Sent
  // `createPost(parent: <the template's Form>, form_response blueprint)` as the platform admin: answered with the new
  // response post, and the template Form then lists one response. The rule (TPL-13, FR-027b; legacy code
  // FORM_TEMPLATE_NOT_RESPONDABLE): refused, and the template keeps no response.
  // Needs a ruling: which Phoenix code the refusal carries; the case accepts VALIDATION or FORBIDDEN until one is named.
  // Issue: alkem-io/server-go#175 (filed 2026-12-14).
  // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
  test('submitCalloutFormResponse on a callout template Form is refused with FORM_TEMPLATE_NOT_RESPONDABLE', async () => {
    const { template } = await formTemplate('form-norespond', ADMIN);
    const form = (await postAs(template.body.id))!;

    const result = await submitFormResponseRaw(form.id, answersTo(form), ADMIN, 'members');

    expect([PhoenixErrorCode.VALIDATION, PhoenixErrorCode.FORBIDDEN]).toContain(errorCode(result));
    expect(await responsesOf(form.id, ADMIN)).toHaveLength(0);
  });

  test('positive control: the same definition on a live Post accepts the same answers from the same persona', async () => {
    const live = await createLiveR25Form(space.id, 'form-live', ADMIN);
    const form = (await postAs(live.id))!;

    const responseId = await submitFormResponse(form.id, answersTo(form), ADMIN, 'members');

    expect((await responsesOf(form.id, ADMIN)).map(r => r.id)).toEqual([responseId]);
  });
});

describe('R25 — a template Form definition is edited by the template admin (FR-027b, R25d)', () => {
  let template: CapturedTemplate;

  beforeAll(async () => {
    ({ template } = await formTemplate('form-edit'));
  });

  test('a space member (no UPDATE on the template) cannot edit the template Form, and it is left unchanged', async () => {
    // The member reads the library, so the refusal is about the edit, not about seeing the template.
    expect((await postAs(template.body.id, spaceMember.actor))?.id).toBe(template.body.id);

    const result = await updatePost(template.body.id, { responseDefaults: { title: 'Hijacked title', questions: [] } }, spaceMember.actor);

    expect(errorCode(result)).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(formShape((await postAs(template.body.id))!)).toEqual(expectedFormShape(R25_FORM_QUESTIONS, R25_FORM_SETTINGS));
  });

  test('positive control: the template admin (space admin) edits the title, a question and a setting', async () => {
    const before = (await postAs(template.body.id))!;
    const questions = before.responseDefaults.questions.map((q: any, index: number) => (index === 0 ? { ...q, prompt: 'What is your full name?' } : q));

    const result = await updatePost(
      template.body.id,
      {
        responseDefaults: { ...before.responseDefaults, title: 'Intake form v2', questions },
        responsePolicy: { ...before.responsePolicy, accept_new: false },
      },
      spaceAdmin.actor
    );

    expect(result.error, JSON.stringify(result.error)).toBeUndefined();
    const expected = expectedFormShape(R25_FORM_QUESTIONS, { ...R25_FORM_SETTINGS, title: 'Intake form v2', state: 'CLOSED' });
    expected.questions[0].prompt = 'What is your full name?';
    expect(formShape((await postAs(template.body.id))!)).toEqual(expected);
  });
});

describe('R25 — a Form callout template is removed like any template (server#6435)', () => {
  test('deleteTemplate by the template admin removes the Form template: it can no longer be read', async () => {
    const { template, liveFormId } = await formTemplate('form-delete');
    // Control: before the delete it is listed and reads back with its Form.
    expect(await templateIds(space.id, 'POST')).toContain(template.id);
    expect((await postAs(template.body.id))?.contentKind).toBe('form');

    const refused = await deleteTemplate(template.id, spaceMember.actor);
    expect(refused.error?.errors[0]?.code).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(await templateIds(space.id, 'POST')).toContain(template.id);

    const deleted = await deleteTemplate(template.id, spaceAdmin.actor);

    expect(deleted.error, JSON.stringify(deleted.error)).toBeUndefined();
    expect(deleted.data?.deleteTemplate.id).toBe(template.id);
    expect(await templateIds(space.id, 'POST')).not.toContain(template.id);
    expect((await GetTemplateById(template.id)).data?.lookup.template ?? null).toBeNull();
    expect(await postAs(template.body.id)).toBeNull();
    // The live Form the template was made from is still there.
    expect((await readNode(liveFormId, ADMIN)).data?.node?.id).toBe(liveFormId);
  });
});
