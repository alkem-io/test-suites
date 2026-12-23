/**
 * workspace#080, ruling R25 (server#6435) — US5-AS3/AS5/AS6, FR-027 / FR-027a / FR-027b.
 *
 * A space template made from a space that holds a voted Poll and an answered Form keeps both DEFINITIONS and nothing
 * else: no votes, no responses, no poll status. A space or subspace created from that template — and a space the
 * template is applied to — gets a Poll that is OPEN with no votes and a Form with the same questions and settings,
 * new question ids and no responses. Only the template may carry a Form into a new space: a Form in the create
 * request itself is refused. A Form inside a template never accepts a response.
 * Rules: docs/qa/server-rebuild/knowledge/templates.md TPL-13, TPL-18, TPL-19, TPL-23, TPL-27; legacy file of the
 * same name (first commit dffbaf09).
 *
 * Phoenix (seen 2026-12-08 on develop 78226a9): a space template is `createTemplate(scope, kind: SPACE, source)`,
 * its content space is `Template.body`, a new space from it is `createSpace({ template })`, and
 * `updateCollaborationFromSpaceTemplate` with addCallouts is `applyTemplate(target, template, 'add')`.
 * Where Phoenix differs from a rule the rule stays as the assertion in a skipped case with its label.
 *
 * PRODUCT RULING P13 (confirmed 2026-12-14): "polls and forms start open, without votes or answers, and forms get
 * fresh question ids." Not chosen: "keep their open or closed state". For the Form this replaces R25's "the state is
 * copied as it is": a Form that was CLOSED in the source is OPEN in the template and in every space made from it. Its
 * other settings still travel as they are. Phoenix copies the poll status, the Form state and the question ids; those
 * cases are skipped as Phoenix defects against the ruling.
 */
import { applyTemplate, createSpace, errorCode, execute, listSpaces, PhoenixErrorCode, readSpace, setPollStatus, TestUser, TestUserManager, vote } from '@alkemio/tests-lib';
import { createFormPost, createFormPostRaw, formDefinition, responsesOf, submitFormResponse, submitFormResponseRaw, type FormSettingsInit } from '../../callout/phoenix-posts.helpers';
import { plainUser, type Person } from '../../_support/platform-users';
import { newSpace, seat, uid, urlState, type SpaceRef } from '../../journey/conversion/move.support';
import { R25_FORM_QUESTIONS, R25_FORM_SETTINGS } from '../poll-form-template.request.params';
import { answersTo, createPollPost, expectedFormShape, formIds, formShape, pollOptionIds, pollShape, type PollDefinition } from '../poll-form-template.support';
import { captureTemplate, captureTemplateRaw, postAs, postsByName, type CapturedTemplate, type PostRead } from '../template-capture.support';

const ADMIN = TestUser.GLOBAL_ADMIN;

const POLL: PollDefinition = {
  question: 'Where should we meet?',
  options: ['Amsterdam', 'Berlin', 'Copenhagen'],
  settings: { min: 1, max: 2, allow_add: true, results_visibility: 'visible', results_detail: 'percentage' },
};
// A second poll that stays OPEN in the source, for the cases that need a poll a person can vote on.
const OPEN_POLL: PollDefinition = { question: 'Which day?', options: ['Monday', 'Tuesday'], settings: { ...POLL.settings, max: 1 } };

// Non-default settings except the state (OPEN is the default); CLOSED_FORM holds the other class of every setting,
// CLOSED included. Ruling P13: a copy starts OPEN (REOPENED_FORM); every other setting is copied as it is.
const FORM: FormSettingsInit = { ...R25_FORM_SETTINGS, title: 'Event registration', description: 'Register for the meetup' };
const CLOSED_FORM: FormSettingsInit = {
  title: 'Closed registration',
  description: 'Registration has closed',
  visibility: 'ADMINS',
  mode: 'SINGLE',
  state: 'CLOSED',
  defaultCollapsed: false,
};

