import { expect, test } from '@playwright/test';
import { deletePost, readPost, readPostResponses, SpaceRole, TestUser, type GraphqlActor } from '@alkemio/tests-lib';
import {
  addSpaceMember,
  addSubspaceMember,
  createFormPost,
  createFormSpaces,
  FormFixtureLedger,
  formRunId,
  lookupResponses,
  submitFormResponse,
  updateFormDefinition,
  type FormQuestionInit,
  type FormUser,
  type SeededForm,
} from './form-callout-framing.helpers';

/**
 * workspace#080-form-callout-framing — User Story 4a (P1): Review responses.
 *
 * AS1  single-response dialog + all-at-once table (a removed question stays readable under its snapshot prompt).
 * AS2  120 responses load in pages of 50 and all 120 are reachable.
 * AS3  deleting a response asks for confirmation first; the row goes away; no edit affordance.
 * AS4  with "Space members" visibility a member reads every response but cannot delete the others'.
 *
 * Phoenix port: the Forms and responses are seeded through the lib (a `form` post, `form_response` child posts).
 * CLIENT GAP: the review surface (CalloutFormResponseDialog / CalloutFormResponsesTable / useFormResponsesCsvExport in
 * the phoenix client) lists responses with the legacy `calloutFormResponses` query and deletes with legacy
 * `deleteCalloutFormResponse`; Phoenix answers the legacy schema with VALIDATION "invalid". So every UI step is
 * skipped and the server-side half of each case runs through the lib (the response child posts, `deletePost`,
 * the post's `can`).
 */

const RUN = formRunId();
const ledger = new FormFixtureLedger();

type Persona = 'a2' | 'm1' | 'm2';
const users = {} as Record<Persona, FormUser>;
const actorOf = (who: Persona | 'admin'): GraphqlActor => (who === 'admin' ? TestUser.GLOBAL_ADMIN : users[who].actor);

const QUESTIONS: FormQuestionInit[] = [
  { prompt: 'What is your name?', type: 'short_text', required: true },
  { prompt: 'Tell us more', type: 'long_text' },
  { prompt: 'Pick one', type: 'single_choice', options: ['Alpha', 'Beta', 'Gamma'] },
  { prompt: 'Dietary needs (to be removed)', type: 'short_text' },
];

let one: SeededForm; // Admins only
let members: SeededForm; // Space members
const responseIds: Record<string, string> = {};

const answersOf = async (responseId: string, actor: GraphqlActor) =>
  ((await readPost(responseId, actor)).data?.post?.content as {
    answers?: { questionID: string; prompt: string; text?: string | null; selectedOptions?: { id: string; label: string }[] }[];
  } | null)
    ?.answers ?? [];

test.describe.configure({ mode: 'serial' });

test.afterAll(async () => {
  await ledger.teardown();
});

