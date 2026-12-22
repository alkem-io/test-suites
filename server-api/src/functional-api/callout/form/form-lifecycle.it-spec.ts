import {
  addToSpaceByInvitation,
  parkActor,
  ParkMode,
  queryHarnessDb,
  setRoles,
  SpaceRole,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
} from '@alkemio/tests-lib';
import { plainUser } from '../../_support/platform-users';
import { deleteCallout } from '../callouts.request.params';
import { randomUUID } from 'node:crypto';
import {
  answersFor,
  CalloutFormQuestionType,
  CalloutFormResponseMode,
  CalloutFormResponseVisibility,
  CalloutFormState,
  CreateCalloutFormSettingsInput,
  createFormCallout,
  deleteFormResponse,
  errorClass,
  errorCode,
  FormCallout,
  FormQuestion,
  getFormResponses,
  isDenied,
  isForbiddenByPolicy,
  questionsAsUpdate,
  responsesView,
  submitFormResponse,
  uniqueFormName,
  updateCalloutForm,
  getFormDefinition,
} from './form.request.params';
import { TestScenarioConfig, TestScenarioFactory, SpacePrivacyMode, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

/**
 * Lifecycle, concurrency and moderation of the Form framing: what may change
 * while responses exist (since R19 — response mode, visibility and answer type
 * all stay editable), what the submit lock guarantees under parallel
 * requests, and who may withdraw or delete which response.
 *
 * Phoenix: a Form is a `form` post and a response a `form_response` child post (form.request.params.ts). Rules
 * answer generic codes: a rejected answer or definition is VALIDATION; a closed Form, a SINGLE-mode repeat and an
 * unpublished Form are FORBIDDEN (app/content_create.go admitResponse / responseCapacity / admitFormVisibility).
 * The Form's visibility and response mode are not readable back (see formView), so their effect is proven by
 * behaviour; `canReadAll` is not asserted for readers (PHOENIX DEFECT, see getFormResponses).
 */

const uniqueId = UniqueIDGenerator.getID();

const ADMINS = CalloutFormResponseVisibility.Admins;
const MEMBERS = CalloutFormResponseVisibility.Members;
const SINGLE = CalloutFormResponseMode.Single;
const MULTIPLE = CalloutFormResponseMode.Multiple;

const scenarioConfig: TestScenarioConfig = {
  name: 'form-lifecycle',
  space: {
    collaboration: {
      addPostCallout: false,
      addPostCollectionCallout: false,
      addWhiteboardCallout: false,
      addTutorialCallouts: false,
    },
    settings: { privacy: { mode: SpacePrivacyMode.Public, allowPlatformSupportAsAdmin: false } },
    community: {
      // SUBSUBSPACE_ADMIN is the ex-admin creator of the moderation cases.
      admins: [TestUser.SPACE_ADMIN, TestUser.SUBSUBSPACE_ADMIN],
      members: [
        TestUser.SPACE_MEMBER,
        TestUser.SUBSPACE_MEMBER,
        TestUser.SPACE_ADMIN,
        TestUser.SUBSUBSPACE_ADMIN,
      ],
    },
  },
};

let baseScenario: OrganizationWithSpaceModel;

const setId = () => baseScenario.space.collaboration.calloutsSetId;

const newForm = (
  tag: string,
  settings: CreateCalloutFormSettingsInput = {},
  user: TestUser = TestUser.GLOBAL_ADMIN
) =>
  createFormCallout(
    setId(),
    { displayName: uniqueFormName(`${tag}-${uniqueId}`), settings },
    user
  );

/** Submits as `user` and returns the response id, or throws with the reason. */
const respond = async (
  form: FormCallout,
  visibility: CalloutFormResponseVisibility,
  user: TestUser = TestUser.SPACE_MEMBER
) => {
  const result = await submitFormResponse(
    form.formId,
    answersFor(form.questions),
    visibility,
    user
  );
  const id = result.data?.submitCalloutFormResponse.id;
  if (!id) {
    throw new Error(
      `${user} could not respond: ${JSON.stringify(
        result.error?.errors ?? result
      )}`
    );
  }
  return id;
};

const totalSeenByAdmin = async (form: FormCallout) =>
  responsesView(await getFormResponses(form.formId, TestUser.SPACE_ADMIN))
    .total;

const idsSeenByAdmin = async (form: FormCallout) =>
  (
    await getFormResponses(form.formId, TestUser.SPACE_ADMIN)
  ).data?.lookup.calloutFormResponses.all.responses.map(r => r.id) ?? [];

/** The viewer's own responses from a lookup result. */
const mineOf = (result: Awaited<ReturnType<typeof getFormResponses>>) =>
  result.data?.lookup.calloutFormResponses.mine ?? [];

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  // A second, unrelated space whose admin is NON_SPACE_MEMBER, for the IDOR cases.
  await TestScenarioFactory.createBaseScenario({
    name: 'form-other',
    space: { community: { admins: [TestUser.NON_SPACE_MEMBER], members: [TestUser.NON_SPACE_MEMBER] } },
  });
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

describe('Form lifecycle — SINGLE response mode under concurrency', () => {
  // The tests below share one Form and run in order: each leaves the state the
  // next one starts from.
  let form: FormCallout;

  beforeAll(async () => {
    form = await newForm('single', { responseMode: SINGLE });
  });

  // PHOENIX DEFECT (server-go#25, open; seen 2026-12-08 on develop 78226a9): the one-response limit is not held under
  // concurrency.
  // The submit counts the member's responses and then inserts, with no lock on the Form or the member
  // (phoenix internal/app/content_create.go responseCapacity → CountActorResponses, then the insert). What usually
  // stops the second insert is not the limit but the handle: a response has no title, so every response of a Form
  // asks for the handle "response", and a parallel insert collides on it (unique violation → CONFLICT). A submit
  // that counts before the first one commits and picks its handle after it gets "response-1" and is stored.
  // Evidence: 30 Forms × 3 members × 6 parallel submits each, local stack: 1 member-round of 90 stored two responses
  // (handles "response", "response-1"); the nightly run of 2026-12-07 hit it in this case ("expected 2 to be 1").
  // Spec 080 FR-014 / R19a (callout knowledge CAL-44): "one-per-member is a hard promise even under concurrency".
  // The case passes most of the time, so it is skipped rather than left to flake.
  // Re-checked 2026-12-14 on develop 3f4861a: it passed with the skip lifted, by timing — the defect is still there.
  // Since server-go c031cbb (10 December 2026) the count and the insert are one statement (create_graph.sql
  // InsertGraphBodyPost), with no lock; the server's own docs/spaces-and-content.md says "Concurrent statements can
  // still both see unfilled capacity before either commits."
  test.skip('five parallel submits by one member store exactly one response', async () => {
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () =>
        submitFormResponse(
          form.formId,
          answersFor(form.questions),
          ADMINS,
          TestUser.SPACE_MEMBER
        )
      )
    );

    const stored = attempts.filter(a => !a.error);
    const rejected = attempts.filter(a => a.error);
    expect(stored).toHaveLength(1);
    expect(rejected).toHaveLength(4);
    for (const attempt of rejected) {
      // A submit that loses the race is refused: CONFLICT when it collided, FORBIDDEN when it saw the stored one.
      expect(['CONFLICT', 'FORBIDDEN']).toContain(errorCode(attempt));
    }
    expect(await totalSeenByAdmin(form)).toBe(1);
  });

  // FIXED PHOENIX DEFECT (seen 2026-12-08 on develop 78226a9), the other side of the same handle collision: two DIFFERENT
  // members who submit their first response at the same moment do not both succeed — one is refused CONFLICT (20
  // of 20 Forms on the local stack; with three members submitting, 31 of 90 members stored nothing). The limit is
  // per member (CAL-44), so both must be stored.
  // Filed as alkem-io/server-go#203. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
  test('two members who submit at the same moment both store their response', async () => {
    const shared = await newForm('single-two-members', { responseMode: SINGLE });

    const attempts = await Promise.all(
      [TestUser.SPACE_MEMBER, TestUser.SUBSPACE_MEMBER].map(user =>
        submitFormResponse(shared.formId, answersFor(shared.questions), ADMINS, user)
      )
    );

    expect(attempts.map(a => errorCode(a))).toEqual([undefined, undefined]);
    expect(await totalSeenByAdmin(shared)).toBe(2);
  });

  // The limit without concurrency (the control of the two skipped cases above): one after the other, the first is
  // stored and the second is refused.
  test('a second submit by the same member is refused and one response is stored', async () => {
    await respond(form, ADMINS);

    const second = await submitFormResponse(form.formId, answersFor(form.questions), ADMINS, TestUser.SPACE_MEMBER);

    expect(errorCode(second)).toBe('FORBIDDEN');
    expect(await totalSeenByAdmin(form)).toBe(1);
    expect(mineOf(await getFormResponses(form.formId, TestUser.SPACE_MEMBER))).toHaveLength(1);
  });

  // Depends on the case above only for the one stored response of SPACE_MEMBER, which it reads from the Form.
  test('withdrawing lets the member respond again', async () => {
    const [existing] = mineOf(await getFormResponses(form.formId, TestUser.SPACE_MEMBER));
    expect(existing, 'the member holds one response').toBeDefined();
    const withdrawn = await deleteFormResponse(existing.id, TestUser.SPACE_MEMBER);
    expect(withdrawn.error).toBeUndefined();
    expect(await totalSeenByAdmin(form)).toBe(0);

    const again = await respond(form, ADMINS);

    expect(again).toBeDefined();
    expect(await totalSeenByAdmin(form)).toBe(1);
  });

  test('switching to MULTIPLE lets the same member respond a second time', async () => {
    const switched = await updateCalloutForm(form.formId, {
      settings: { responseMode: MULTIPLE },
    });
    expect(switched.error).toBeUndefined();

    await respond(form, ADMINS);

    const view = responsesView(
      await getFormResponses(form.formId, TestUser.SPACE_MEMBER)
    );
    expect(view.mine).toBe(2);
  });

  // R19a: MULTIPLE -> SINGLE is always allowed and keeps every response; the
  // SINGLE check at submit ("holds any response") does the rest.
  test('MULTIPLE back to SINGLE is allowed while a member holds two responses, and keeps both', async () => {
    const before = await totalSeenByAdmin(form);

    const switched = await updateCalloutForm(form.formId, {
      settings: { responseMode: SINGLE },
    });

    expect(switched.error).toBeUndefined();
    expect(errorCode(switched)).toBeUndefined();
    expect(
      mineOf(await getFormResponses(form.formId, TestUser.SPACE_MEMBER))
    ).toHaveLength(2);
    expect(await totalSeenByAdmin(form)).toBe(before);
  });

  test('under SINGLE a member holding two responses cannot submit a third', async () => {
    const rejected = await submitFormResponse(
      form.formId,
      answersFor(form.questions),
      ADMINS,
      TestUser.SPACE_MEMBER
    );

    expect(errorCode(rejected)).toBe('FORBIDDEN');
    expect(
      mineOf(await getFormResponses(form.formId, TestUser.SPACE_MEMBER))
    ).toHaveLength(2);
  });

  test('withdrawing one of the two still blocks a new submit', async () => {
    const [first] = mineOf(
      await getFormResponses(form.formId, TestUser.SPACE_MEMBER)
    );
    const withdrawn = await deleteFormResponse(first.id, TestUser.SPACE_MEMBER);
    expect(withdrawn.error).toBeUndefined();

    const rejected = await submitFormResponse(
      form.formId,
      answersFor(form.questions),
      ADMINS,
      TestUser.SPACE_MEMBER
    );

    expect(errorCode(rejected)).toBe('FORBIDDEN');
    expect(
      mineOf(await getFormResponses(form.formId, TestUser.SPACE_MEMBER))
    ).toHaveLength(1);
  });

  test('withdrawing the last one lets the member submit exactly one again', async () => {
    const [last] = mineOf(
      await getFormResponses(form.formId, TestUser.SPACE_MEMBER)
    );
    const withdrawn = await deleteFormResponse(last.id, TestUser.SPACE_MEMBER);
    expect(withdrawn.error).toBeUndefined();

    expect(await respond(form, ADMINS)).toBeDefined();

    expect(
      mineOf(await getFormResponses(form.formId, TestUser.SPACE_MEMBER))
    ).toHaveLength(1);
  });
});