const REOPENED_FORM: FormSettingsInit = { ...CLOSED_FORM, state: 'OPEN' };
/** A Form's shape without its open / closed state, for the settings that travel as they are. */
const besidesState = (shape: ReturnType<typeof formShape>) => ({ ...shape, policy: { ...shape.policy, accept_new: undefined } });

let account: string;
let space: SpaceRef;
let source: SpaceRef;
let voter: Person;
let template: CapturedTemplate;
const names = { poll: `src-poll-${uid()}`, openPoll: `src-open-poll-${uid()}`, form: `src-form-${uid()}`, closedForm: `src-closed-form-${uid()}` };
let sourcePosts: Record<string, PostRead>;

/** The four fixture posts of a space (the source, a template's content space, or a space made from the template). */
const fixturePosts = async (spaceId: string) => {
  const posts = await postsByName(spaceId);
  for (const name of Object.values(names)) expect(posts[name], `"${name}" in ${spaceId}`).toBeDefined();
  return { poll: posts[names.poll], openPoll: posts[names.openPoll], form: posts[names.form], closedForm: posts[names.closedForm] };
};

/** The definitions equal the source's; the posts and the poll options are new; nothing was voted or answered. */
const expectDefinitionsOnly = async (spaceId: string) => {
  const copy = await fixturePosts(spaceId);

  expect(copy.poll.contentKind).toBe('poll');
  expect(pollShape(copy.poll)).toEqual(POLL);
  expect(copy.poll.content.totalVotes).toBe(0);
  expect(copy.poll.id).not.toBe(sourcePosts[names.poll].id);
  for (const id of pollOptionIds(copy.poll)) expect(pollOptionIds(sourcePosts[names.poll])).not.toContain(id);

  expect(copy.form.contentKind).toBe('form');
  expect(formShape(copy.form)).toEqual(expectedFormShape(R25_FORM_QUESTIONS, FORM));
  expect(copy.form.id).not.toBe(sourcePosts[names.form].id);
  expect(await responsesOf(copy.form.id, ADMIN)).toHaveLength(0);

  // The CLOSED Form keeps the other class of every setting. Its state is ruled apart (P13, skipped cases below).
  expect(besidesState(formShape(copy.closedForm))).toEqual(besidesState(expectedFormShape(R25_FORM_QUESTIONS, CLOSED_FORM)));
  expect(copy.closedForm.id).not.toBe(sourcePosts[names.closedForm].id);
  return copy;
};

/** The subspaces of a space (`Space.subspaces` lists only those the reader is a member of; `spaces(parent)` lists all). */
const subspaceIds = async (parent: string): Promise<string[]> => {
  const res = await listSpaces(ADMIN, { parent }, 500);
  if (res.error) throw new Error(`subspaces of ${parent}: ${JSON.stringify(res.error)}`);
  return res.data!.spaces.edges.map(e => e.node.id).sort();
};

/** A create-space blueprint that carries a post of its own next to the space. */
const blueprintWithPost = (displayName: string, post: { displayName: string; data: Record<string, unknown> }) => ({
  v: 1,
  root: 's',
  nodes: [
    { key: 's', parent: null, type: 'space', profile: { display_name: displayName } },
    { key: 'p', parent: 's', type: 'post', profile: { display_name: post.displayName }, data: { settings: {}, response_policy: {}, ...post.data }, attributes: [] },
  ],
  labels: [],
});
const formInRequest = () => ({
  displayName: `req-form-${uid()}`,
  data: { content_kind: 'form', response_kind: 'form_response', response_defaults: { title: 'Requested form', questions: formDefinition(R25_FORM_QUESTIONS) } },
});