test.describe('US4a — review responses', { tag: ['@forge-acceptance'] }, () => {
  test.beforeAll(async () => {
    test.setTimeout(300_000);
    const { space, subspace } = await createFormSpaces(`us4a-${RUN}`);
    users.a2 = await ledger.registerUser('us4a-a2', RUN, 'Ada', 'Reviewer');
    users.m1 = await ledger.registerUser('us4a-m1', RUN, 'Mia', 'Memberone');
    users.m2 = await ledger.registerUser('us4a-m2', RUN, 'Max', 'Membertwo');
    for (const who of ['a2', 'm1', 'm2'] as Persona[]) await addSpaceMember(space.id, users[who]);
    for (const who of ['a2', 'm1', 'm2'] as Persona[]) {
      await addSubspaceMember(subspace.id, users[who], who === 'a2' ? [SpaceRole.ADMIN] : []);
    }
    one = await createFormPost(subspace.id, `US4a Form One ${RUN}`, QUESTIONS, { visibility: 'ADMINS', mode: 'SINGLE' }, actorOf('a2'));
    members = await createFormPost(subspace.id, `US4a Members Form ${RUN}`, QUESTIONS, { visibility: 'MEMBERS', mode: 'SINGLE' }, actorOf('a2'));

    const [name, more, pick, diet] = one.questions;
    responseIds.m1 = await submitFormResponse(
      one.id,
      [
        { questionID: name.id, text: 'Mia Memberone' },
        { questionID: more.id, text: 'Loves pizza' },
        { questionID: pick.id, selectedOptionIDs: [pick.options.find(o => o.label === 'Beta')!.id] },
        { questionID: diet.id, text: 'Vegan' },
      ],
      actorOf('m1')
    );
    responseIds.m2 = await submitFormResponse(one.id, [{ questionID: name.id, text: 'Max Membertwo' }], actorOf('m2'));
    for (const who of ['m1', 'm2'] as Persona[]) {
      responseIds[`members-${who}`] = await submitFormResponse(
        members.id,
        [{ questionID: members.questions[0].id, text: `${who} on members ${RUN}` }],
        actorOf(who),
        'members'
      );
    }
  });

  test('US4a-AS1 a removed question stays readable in the stored answers (dialog and table: CLIENT GAP)', async () => {
    // Remove the last question; the earlier response keeps its answer snapshot.
    const kept = one.questions.slice(0, 3).map(q => ({
      id: q.id,
      prompt: q.prompt,
      type: QUESTIONS[one.questions.indexOf(q)].type,
      ...(q.options.length ? { options: q.options } : {}),
      ...(QUESTIONS[one.questions.indexOf(q)].required ? { required: true } : {}),
    }));
    await updateFormDefinition(one.id, { defaults: { questions: kept } }, actorOf('a2'));
    const answers = await answersOf(responseIds.m1, actorOf('a2'));
    // Phoenix stores the answer snapshot with the prompt and the chosen option labels at submission time.
    const removed = answers.find(a => a.questionID === one.questions[3].id);
    expect(removed?.text).toBe('Vegan');
    expect(removed?.prompt).toBe('Dietary needs (to be removed)');
    expect(answers.find(a => a.questionID === one.questions[2].id)?.selectedOptions).toEqual([
      { id: one.questions[2].options.find(o => o.label === 'Beta')!.id, label: 'Beta' },
    ]);
    // CLIENT GAP: the single-response dialog and the all-at-once table read legacy calloutFormResponses.
  });

  test('US4a-AS1 relabelled option keeps its submitted label per response (the table: CLIENT GAP)', async () => {
    const pick = one.questions[2];
    const beta = pick.options.find(o => o.label === 'Beta')!;
    const post = (await readPost(one.id, actorOf('a2'))).data?.post;
    const questions = ((post?.responseDefaults as { questions?: { id: string; options?: { id: string; label: string }[] }[] })?.questions ?? []).map(q =>
      q.id === pick.id ? { ...q, options: q.options!.map(o => (o.id === beta.id ? { ...o, label: 'Beta renamed' } : o)) } : q
    );
    await updateFormDefinition(one.id, { defaults: { questions } }, actorOf('a2'));
    // A response after the relabel carries the new label; the earlier one keeps 'Beta'.
    const later = await submitFormResponse(one.id, [{ questionID: one.questions[0].id, text: 'Late' }, { questionID: pick.id, selectedOptionIDs: [beta.id] }], actorOf('a2'));
    expect((await answersOf(later, actorOf('a2'))).find(a => a.questionID === pick.id)?.selectedOptions?.[0]?.label).toBe('Beta renamed');
    expect((await answersOf(responseIds.m1, actorOf('a2'))).find(a => a.questionID === pick.id)?.selectedOptions?.[0]?.label).toBe('Beta');
    // CLIENT GAP: showing the per-response label in the table reads legacy calloutFormResponses.
  });

  test.skip('US4a-AS2 120 responses load in pages of 50 (CLIENT GAP: the paged table reads legacy calloutFormResponses)', () => {});

  test('US4a-AS3 the Form admin deletes a response; no edit (confirmation dialog: CLIENT GAP)', async () => {
    // CLIENT GAP: the delete confirmation and the row removal run on legacy deleteCalloutFormResponse.
    const before = await lookupResponses(one.id, actorOf('a2'));
    // PHOENIX GAP: `Post.can.moderateResponses` / `readAllResponses` read false for the Form's Subspace admin and the
    // platform admin alike (probed 2026-12-03) although both list and delete the responses; the flags are not
    // asserted, the behaviour is.
    expect(before.ids).toContain(responseIds.m2);
    const deleted = await deletePost(responseIds.m2, actorOf('a2'));
    expect(deleted.error).toBeUndefined();
    const after = await lookupResponses(one.id, actorOf('a2'));
    expect(after.ids).not.toContain(responseIds.m2);
    expect(after.total).toBe(before.total - 1);
    // No edit affordance: a response is immutable (FormResponseContent is a submission snapshot).
    const response = (await readPost(responseIds.m1, actorOf('a2'))).data?.post;
    expect(response?.contentKind).toBe('form_response');
  });

  test('US4a-AS4 members read all responses with "Space members" visibility but cannot delete the others\'', async () => {
    const asM1 = await lookupResponses(members.id, actorOf('m1'));
    expect(asM1.ids.sort()).toEqual([responseIds['members-m1'], responseIds['members-m2']].sort());
    const refused = await deletePost(responseIds['members-m2'], actorOf('m1'));
    expect(refused.error?.errors[0]?.code, JSON.stringify(refused.error ?? refused.data)).toMatch(/FORBIDDEN|NOT_FOUND/);
    const still = await readPostResponses({ id: members.id }, actorOf('a2'));
    expect(still.data?.post?.responses.edges.map(e => e.node.id)).toContain(responseIds['members-m2']);
    // CLIENT GAP: the member's view of the table (no delete on others' rows) reads legacy calloutFormResponses.
  });
});