describe('Form lifecycle — visibility changes', () => {
  // R19b: visibility changes freely in both directions and the current
  // setting applies to every response, past and future. SUBSPACE_MEMBER is a
  // member of this (L0) space, so under MEMBERS it reads every response.
  test('widening ADMINS to MEMBERS with a response applies to that response; narrowing back takes it away', async () => {
    const form = await newForm('widen', { visibility: ADMINS });
    const responseId = await respond(form, ADMINS);
    const reader = TestUser.SUBSPACE_MEMBER;
    const readerSees = async () => {
      const result = await getFormResponses(form.formId, reader);
      return {
        ids:
          result.data?.lookup.calloutFormResponses.all.responses.map(
            r => r.id
          ) ?? [],
        total: result.data?.lookup.calloutFormResponses.all.total,
      };
    };

    // Before: the member reads only their own rows (none).
    expect(await readerSees()).toEqual({ ids: [], total: 0 });

    const widened = await updateCalloutForm(form.formId, {
      settings: { visibility: MEMBERS },
    });
    expect(widened.error).toBeUndefined();
    expect(errorCode(widened)).toBeUndefined();

    // After: the earlier response, submitted under ADMINS, is now readable.
    expect(await readerSees()).toEqual({ ids: [responseId], total: 1 });

    // Positive control: a registered user who is not a member of this space
    // still reads only their own rows after the widening.
    expect(
      responsesView(
        await getFormResponses(form.formId, TestUser.NON_SPACE_MEMBER)
      )
    ).toEqual({
      mine: 0,
      total: 0,
      listed: 0,
      canReadAll: false,
      canModerate: false,
    });

    const narrowed = await updateCalloutForm(form.formId, {
      settings: { visibility: ADMINS },
    });
    expect(narrowed.error).toBeUndefined();

    expect(await readerSees()).toEqual({ ids: [], total: 0 });
  });

  test('positive control: the same widening is allowed while the Form has no response', async () => {
    const form = await newForm('widen-empty', { visibility: ADMINS });

    const allowed = await updateCalloutForm(form.formId, {
      settings: { visibility: MEMBERS },
    });

    expect(allowed.error).toBeUndefined();
    // Proven by behaviour (the visibility is not readable back): a member now reads a response.
    const responseId = await respond(form, MEMBERS);
    expect(
      (await getFormResponses(form.formId, TestUser.SUBSPACE_MEMBER)).data?.lookup.calloutFormResponses.all.responses.map(r => r.id)
    ).toEqual([responseId]);
  });

  test('narrowing MEMBERS to ADMINS is allowed even with responses', async () => {
    const form = await newForm('narrow', { visibility: MEMBERS });
    await respond(form, MEMBERS);

    const allowed = await updateCalloutForm(form.formId, {
      settings: { visibility: ADMINS },
    });

    expect(allowed.error).toBeUndefined();
    // Proven by behaviour: another member no longer reads the response.
    expect(responsesView(await getFormResponses(form.formId, TestUser.SUBSPACE_MEMBER)).listed).toBe(0);
  });
});