beforeAll(async () => {
  account = (await TestUserManager.user(ADMIN)).accountId;
  space = await newSpace({ account });
  source = await newSpace({ parent: space.id });
  voter = await plainUser('r25-voter');
  await seat(voter, [space, source]);

  // A Poll with a vote, then CLOSED — so a copy that kept the status differs from the OPEN status a Poll made from a
  // template must start with …
  const pollId = await createPollPost(source.id, names.poll, POLL, ADMIN);
  const options = pollOptionIds((await postAs(pollId))!);
  const voted = await vote(pollId, [options[0], options[1]], voter.actor);
  if (voted.error) throw new Error(`fixture vote: ${JSON.stringify(voted.error)}`);
  const closed = await setPollStatus(pollId, 'close', ADMIN);
  if (closed.error) throw new Error(`fixture poll close: ${JSON.stringify(closed.error)}`);
  // … a Poll that stays OPEN …
  await createPollPost(source.id, names.openPoll, OPEN_POLL, ADMIN);
  // … a Form with a response …
  const form = await createFormPost(source.id, names.form, R25_FORM_QUESTIONS, FORM, ADMIN);
  await submitFormResponse(form.id, answersTo((await postAs(form.id))!), voter.actor, 'members');
  // … and a CLOSED Form with the other class of every setting.
  await createFormPost(source.id, names.closedForm, R25_FORM_QUESTIONS, CLOSED_FORM, ADMIN);

  sourcePosts = await postsByName(source.id);
  template = await captureTemplate({ scope: space.id, kind: 'SPACE', source: source.id, displayName: `space-tpl-${uid()}` });
});

describe('R25 — a space template keeps Poll and Form definitions only (FR-027)', () => {
  test('the template content space holds the poll (title, options in order, settings) with no votes', async () => {
    const { poll } = await fixturePosts(template.body.id);

    expect(pollShape(poll)).toEqual(POLL);
    expect(poll.content.totalVotes).toBe(0);
    expect(poll.id).not.toBe(sourcePosts[names.poll].id);
    for (const id of pollOptionIds(poll)) expect(pollOptionIds(sourcePosts[names.poll])).not.toContain(id);
    // TPL-13: a template post is a definition, not a live post — it has no comments room.
    expect(poll.room).toBeNull();
    expect(sourcePosts[names.poll].room?.id).toBeTruthy();
  });

  // PRODUCT RULING P13 (confirmed 2026-12-14): polls start open, without votes.
  // FIXED PHOENIX DEFECT against the ruling (seen 2026-12-08 on develop 78226a9): the capture copies the poll's status. The source poll was
  // CLOSED; the template's copy reads `content.status: "CLOSED"` (and `settings.status: "closed"`). The rule (TPL-19:
  // the template keeps the definition only; legacy asserted `status = OPEN` on the template's poll): no poll status
  // travels. No row in phoenix specs/000-domain-model/functional-changes.md signs the difference.
  // Filed as alkem-io/server-go#169. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
  test('the template content space holds the poll OPEN, whatever the status of the source poll', async () => {
    const { poll } = await fixturePosts(template.body.id);

    expect(sourcePosts[names.poll].content.status).toBe('CLOSED');
    expect(poll.content.status).toBe('OPEN');
  });

  test('the template content space holds the Form (questions, settings as-is) with no responses', async () => {
    const { form } = await fixturePosts(template.body.id);

    expect(form.contentKind).toBe('form');
    expect(formShape(form)).toEqual(expectedFormShape(R25_FORM_QUESTIONS, FORM));
    expect(form.id).not.toBe(sourcePosts[names.form].id);
    expect(form.responseCount).toBe(0);
    expect(await responsesOf(form.id, ADMIN)).toHaveLength(0);
  });

  // PRODUCT RULING P13 (confirmed 2026-12-14): "forms get fresh question ids".
  // FIXED PHOENIX DEFECT against the ruling (seen 2026-12-08 on develop 78226a9): a captured Form keeps the ids of the source's questions and
  // options — the template's `responseDefaults.questions[].id` (and `options[].id`) equal the source's, and so do those
  // of a Form made from the template. The rule (TPL-19: "fresh ids for polls and form questions"; legacy asserted that
  // no id of the template Form is an id of the source Form): new ids. Poll options do get new ids. No ledger row.
  // Filed as alkem-io/server-go#170. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
  test('the template Form carries none of the ids of the source Form', async () => {
    const { form } = await fixturePosts(template.body.id);

    expect(formIds(sourcePosts[names.form]).length).toBeGreaterThan(R25_FORM_QUESTIONS.length);
    // As many ids as the source, each one there and no two the same: a copy without ids, or with one id for all, is not "fresh ids".
    const copied = formIds(form);
    expect(copied).toHaveLength(formIds(sourcePosts[names.form]).length);
    expect(copied.every(Boolean)).toBe(true);
    expect(new Set(copied).size).toBe(copied.length);
    for (const id of copied) expect(formIds(sourcePosts[names.form])).not.toContain(id);
  });

  test('the template content space keeps the other class of every setting of the CLOSED Form, as-is', async () => {
    const { closedForm } = await fixturePosts(template.body.id);

    expect(besidesState(formShape(closedForm))).toEqual(besidesState(expectedFormShape(R25_FORM_QUESTIONS, CLOSED_FORM)));
    expect(closedForm.id).not.toBe(sourcePosts[names.closedForm].id);
  });

  // PRODUCT RULING P13 (confirmed 2026-12-14): forms start open; "keep their open or closed state" was not chosen.
  // FIXED DEFECT against the ruling (seen 2026-12-08 on develop 78226a9, when the old rule R25 was asserted and
  // passed): the template's copy of a CLOSED Form is CLOSED — its policy reads `accept_new: false`.
  // Issue: alkem-io/server-go#294 (filed 2026-12-16; still seen on develop efbd39c, the code of v1.4.0).
  // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
  test('the template content space holds the Form OPEN, though the source Form was CLOSED', async () => {
    const { closedForm } = await fixturePosts(template.body.id);

    expect(formShape(sourcePosts[names.closedForm]).policy.accept_new).toBe(false);
    expect(formShape(closedForm)).toEqual(expectedFormShape(R25_FORM_QUESTIONS, REOPENED_FORM));
  });

  test('positive control: the source keeps its vote, its CLOSED status and its response', async () => {
    const live = await fixturePosts(source.id);

    expect(live.poll.content.totalVotes).toBe(1);
    expect(live.poll.content.status).toBe('CLOSED');
    expect(await responsesOf(live.form.id, ADMIN)).toHaveLength(1);
  });
});