describe('Form lifecycle — editing the definition under existing responses', () => {
  test('a question type can change on a Form without responses', async () => {
    const form = await newForm('type-fresh');
    const changed = questionsAsUpdate(form.questions).map((question, index) =>
      index === 0
        ? { ...question, type: CalloutFormQuestionType.LongText }
        : question
    );

    const result = await updateCalloutForm(form.formId, { questions: changed });

    expect(result.error).toBeUndefined();
    expect(result.data?.updateCalloutForm.questions[0].type).toBe(
      CalloutFormQuestionType.LongText
    );
  });

  // R19c: the answer type can change at any time; stored answers keep their
  // snapshot (prompt, type, labels), new answers follow the new type.
  describe('answer type changes while responses exist', () => {
    let form: FormCallout;
    let responseId: string;

    const storedAnswer = async (questionID: string) => {
      const view = await getFormResponses(form.formId, TestUser.SPACE_ADMIN);
      return view.data?.lookup.calloutFormResponses.all.responses
        .find(r => r.id === responseId)
        ?.answers.find(a => a.questionID === questionID);
    };

    beforeAll(async () => {
      // MULTIPLE, so the new-type submissions below are not stopped by the
      // SINGLE check before the answers are validated.
      form = await newForm('type-change', { responseMode: MULTIPLE });
      responseId = await respond(form, ADMINS);
    });

    test('short text -> single choice with 2 options succeeds and the old answer keeps its text', async () => {
      const shortText = form.questions[0];
      const changed = questionsAsUpdate(form.questions).map(
        (question, index) =>
          index === 0
            ? {
                ...question,
                type: CalloutFormQuestionType.SingleChoice,
                options: [{ label: 'Yes' }, { label: 'No' }],
              }
            : question
      );

      const result = await updateCalloutForm(form.formId, {
        questions: changed,
      });

      expect(result.error).toBeUndefined();
      expect(errorCode(result)).toBeUndefined();
      const updated = result.data?.updateCalloutForm.questions ?? [];
      expect(updated[0].type).toBe(CalloutFormQuestionType.SingleChoice);
      expect(updated[0].options?.map(o => o.label)).toEqual(['Yes', 'No']);

      const answer = await storedAnswer(shortText.id);
      expect(answer?.type).toBe(CalloutFormQuestionType.ShortText);
      expect(answer?.text).toBe('a short answer');
      expect(answer?.prompt).toBe(shortText.prompt);
      expect(answer?.selectedOptions ?? []).toHaveLength(0);

      form = { ...form, questions: updated as FormQuestion[] };
    });

    test('a new submission must now answer that question with option ids', async () => {
      const mismatch = await submitFormResponse(
        form.formId,
        answersFor(form.questions, {
          0: { text: 'a short answer', selectedOptionIDs: undefined },
        }),
        ADMINS,
        TestUser.SPACE_MEMBER
      );
      expect(errorCode(mismatch)).toBe('VALIDATION');

      // Positive control: the same submission with an option id is stored.
      const stored = await submitFormResponse(
        form.formId,
        answersFor(form.questions),
        ADMINS,
        TestUser.SPACE_MEMBER
      );
      expect(stored.error).toBeUndefined();
      const answer = stored.data?.submitCalloutFormResponse.answers.find(
        a => a.questionID === form.questions[0].id
      );
      expect(answer?.type).toBe(CalloutFormQuestionType.SingleChoice);
      expect(answer?.selectedOptions?.map(o => o.label)).toEqual(['Yes']);
    });

    test('single choice -> long text is rejected while options are still sent', async () => {
      const changed = questionsAsUpdate(form.questions).map(
        (question, index) =>
          index === 2
            ? { ...question, type: CalloutFormQuestionType.LongText }
            : question
      );

      const result = await updateCalloutForm(form.formId, {
        questions: changed,
      });

      expect(errorCode(result)).toBe('VALIDATION');
    });

    test('single choice -> long text without options succeeds and the old answer keeps its option label', async () => {
      const singleChoice = form.questions[2];
      const changed = questionsAsUpdate(form.questions).map(
        (question, index) =>
          index === 2
            ? {
                ...question,
                type: CalloutFormQuestionType.LongText,
                options: undefined,
              }
            : question
      );

      const result = await updateCalloutForm(form.formId, {
        questions: changed,
      });

      expect(result.error).toBeUndefined();
      const updated = result.data?.updateCalloutForm.questions ?? [];
      expect(updated[2].type).toBe(CalloutFormQuestionType.LongText);

      const answer = await storedAnswer(singleChoice.id);
      expect(answer?.type).toBe(CalloutFormQuestionType.SingleChoice);
      expect(answer?.prompt).toBe(singleChoice.prompt);
      expect(answer?.selectedOptions?.map(o => o.label)).toEqual([
        singleChoice.options?.[0]?.label,
      ]);

      form = { ...form, questions: updated as FormQuestion[] };
    });

    test('text -> choice with a single option is rejected', async () => {
      const changed = questionsAsUpdate(form.questions).map(
        (question, index) =>
          index === 1
            ? {
                ...question,
                type: CalloutFormQuestionType.SingleChoice,
                options: [{ label: 'Only' }],
              }
            : question
      );

      const result = await updateCalloutForm(form.formId, {
        questions: changed,
      });

      expect(errorCode(result)).toBe('VALIDATION');
    });
  });

  test('removing an answered question keeps its snapshot in the old response', async () => {
    const form = await newForm('remove-answered');
    const responseId = await respond(form, ADMINS);
    const removed = form.questions[3];
    const remaining = questionsAsUpdate(form.questions).filter(
      question => question.id !== removed.id
    );

    const updated = await updateCalloutForm(form.formId, {
      questions: remaining,
    });
    expect(updated.error).toBeUndefined();
    expect(updated.data?.updateCalloutForm.questions).toHaveLength(3);

    const view = await getFormResponses(form.formId, TestUser.SPACE_ADMIN);
    const response = view.data?.lookup.calloutFormResponses.all.responses.find(
      r => r.id === responseId
    );
    const snapshot = response?.answers.find(a => a.questionID === removed.id);
    expect(snapshot?.prompt).toBe(removed.prompt);
    expect(snapshot?.selectedOptions?.map(o => o.label)).toEqual(
      removed.options?.slice(0, 2).map(o => o.label)
    );
  });

  test('toggling required is allowed with responses and binds new submissions only', async () => {
    const form = await newForm('required-toggle');
    const existing = await respond(form, ADMINS);
    const toggled = questionsAsUpdate(form.questions).map((question, index) =>
      index === 1 ? { ...question, required: true } : question
    );

    const result = await updateCalloutForm(form.formId, { questions: toggled });

    expect(result.error).toBeUndefined();
    expect(result.data?.updateCalloutForm.questions[1].required).toBe(true);
    // R9: a new submission must now answer the question ...
    const missing = await submitFormResponse(
      form.formId,
      answersFor(form.questions, { 1: null }),
      ADMINS,
      TestUser.SUBSPACE_MEMBER
    );
    expect(errorCode(missing)).toBe('VALIDATION');
    // ... while the response collected before the toggle is untouched.
    expect(await idsSeenByAdmin(form)).toEqual([existing]);
  });

  test('a plain member cannot edit the definition', async () => {
    const form = await newForm('member-edit');

    const result = await updateCalloutForm(
      form.formId,
      { settings: { state: CalloutFormState.Closed } },
      TestUser.SPACE_MEMBER
    );

    expect(isForbiddenByPolicy(result)).toBe(true);
  });
});