describe('R25 — a Form inside a template content space never accepts responses (US5-AS6, FR-027b)', () => {
  // FIXED DEFECT (seen 2026-12-08 on develop 78226a9): a Form inside a template accepts a response. Sent
  // `createPost(parent: <the Form in the template's content space>, form_response blueprint)` as the platform admin:
  // answered with the new response post, and the template Form then reads `responseCount: 1`. The rule (TPL-13,
  // FR-027b; legacy code FORM_TEMPLATE_NOT_RESPONDABLE): refused, and the template keeps no response.
  // Needs a ruling: which Phoenix code the refusal carries (Phoenix has no FORM_TEMPLATE_NOT_RESPONDABLE); the case
  // accepts VALIDATION or FORBIDDEN until one is named.
  // Issue: alkem-io/server-go#175 (filed 2026-12-14).
  // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
  test('submitCalloutFormResponse on the template content-space Form is refused with FORM_TEMPLATE_NOT_RESPONDABLE', async () => {
    const { form } = await fixturePosts(template.body.id);

    const result = await submitFormResponseRaw(form.id, answersTo(form), ADMIN, 'members');

    expect([PhoenixErrorCode.VALIDATION, PhoenixErrorCode.FORBIDDEN]).toContain(errorCode(result));
    expect(await responsesOf(form.id, ADMIN)).toHaveLength(0);
  });

  test('positive control: the source Form accepts the same answers from the same persona', async () => {
    const { form } = await fixturePosts(source.id);
    const before = (await responsesOf(form.id, ADMIN)).length;

    const responseId = await submitFormResponse(form.id, answersTo(form), ADMIN, 'members');

    const after = await responsesOf(form.id, ADMIN);
    expect(after.map(r => r.id)).toContain(responseId);
    expect(after).toHaveLength(before + 1);
  });

  // FIXED DEFECT (seen 2026-12-08 on develop 78226a9): a poll inside a template takes a vote. Sent
  // `vote(post: <the OPEN poll in the template's content space>, [first option])` as the platform admin: accepted, and
  // the template poll then reads `totalVotes: 1`. The rule (TPL-13): a template keeps a poll at zero votes.
  // Needs a ruling on the refusal code, as for the Form above.
  // Issue: alkem-io/server-go#175 (filed 2026-12-14).
  // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
  test('a vote on a poll in the template content space is refused and the poll stays at zero votes', async () => {
    const { openPoll } = await fixturePosts(template.body.id);
    expect(openPoll.content.status).toBe('OPEN');

    const result = await vote(openPoll.id, [pollOptionIds(openPoll)[0]], ADMIN);

    expect([PhoenixErrorCode.VALIDATION, PhoenixErrorCode.FORBIDDEN]).toContain(errorCode(result));
    expect((await postAs(openPoll.id))!.content.totalVotes).toBe(0);
  });

  // Refreshing a template from a space is served since the schema's `UpdateTemplateInput` has `source` (FC-D11,
  // signed 2026-11-15: "updateTemplate atomically replaces the whole template body from the source"; re-checked
  // 2026-12-14 on develop 3f4861a). Until then this was a PHOENIX GAP (seen 2026-12-08 on develop 78226a9), and the
  // call was sent as `updateTemplate(id:, source:)`, which the server answers 422; it is `updateTemplate(input:)`.
  /** A space template made from a subspace with no Form, then refreshed from the fixture source; the refreshed body's id. */
  const refreshedFromSource = async () => {
    const plain = await newSpace({ parent: space.id });
    const target = await captureTemplate({ scope: space.id, kind: 'SPACE', source: plain.id, displayName: `upd-from-space-${uid()}` });
    expect(Object.values(await postsByName(target.body.id)).map(p => p.contentKind)).not.toContain('form');

    const updated = await execute<any, any>(
      'mutation RefreshTemplate($id: UUID!, $source: UUID!) { updateTemplate(input: { id: $id, source: $source }) { node { id ... on Template { body { id } } } } }' as any,
      { id: target.id, source: source.id },
      ADMIN
    );
    expect(updated.error, JSON.stringify(updated.error)).toBeUndefined();
    expect((updated.data as any).updateTemplate.node.id).toBe(target.id);
    return (updated.data as any).updateTemplate.node.body.id as string;
  };

  // FC-D11: the whole body is replaced from the source — the Form the template did not have is there afterwards,
  // with the source's questions, a post of its own and no response.
  test('a template refreshed from a space by updateTemplate(source) takes over the Form of the source', async () => {
    const form = (await postsByName(await refreshedFromSource()))[names.form];

    expect(form, 'the refreshed template holds the Form').toBeDefined();
    expect(form.id).not.toBe(sourcePosts[names.form].id);
    expect(formShape(form)).toEqual(formShape(sourcePosts[names.form]));
    expect(await responsesOf(form.id, ADMIN)).toHaveLength(0);
  });

  // FIXED DEFECT (seen 2026-12-14 on develop 3f4861a): a Form that came into a template by a refresh takes a
  // response, as the captured one above does. Sent `updateTemplate(input: { id: <a space template with no Form>,
  // source: <the fixture space> })` as the platform admin: answered, and the template holds the Form. Then
  // `submitCalloutFormResponse` on that Form with valid answers: accepted, no error (the case expects VALIDATION or
  // FORBIDDEN). The rule (TPL-13; product, 2026-12-14, page entry N2): a form inside a template takes no answers.
  // Issue: alkem-io/server-go#175 (filed 2026-12-14).
  // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
  test('a Form brought into a template by updateTemplateFromSpace is refused with FORM_TEMPLATE_NOT_RESPONDABLE', async () => {
    const form = (await postsByName(await refreshedFromSource()))[names.form];
    expect(form, 'the refreshed template holds the Form').toBeDefined();

    const result = await submitFormResponseRaw(form.id, answersTo(form), ADMIN, 'members');

    expect([PhoenixErrorCode.VALIDATION, PhoenixErrorCode.FORBIDDEN]).toContain(errorCode(result));
    expect(await responsesOf(form.id, ADMIN)).toHaveLength(0);
  });
});