describe('Form lifecycle — closing and reopening', () => {
  test('a closed Form still lets the author withdraw, rejects new responses, and accepts them again once reopened', async () => {
    const form = await newForm('close-reopen', { responseMode: SINGLE });
    const responseId = await respond(form, ADMINS);

    const closed = await updateCalloutForm(form.formId, {
      settings: { state: CalloutFormState.Closed },
    });
    expect(closed.error).toBeUndefined();

    const withdrawn = await deleteFormResponse(
      responseId,
      TestUser.SPACE_MEMBER
    );
    expect(withdrawn.error).toBeUndefined();

    const rejected = await submitFormResponse(
      form.formId,
      answersFor(form.questions),
      ADMINS,
      TestUser.SPACE_MEMBER
    );
    expect(errorCode(rejected)).toBe('FORBIDDEN');

    const reopened = await updateCalloutForm(form.formId, {
      settings: { state: CalloutFormState.Open },
    });
    expect(reopened.error).toBeUndefined();

    expect(await respond(form, ADMINS)).toBeDefined();
  });
});

describe('Form lifecycle — deleting the Post', () => {
  test('the responses lookup fails once the Post is gone', async () => {
    const form = await newForm('delete-post');
    await respond(form, ADMINS);
    // Positive control: the lookup works and sees the response before deletion.
    expect(await totalSeenByAdmin(form)).toBe(1);

    const deleted = await deleteCallout(form.calloutId);
    expect(deleted.error).toBeUndefined();

    const after = await getFormResponses(form.formId, TestUser.GLOBAL_ADMIN);
    expect(after.error).toBeDefined();
    expect(after.data?.lookup?.calloutFormResponses).toBeUndefined();
  });

  test(
    'the response rows are removed with the Post',
    async () => {
      const form = await newForm('delete-rows');
      await respond(form, ADMINS);
      const count = async () =>
        (
          await queryHarnessDb<{ n: number }>(
            // Phoenix: a response is a post entity under the Form post.
            "SELECT count(*)::int AS n FROM entity WHERE parent_id = $1 AND entity_type = 'post'",
            [form.formId]
          )
        )[0].n;
      expect(await count()).toBe(1);

      const deleted = await deleteCallout(form.calloutId);
      expect(deleted.error).toBeUndefined();

      expect(await count()).toBe(0);
    }
  );
});