describe('R25 — a subspace created from the template (US5-AS3/AS5)', () => {
  let created: SpaceRef;

  beforeAll(async () => {
    const handle = uid('r25sub');
    const res = await createSpace({ parent: space.id, handle, displayName: `From template ${handle}`, template: template.id }, ADMIN);
    if (res.error) throw new Error(`createSpace from the template: ${JSON.stringify(res.error)}`);
    created = { id: res.data!.createSpace.node.id, handle, displayName: `From template ${handle}` };
  });

  test('holds the poll with the same options and 0 votes, and the Form with the same questions/settings and 0 responses', async () => {
    const copy = await expectDefinitionsOnly(created.id);
    // They are live posts, not template content: each has its comments room.
    expect(copy.poll.room?.id).toBeTruthy();
    expect(copy.form.room?.id).toBeTruthy();
  });

  // PRODUCT RULING P13 (confirmed 2026-12-14) confirms TPL-27: polls and forms start open.
  // FIXED PHOENIX DEFECT (seen 2026-12-08 on develop 78226a9): a poll made from a template arrives CLOSED when the poll the
  // template was made from was closed (`content.status: "CLOSED"`), and a vote on it answers VALIDATION. The rule
  // (TPL-27, 080 R25: "polls arrive open with no votes"): OPEN. Same on `applyTemplate(…, 'add')` and on a top-level
  // space made from the template (the copy of the template's poll, see the defect above).
  // Filed as alkem-io/server-go#169. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
  test('the poll of the new subspace is OPEN though the source poll was CLOSED, and takes a vote', async () => {
    const { poll } = await fixturePosts(created.id);

    expect(poll.content.status).toBe('OPEN');
    const voted = await vote(poll.id, [pollOptionIds(poll)[0]], ADMIN);
    expect(voted.error, JSON.stringify(voted.error)).toBeUndefined();
    expect((await postAs(poll.id))!.content.totalVotes).toBe(1);
  });

  // PRODUCT RULING P13 (confirmed 2026-12-14): forms start open, also the one that was CLOSED in the source.
  // FIXED DEFECT against the ruling: the state travels with the template (see the template case above).
  // Issue: alkem-io/server-go#294 (filed 2026-12-16; still seen on develop efbd39c, the code of v1.4.0).
  // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
  test('the Form of the new subspace is OPEN though the source Form was CLOSED, and takes a response', async () => {
    const { closedForm } = await fixturePosts(created.id);

    expect(formShape(closedForm)).toEqual(expectedFormShape(R25_FORM_QUESTIONS, REOPENED_FORM));
    const responseId = await submitFormResponse(closedForm.id, answersTo(closedForm), ADMIN, 'members');
    expect((await responsesOf(closedForm.id, ADMIN)).map(r => r.id)).toEqual([responseId]);
  });

  test('positive control: the new poll takes a vote and the new Form takes a response (they are live, not templates)', async () => {
    // The poll that was OPEN in the source (the CLOSED one is the skipped case above).
    const { openPoll, form } = await fixturePosts(created.id);
    expect(pollShape(openPoll)).toEqual(OPEN_POLL);
    expect(openPoll.content.totalVotes).toBe(0);

    const voted = await vote(openPoll.id, [pollOptionIds(openPoll)[0]], ADMIN);
    expect(voted.error, JSON.stringify(voted.error)).toBeUndefined();
    expect((await postAs(openPoll.id))!.content.totalVotes).toBe(1);

    const responseId = await submitFormResponse(form.id, answersTo(form), ADMIN, 'members');
    expect((await responsesOf(form.id, ADMIN)).map(r => r.id)).toEqual([responseId]);
    // The template the subspace came from is untouched by the vote and the response.
    const inTemplate = await fixturePosts(template.body.id);
    expect(inTemplate.openPoll.content.totalVotes).toBe(0);
    expect(await responsesOf(inTemplate.form.id, ADMIN)).toHaveLength(0);
  });
});

describe('R25 — updateCollaborationFromSpaceTemplate adds the Poll and the Form', () => {
  let target: SpaceRef;

  beforeAll(async () => {
    target = await newSpace({ parent: space.id });
  });

  test('the target holds neither before the update (control)', async () => {
    const kinds = Object.values(await postsByName(target.id)).map(p => p.contentKind);

    expect(kinds).not.toContain('poll');
    expect(kinds).not.toContain('form');
  });

  test('after the update the target holds a poll with no votes and a Form with no responses', async () => {
    const before = Object.keys(await postsByName(target.id));

    const result = await applyTemplate(target.id, template.id, 'add', ADMIN);

    expect(result.error, JSON.stringify(result.error)).toBeUndefined();
    await expectDefinitionsOnly(target.id);
    // "add" keeps what the target already held.
    expect(Object.keys(await postsByName(target.id))).toEqual(expect.arrayContaining(before));
  });
});

describe('R25 — only the template may carry a Form into a new subspace (FR-027a)', () => {
  test('a FORM in the create-subspace request itself is refused even when a template is used', async () => {
    const before = await subspaceIds(space.id);
    expect(before).toContain(source.id);
    const handle = uid('r25req');

    const result = await createSpace({ parent: space.id, handle, displayName: handle, template: template.id, blueprint: blueprintWithPost(handle, formInRequest()) }, ADMIN);

    // Legacy code FORM_FRAMING_NOT_ALLOWED; Phoenix answers the generic VALIDATION.
    expect(errorCode(result)).toBe(PhoenixErrorCode.VALIDATION);
    expect(await subspaceIds(space.id)).toEqual(before);
  });

  test('positive control: the same template without a post in the request creates the subspace with the template Form', async () => {
    const before = await subspaceIds(space.id);
    const handle = uid('r25ctl');

    const result = await createSpace({ parent: space.id, handle, displayName: handle, template: template.id }, ADMIN);

    expect(result.error, JSON.stringify(result.error)).toBeUndefined();
    const id = result.data!.createSpace.node.id;
    expect(await subspaceIds(space.id)).toEqual([...before, id].sort());
    expect((await fixturePosts(id)).form.contentKind).toBe('form');
  });

  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9): a create-space request cannot carry any post of its own. With or
  // without a template, a blueprint that holds a post next to the space answers VALIDATION "blueprint.nodes: one root
  // space" — also for a plain text post. Legacy accepted callouts in the create request (`calloutsData`) and refused
  // only a Form among them; this is the legacy positive control of the case above.
  test.skip('positive control: the same template with a NONE callout in the request creates the subspace with the template Form', async () => {
    const handle = uid('r25none');
    const plainName = `req-none-${uid()}`;

    const result = await createSpace(
      { parent: space.id, handle, displayName: handle, template: template.id, blueprint: blueprintWithPost(handle, { displayName: plainName, data: { content_kind: 'text' } }) },
      ADMIN
    );

    expect(result.error, JSON.stringify(result.error)).toBeUndefined();
    const posts = await postsByName(result.data!.createSpace.node.id);
    expect(Object.keys(posts)).toContain(plainName);
    expect(posts[names.form]?.contentKind).toBe('form');
  });
});