describe('Form lifecycle — who may delete which response', () => {
  let form: FormCallout;
  let responseId: string;
  let exAdminForm: FormCallout;

  beforeAll(async () => {
    form = await newForm('moderation', {
      visibility: MEMBERS,
      responseMode: MULTIPLE,
    });
    responseId = await respond(form, MEMBERS);

    // Created while an admin, then demoted before the cases run.
    exAdminForm = await newForm(
      'ex-admin',
      { visibility: MEMBERS, responseMode: MULTIPLE },
      TestUser.SUBSUBSPACE_ADMIN
    );
    const demoted = await setRoles(
      baseScenario.space.id,
      TestUserManager.users.subsubspaceAdmin.id,
      [SpaceRole.MEMBER],
      TestUser.GLOBAL_ADMIN
    );
    expect(demoted.error).toBeUndefined();
  });

  const stillThere = async () =>
    (await idsSeenByAdmin(form)).includes(responseId);

  /** The whole refusal a caller sees (Phoenix: message + code + path), with the sent id masked. */
  const refusalAsSeen = (
    result: Awaited<ReturnType<typeof deleteFormResponse>>,
    sentId: string
  ) => JSON.parse(JSON.stringify(result.error?.errors ?? []).split(sentId).join('<sent id>'));

  test('positive control: the response exists and the admin sees it', async () => {
    expect(await stillThere()).toBe(true);
  });

  test.each([
    {
      who: 'a member of the unrelated space (admin there)',
      user: TestUser.NON_SPACE_MEMBER,
    },
    {
      who: 'another member under MEMBERS visibility',
      user: TestUser.SUBSPACE_MEMBER,
    },
    { who: 'the ex-admin creator', user: TestUser.SUBSUBSPACE_ADMIN },
    {
      who: 'Global Support where support-as-admin is off',
      user: TestUser.GLOBAL_SUPPORT_ADMIN,
    },
  ])('$who cannot delete or withdraw it', async ({ user }) => {
    const attempt = await deleteFormResponse(responseId, user);

    // Phoenix: FORBIDDEN where the caller can see the response, NOT_FOUND where it is hidden (FC-D36); never a
    // failed sign-in.
    expect(isDenied(attempt)).toBe(true);
    expect(errorCode(attempt)).not.toBe('UNAUTHENTICATED');
    expect(await stillThere()).toBe(true);
  });

  // FR-020: visibility is enforced on every path that returns a response's
  // existence. A caller who may not moderate must not learn, from the shape of
  // the refusal — its code, its message or its details — whether a guessed id
  // is a real response (alkem-io/server#6591).
  test('a non-moderator gets the same refusal for an existing response id and an unknown one (FR-020, alkem-io/server#6591)', async () => {
    const unknownId = randomUUID();
    const unknown = await deleteFormResponse(
      unknownId,
      TestUser.NON_SPACE_MEMBER
    );
    const existing = await deleteFormResponse(
      responseId,
      TestUser.NON_SPACE_MEMBER
    );

    expect(unknown.error).toBeDefined();
    expect(existing.error).toBeDefined();
    // A signed-in non-moderator: two identical UNAUTHENTICATED refusals from a
    // failed login would otherwise pass this case.
    expect(isDenied(existing)).toBe(true);
    expect(errorCode(existing)).not.toBe('UNAUTHENTICATED');
    expect(errorClass(existing)).toBe(errorClass(unknown));
    expect(existing.error?.errors[0]?.message).toBe(
      unknown.error?.errors[0]?.message
    );
    expect(refusalAsSeen(existing, responseId)).toEqual(
      refusalAsSeen(unknown, unknownId)
    );
    expect(await stillThere()).toBe(true);
  });

  test('the ex-admin creator cannot delete a response on their own Form either', async () => {
    const otherResponse = await respond(exAdminForm, MEMBERS);

    const attempt = await deleteFormResponse(
      otherResponse,
      TestUser.SUBSUBSPACE_ADMIN
    );

    expect(isForbiddenByPolicy(attempt)).toBe(true);
    expect(await totalSeenByAdmin(exAdminForm)).toBe(1);
  });

  test('the ex-admin creator cannot delete their Form Post, and so its responses', async () => {
    const attempt = await deleteCallout(
      exAdminForm.calloutId,
      TestUser.SUBSUBSPACE_ADMIN
    );

    expect(isForbiddenByPolicy(attempt)).toBe(true);
    expect(await totalSeenByAdmin(exAdminForm)).toBe(1);
  });

  test('the parent space admin can delete it', async () => {
    const attempt = await deleteFormResponse(responseId, TestUser.SPACE_ADMIN);

    expect(attempt.error).toBeUndefined();
    expect(await stillThere()).toBe(false);
  });

  test('Global Admin can delete a response too', async () => {
    const fresh = await respond(form, MEMBERS);

    const attempt = await deleteFormResponse(fresh, TestUser.GLOBAL_ADMIN);

    expect(attempt.error).toBeUndefined();
    expect((await idsSeenByAdmin(form)).includes(fresh)).toBe(false);
  });
});