describe('R25 — the other template carriers carry a Form (FR-027a, R25c)', () => {
  // TPL-18: "A template can also be made from another space template." Was a PHOENIX GAP until 2026-12-08 (develop
  // 78226a9): `createTemplate(scope, kind: SPACE, source: <a template>)` answered FORBIDDEN for the platform admin.
  // Served since Wave 4 (6194fc6): passed twice on the local stack on 2026-12-10, re-enabled.
  test('createTemplateFromContentSpace copies the Form definition into the new template, never respondable', async () => {
    const copy = await captureTemplateRaw({ scope: space.id, kind: 'SPACE', source: template.id, displayName: `from-content-${uid()}` });

    expect(copy.error, JSON.stringify(copy.error)).toBeUndefined();
    const form = (await postsByName((copy.data as any).createTemplate.node.body.id))[names.form];
    expect(formShape(form)).toEqual(expectedFormShape(R25_FORM_QUESTIONS, FORM));
    expect(form.id).not.toBe((await fixturePosts(template.body.id)).form.id);
    expect(await responsesOf(form.id, ADMIN)).toHaveLength(0);
  });

  test('createTemplate (SPACE) accepts a FORM in its own content space, as a definition', async () => {
    // Phoenix makes a space template only from a live space; its content is then edited in place (TPL-23). The Form is
    // added straight into the content space of a template that holds none.
    const plain = await newSpace({ parent: space.id });
    const own = await captureTemplate({ scope: space.id, kind: 'SPACE', source: plain.id, displayName: `space-tpl-form-${uid()}` });
    expect(Object.values(await postsByName(own.body.id)).map(p => p.contentKind)).not.toContain('form');
    const displayName = `tpl-own-form-${uid()}`;

    const created = await createFormPostRaw(own.body.id, displayName, formDefinition(R25_FORM_QUESTIONS), FORM, ADMIN);

    expect(created.error, JSON.stringify(created.error)).toBeUndefined();
    const form = (await postsByName(own.body.id))[displayName];
    expect(formShape(form)).toEqual(expectedFormShape(R25_FORM_QUESTIONS, FORM));
    // A definition, not a live post: no comments room, no response. (That it refuses a response is the skipped
    // PHOENIX DEFECT case above.)
    expect(form.room).toBeNull();
    expect(form.responseCount).toBe(0);
    // The live subspace the template was made from did not get the Form.
    expect(Object.keys(await postsByName(plain.id))).not.toContain(displayName);
  });

  test('an L0 created from the template holds a poll with no votes and Forms as-is with no responses', async () => {
    const handle = uid('r25l0');

    const created = await createSpace({ account, handle, displayName: `L0 from template ${handle}`, template: template.id }, ADMIN);

    expect(created.error, JSON.stringify(created.error)).toBeUndefined();
    const id = created.data!.createSpace.node.id;
    expect(((await readSpace(id, ADMIN)).data!.node as any).parent).toBeNull();
    await expectDefinitionsOnly(id);
  });

  test('a FORM in the create-space (L0) request itself is refused even when a template is used', async () => {
    const handle = uid('r25l0req');

    const result = await createSpace({ account, handle, displayName: handle, template: template.id, blueprint: blueprintWithPost(handle, formInRequest()) }, ADMIN);

    expect(errorCode(result)).toBe(PhoenixErrorCode.VALIDATION);
    expect((await urlState(`/${handle}`)).node).toBeUndefined();
    // Control: the same request without the post creates the space at that address.
    const control = await createSpace({ account, handle, displayName: handle, template: template.id }, ADMIN);
    expect(control.error, JSON.stringify(control.error)).toBeUndefined();
    expect((await urlState(`/${handle}`)).node).toBe(control.data!.createSpace.node.id);
  });
});