describe('Form lifecycle — an account deleted after responding', () => {
  // Spec 080 FR-030 (callout knowledge CAL-50): "When a respondent's account is deleted, the response stays, without
  // an author." Phoenix deletes a user with parkActor(id, SCRUB) (served since develop 78226a9).
  test('the response stays with its answers and no author', async () => {
    const form = await newForm('deleted-author', { visibility: MEMBERS });
    const leaver = await plainUser('form-author');
    await addToSpaceByInvitation(baseScenario.space.id, { id: leaver.id, actor: leaver.actor }, [SpaceRole.MEMBER], TestUser.GLOBAL_ADMIN);
    const submitted = await submitFormResponse(form.formId, answersFor(form.questions), MEMBERS, leaver.actor);
    const responseId = submitted.data?.submitCalloutFormResponse.id;
    expect(responseId, JSON.stringify(submitted.error)).toBeDefined();
    const rowSeenByAdmin = async () =>
      (await getFormResponses(form.formId, TestUser.GLOBAL_ADMIN)).data?.lookup.calloutFormResponses.all.responses.find(r => r.id === responseId);
    const before = await rowSeenByAdmin();
    // Positive control: while the account exists the response names its author.
    expect(before?.createdBy?.id).toBe(leaver.id);
    expect(before?.answers.length).toBe(form.questions.length);

    const deleted = await parkActor(leaver.id, ParkMode.Scrub, TestUser.GLOBAL_ADMIN);
    expect(deleted.error, JSON.stringify(deleted.error)).toBeUndefined();

    const after = await rowSeenByAdmin();
    expect(after).toBeDefined();
    expect(after?.createdBy).toBeNull();
    expect(after?.answers).toEqual(before?.answers);
  });
});

// alkem-io/server-go#208 in part (server-go#277, release 88): "A form's title and description are stored trimmed, a
// blank one as none; this is trimming only, no length limit." Release 88 does the trimming only. The limits are decided
// (PRODUCT RULING Q24, 2026-12-15: title at most 512 characters, description at most 2048) and came with server-go v1.5.0
// (Release 89); they are covered in form-presentation.it-spec.ts.
describe('a Form title and description are stored trimmed (server-go#208 in part)', () => {
  test('spaces around the title and the description are dropped; the text between is kept', async () => {
    const form = await createFormCallout(setId(), {
      displayName: uniqueFormName(`trim-${uniqueId}`),
      title: '  Sign  up here  ',
      description: '\n  Tell us who you are  \n',
    });

    expect(form.title).toBe('Sign  up here');
    expect(form.description).toBe('Tell us who you are');
  });

  test('a title and a description of spaces only are stored as none', async () => {
    const form = await createFormCallout(setId(), { displayName: uniqueFormName(`blank-${uniqueId}`), title: '   ', description: ' \n ' });

    // Read it back: the helper falls back to the creation answer when its own read fails, and that answer has no
    // title or description at all.
    const read = await getFormDefinition(form.calloutId);
    expect(read.error).toBeUndefined();
    const stored = read.data?.lookup.callout?.framing.form;
    // The questions prove the definition itself came back, not an empty stand-in.
    expect(stored?.questions.length).toBeGreaterThan(0);
    expect(stored?.title ?? null).toBeNull();
    expect(stored?.description ?? null).toBeNull();
  });
});
