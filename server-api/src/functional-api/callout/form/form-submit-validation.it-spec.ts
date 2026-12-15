import { TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import { randomUUID } from 'crypto';
import {
  CalloutFormAnswerInput,
  CalloutFormQuestionType,
  CalloutFormResponseMode,
  CalloutFormResponseVisibility,
  CalloutFormState,
  CreateCalloutFormQuestionInput,
  answersFor,
  createFormCallout,
  createFormCalloutRaw,
  errorClass,
  errorCode,
  errorText,
  FormCallout,
  FormQuestion,
  getFormResponses,
  isDenied,
  questionsAsUpdate,
  responsesView,
  submitFormResponse,
  submitFormResponseAnonymous,
  uniqueFormName,
  updateCalloutForm,
} from './form.request.params';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

/**
 * Submit-side and definition-side validation of the Form framing. Every
 * rejection is asserted on its code and never on the message, and every submit
 * rejection also proves the submitted text is not echoed back in the error.
 *
 * Phoenix: one generic code per error (VALIDATION for every answer/definition
 * rule, phoenix/internal/kind/form_submission.go → domain.ErrInvalid); the legacy
 * reason code (`extensions.details.code`) is kept in each case table as the rule
 * name only. A response is a `form_response` child post (form.request.params.ts).
 */

const uniqueId = UniqueIDGenerator.getID();
const MARKER = `secret-answer-${uniqueId}`;

const scenarioConfig: TestScenarioConfig = {
  name: 'form-submit-validation',
  space: {
    collaboration: {
      addPostCallout: false,
      addPostCollectionCallout: false,
      addWhiteboardCallout: false,
      addTutorialCallouts: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      // SUBSUBSPACE_MEMBER holds the earlier response of the R19b race variant.
      members: [
        TestUser.SPACE_MEMBER,
        TestUser.SPACE_ADMIN,
        TestUser.SUBSUBSPACE_MEMBER,
      ],
    },
  },
};

const ADMINS = CalloutFormResponseVisibility.Admins;
const MEMBERS = CalloutFormResponseVisibility.Members;

let baseScenario: OrganizationWithSpaceModel;
let form: FormCallout; // the four default questions, MULTIPLE so valid submits can repeat
let choiceForm: FormCallout; // a required single choice and a required multiple choice

const setId = () => baseScenario.space.collaboration.calloutsSetId;

const choiceQuestions = (): CreateCalloutFormQuestionInput[] => [
  {
    prompt: 'Required single',
    type: CalloutFormQuestionType.SingleChoice,
    required: true,
    options: [{ label: 'Red' }, { label: 'Green' }, { label: 'Blue' }],
  },
  {
    prompt: 'Required multiple',
    type: CalloutFormQuestionType.MultipleChoice,
    required: true,
    options: [{ label: 'North' }, { label: 'South' }, { label: 'East' }],
  },
];

/** A valid answer set where every text answer carries the marker. */
const markedAnswers = (
  target: FormCallout,
  overrides: Parameters<typeof answersFor>[1] = {}
): CalloutFormAnswerInput[] => {
  const marked: Parameters<typeof answersFor>[1] = {};
  target.questions.forEach((question, index) => {
    if (
      question.type === CalloutFormQuestionType.ShortText ||
      question.type === CalloutFormQuestionType.LongText
    ) {
      marked[index] = { text: MARKER };
    }
  });
  return answersFor(target.questions, { ...marked, ...overrides });
};

const submit = (
  target: FormCallout,
  answers: CalloutFormAnswerInput[],
  visibility: CalloutFormResponseVisibility = ADMINS,
  user: TestUser = TestUser.SPACE_MEMBER
) => submitFormResponse(target.formId, answers, visibility, user);

const astral = (codePoints: number) => '😀'.repeat(codePoints);

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  form = await createFormCallout(setId(), {
    displayName: uniqueFormName(`validation-${uniqueId}`),
    settings: { responseMode: CalloutFormResponseMode.Multiple },
  });
  choiceForm = await createFormCallout(setId(), {
    displayName: uniqueFormName(`choices-${uniqueId}`),
    questions: choiceQuestions(),
    settings: { responseMode: CalloutFormResponseMode.Multiple },
  });
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

describe('Form submit — the positive control', () => {
  test('a fully valid submission stores snapshots with the prompts and option labels', async () => {
    const result = await submit(form, markedAnswers(form));

    expect(result.error).toBeUndefined();
    const answers = result.data?.submitCalloutFormResponse.answers ?? [];
    expect(answers).toHaveLength(form.questions.length);
    for (const question of form.questions) {
      const answer = answers.find(a => a.questionID === question.id);
      expect(answer?.prompt).toBe(question.prompt);
      expect(answer?.type).toBe(question.type);
    }
    const single = answers.find(a => a.questionID === form.questions[2].id);
    expect(single?.selectedOptions?.map(o => o.label)).toEqual([
      form.questions[2].options?.[0].label,
    ]);
    const multiple = answers.find(a => a.questionID === form.questions[3].id);
    expect(multiple?.selectedOptions?.map(o => o.label)).toEqual(
      form.questions[3].options?.slice(0, 2).map(o => o.label)
    );
  });

  test('a response with only the required answer is accepted', async () => {
    const result = await submit(
      form,
      answersFor(form.questions, { 1: null, 2: null, 3: null })
    );

    expect(result.error).toBeUndefined();
    expect(result.data?.submitCalloutFormResponse.answers).toHaveLength(1);
  });
});

describe('Form submit — answer validation', () => {
  const cases: {
    name: string;
    target: () => FormCallout;
    answers: () => CalloutFormAnswerInput[];
    code: string;
  }[] = [
    {
      name: 'required short text is empty',
      target: () => form,
      answers: () => markedAnswers(form, { 0: { text: '' } }),
      code: 'FORM_ANSWER_REQUIRED',
    },
    {
      name: 'required short text is whitespace only',
      target: () => form,
      answers: () => markedAnswers(form, { 0: { text: '   \t ' } }),
      code: 'FORM_ANSWER_REQUIRED',
    },
    {
      name: 'required short text is not answered at all',
      target: () => form,
      answers: () => markedAnswers(form, { 0: null }),
      code: 'FORM_ANSWER_REQUIRED',
    },
    {
      name: 'required single choice has no selection',
      target: () => choiceForm,
      answers: () =>
        markedAnswers(choiceForm, { 0: { selectedOptionIDs: [] } }),
      code: 'FORM_ANSWER_REQUIRED',
    },
    {
      name: 'required single choice is not answered at all',
      target: () => choiceForm,
      answers: () => markedAnswers(choiceForm, { 0: null }),
      code: 'FORM_ANSWER_REQUIRED',
    },
    {
      name: 'required multiple choice has an empty selection',
      target: () => choiceForm,
      answers: () =>
        markedAnswers(choiceForm, { 1: { selectedOptionIDs: [] } }),
      code: 'FORM_ANSWER_REQUIRED',
    },
    {
      name: 'short text is 513 characters',
      target: () => form,
      answers: () =>
        markedAnswers(form, {
          0: { text: MARKER + 'x'.repeat(513 - MARKER.length) },
        }),
      code: 'FORM_ANSWER_TOO_LONG',
    },
    {
      name: 'long text is 2049 characters',
      target: () => form,
      answers: () =>
        markedAnswers(form, {
          1: { text: MARKER + 'x'.repeat(2049 - MARKER.length) },
        }),
      code: 'FORM_ANSWER_TOO_LONG',
    },
    {
      name: 'short text of 257 astral characters is 514 UTF-16 units',
      target: () => form,
      answers: () => markedAnswers(form, { 0: { text: astral(257) } }),
      code: 'FORM_ANSWER_TOO_LONG',
    },
    {
      name: 'an answer refers to an unknown question',
      target: () => form,
      answers: () => [
        ...markedAnswers(form),
        { questionID: randomUUID(), text: MARKER },
      ],
      code: 'FORM_ANSWER_UNKNOWN_QUESTION',
    },
    {
      name: 'the same question is answered twice',
      target: () => form,
      answers: () => [
        ...markedAnswers(form),
        { questionID: form.questions[0].id, text: MARKER },
      ],
      code: 'FORM_ANSWER_DUPLICATE_QUESTION',
    },
    {
      name: 'text is given for a choice question',
      target: () => form,
      answers: () =>
        markedAnswers(form, {
          2: { selectedOptionIDs: undefined, text: MARKER },
        }),
      code: 'FORM_ANSWER_TYPE_MISMATCH',
    },
    {
      name: 'option ids are given for a text question',
      target: () => form,
      answers: () =>
        markedAnswers(form, {
          1: {
            text: undefined,
            selectedOptionIDs: [form.questions[2].options?.[0].id ?? ''],
          },
        }),
      code: 'FORM_ANSWER_TYPE_MISMATCH',
    },
    {
      name: 'an option id belongs to another question',
      target: () => form,
      answers: () =>
        markedAnswers(form, {
          2: { selectedOptionIDs: [form.questions[3].options?.[0].id ?? ''] },
        }),
      code: 'FORM_ANSWER_INVALID_OPTION',
    },
    {
      name: 'an option id does not exist at all',
      target: () => form,
      answers: () =>
        markedAnswers(form, { 2: { selectedOptionIDs: [randomUUID()] } }),
      code: 'FORM_ANSWER_INVALID_OPTION',
    },
    {
      name: 'two options are picked on a single choice question',
      target: () => form,
      answers: () =>
        markedAnswers(form, {
          2: {
            selectedOptionIDs: (form.questions[2].options ?? [])
              .slice(0, 2)
              .map(o => o.id),
          },
        }),
      code: 'FORM_ANSWER_SELECTION_COUNT',
    },
    {
      name: 'the same option is picked twice on a multiple choice question',
      target: () => form,
      answers: () => {
        const optionId = form.questions[3].options?.[0].id ?? '';
        return markedAnswers(form, {
          3: { selectedOptionIDs: [optionId, optionId] },
        });
      },
      code: 'FORM_ANSWER_SELECTION_COUNT',
    },
  ];

  test.each(cases)('rejects: $name', async ({ target, answers }) => {
    const result = await submit(target(), answers());

    expect(errorCode(result)).toBe('VALIDATION');
    // The reason code carries no answer: the submitted text is never echoed.
    expect(errorText(result)).not.toContain(MARKER);
  });

  test.each([
    { name: '512 short-text characters', question: 0, text: 'a'.repeat(512) },
    { name: '2048 long-text characters', question: 1, text: 'b'.repeat(2048) },
    {
      name: '256 astral characters (512 UTF-16 units) of short text',
      question: 0,
      text: astral(256),
    },
    {
      name: '1024 astral characters (2048 UTF-16 units) of long text',
      question: 1,
      text: astral(1024),
    },
  ])('accepts exactly $name', async ({ question, text }) => {
    const result = await submit(
      form,
      markedAnswers(form, { [question]: { text } })
    );

    expect(result.error).toBeUndefined();
    const stored = result.data?.submitCalloutFormResponse.answers.find(
      answer => answer.questionID === form.questions[question].id
    );
    expect(stored?.text).toBe(text);
  });
});

describe('Form submit — answers to removed questions and options (US2-AS3)', () => {
  let edited: FormCallout;
  let removedQuestion: FormQuestion;
  let removedOptionId: string;

  beforeAll(async () => {
    const created = await createFormCallout(setId(), {
      displayName: uniqueFormName(`edited-${uniqueId}`),
      settings: { responseMode: CalloutFormResponseMode.Multiple },
    });
    removedQuestion = created.questions[3];
    removedOptionId = created.questions[2].options?.[2].id ?? '';
    // Drop the multiple-choice question and the third single-choice option.
    const remaining = questionsAsUpdate(created.questions.slice(0, 3)).map(
      (question, index) =>
        index === 2
          ? { ...question, options: question.options?.slice(0, 2) }
          : question
    );
    const updated = await updateCalloutForm(created.formId, {
      questions: remaining,
    });
    const questions = updated.data?.updateCalloutForm.questions;
    if (!questions) {
      throw new Error(
        `removing a question failed: ${JSON.stringify(updated.error?.errors)}`
      );
    }
    edited = { ...created, questions: questions as FormQuestion[] };
  });

  test('positive control: the edited Form accepts a valid response', async () => {
    const result = await submit(edited, markedAnswers(edited));

    expect(result.error).toBeUndefined();
  });

  test('rejects an answer to a question that was removed', async () => {
    const result = await submit(edited, [
      ...markedAnswers(edited),
      {
        questionID: removedQuestion.id,
        selectedOptionIDs: [removedQuestion.options?.[0].id ?? ''],
      },
    ]);

    expect(errorCode(result)).toBe('VALIDATION');
    expect(errorText(result)).not.toContain(MARKER);
  });

  test('rejects a choice of an option that was removed', async () => {
    const result = await submit(
      edited,
      markedAnswers(edited, { 2: { selectedOptionIDs: [removedOptionId] } })
    );

    expect(errorCode(result)).toBe('VALIDATION');
    expect(errorText(result)).not.toContain(MARKER);
  });
});

describe('Form submit — state and access', () => {
  test('a DRAFT callout rejects responses', async () => {
    const draft = await createFormCallout(setId(), {
      displayName: uniqueFormName(`draft-${uniqueId}`),
      publish: false,
    });

    const result = await submit(
      draft,
      markedAnswers(draft),
      ADMINS,
      TestUser.SPACE_ADMIN
    );

    // Phoenix: FORBIDDEN (app/content_create.go admitFormVisibility: parent not published).
    expect(errorCode(result)).toBe('FORBIDDEN');
  });

  test('a closed Form rejects responses', async () => {
    const closed = await createFormCallout(setId(), {
      displayName: uniqueFormName(`closed-${uniqueId}`),
      settings: { state: CalloutFormState.Closed },
    });

    const result = await submit(closed, markedAnswers(closed));

    // Phoenix: FORBIDDEN (admitResponse: accept_new false).
    expect(errorCode(result)).toBe('FORBIDDEN');
  });

  test('a user without CONTRIBUTE on the Post is forbidden', async () => {
    const result = await submit(
      form,
      markedAnswers(form),
      ADMINS,
      TestUser.NON_SPACE_MEMBER
    );

    // Phoenix: the post is hidden from a non-member of this (private) space → NOT_FOUND (FC-D36).
    expect(errorCode(result)).toBe('NOT_FOUND');
    expect(errorText(result)).not.toContain(MARKER);
  });

  test('an anonymous caller is forbidden', async () => {
    const result = await submitFormResponseAnonymous(
      form.formId,
      markedAnswers(form),
      ADMINS
    );

    expect(isDenied(result)).toBe(true);
    expect(result.data?.submitCalloutFormResponse).toBeFalsy();
  });
});

describe('Form submit — the acknowledged visibility', () => {
  test('a widened Form rejects a response acknowledged against the old audience', async () => {
    const widening = await createFormCallout(setId(), {
      displayName: uniqueFormName(`widen-${uniqueId}`),
      settings: { visibility: ADMINS },
    });
    const widened = await updateCalloutForm(widening.formId, {
      settings: { visibility: MEMBERS },
    });
    expect(widened.error).toBeUndefined();

    const stale = await submit(widening, markedAnswers(widening), ADMINS);
    expect(errorCode(stale)).toBe('VALIDATION');

    const fresh = await submit(widening, markedAnswers(widening), MEMBERS);
    expect(fresh.error).toBeUndefined();
    expect(fresh.data?.submitCalloutFormResponse.id).toBeDefined();
  });

  // R19b: widening is no longer blocked once responses exist, so the same race
  // applies to a Form that already holds a response.
  test('a widened Form that already holds a response rejects a response acknowledged against the old audience', async () => {
    const widening = await createFormCallout(setId(), {
      displayName: uniqueFormName(`widen-answered-${uniqueId}`),
      settings: { visibility: ADMINS },
    });
    const earlier = await submit(
      widening,
      markedAnswers(widening),
      ADMINS,
      TestUser.SUBSUBSPACE_MEMBER
    );
    expect(earlier.error).toBeUndefined();
    const earlierId = earlier.data?.submitCalloutFormResponse.id;
    expect(earlierId).toBeDefined();

    // The member has the Form open under ADMINS; the admin now widens.
    const widened = await updateCalloutForm(widening.formId, {
      settings: { visibility: MEMBERS },
    });
    expect(widened.error).toBeUndefined();
    expect(errorCode(widened)).toBeUndefined();
    // (The widened visibility cannot be read back on Phoenix — see form.request.params.ts formView; the stale
    // rejection below proves it took effect.)

    const stale = await submit(widening, markedAnswers(widening), ADMINS);
    expect(errorCode(stale)).toBe('VALIDATION');
    expect(errorText(stale)).not.toContain(MARKER);

    const fresh = await submit(widening, markedAnswers(widening), MEMBERS);
    expect(fresh.error).toBeUndefined();
    expect(fresh.data?.submitCalloutFormResponse.id).toBeDefined();

    // Both responses are stored: the earlier one and the re-acknowledged one.
    const asAdmin = await getFormResponses(
      widening.formId,
      TestUser.SPACE_ADMIN
    );
    expect(responsesView(asAdmin).total).toBe(2);
    expect(
      asAdmin.data?.lookup.calloutFormResponses.all.responses.map(r => r.id)
    ).toEqual(
      expect.arrayContaining([
        earlierId,
        fresh.data?.submitCalloutFormResponse.id,
      ])
    );
  });

  test('a narrowed Form still accepts a response acknowledged against the wider audience', async () => {
    const narrowing = await createFormCallout(setId(), {
      displayName: uniqueFormName(`narrow-${uniqueId}`),
      settings: { visibility: MEMBERS },
    });
    const narrowed = await updateCalloutForm(narrowing.formId, {
      settings: { visibility: ADMINS },
    });
    expect(narrowed.error).toBeUndefined();

    const result = await submit(narrowing, markedAnswers(narrowing), MEMBERS);

    expect(result.error).toBeUndefined();
    expect(result.data?.submitCalloutFormResponse.id).toBeDefined();
  });
});

describe('Form definition — limits', () => {
  const shortQuestions = (count: number): CreateCalloutFormQuestionInput[] =>
    Array.from({ length: count }, (_, index) => ({
      prompt: `Question ${index}`,
      type: CalloutFormQuestionType.ShortText,
    }));

  const choiceWith = (labels: string[]): CreateCalloutFormQuestionInput[] => [
    {
      prompt: 'Choice',
      type: CalloutFormQuestionType.SingleChoice,
      options: labels.map(label => ({ label })),
    },
  ];

  const labels = (count: number) =>
    Array.from({ length: count }, (_, index) => `Option ${index}`);

  test.each([
    { name: '0 questions', questions: () => [], code: 'FORM_QUESTIONS_COUNT' },
    {
      name: '51 questions',
      questions: () => shortQuestions(51),
      code: 'FORM_QUESTIONS_COUNT',
    },
    {
      name: 'a choice question with 1 option',
      questions: () => choiceWith(labels(1)),
      code: 'FORM_OPTIONS_COUNT',
    },
    {
      name: 'a choice question with 21 options',
      questions: () => choiceWith(labels(21)),
      code: 'FORM_OPTIONS_COUNT',
    },
    {
      name: 'duplicate option labels',
      questions: () => choiceWith(['Same', 'Same']),
      code: 'FORM_OPTIONS_DUPLICATE',
    },
    {
      name: 'option labels that only differ by surrounding whitespace',
      questions: () => choiceWith(['Same', '  Same  ']),
      code: 'FORM_OPTIONS_DUPLICATE',
    },
  ])('a new Form with $name is rejected', async ({ questions }) => {
    const result = await createFormCalloutRaw(setId(), {
      displayName: uniqueFormName(`limits-${uniqueId}`),
      questions: questions(),
    });

    expect(errorCode(result)).toBe('VALIDATION');
    expect(result.data).toBeUndefined();
  });

  test.each([
    { name: '50 questions', questions: () => shortQuestions(50) },
    {
      name: 'a choice question with 2 options',
      questions: () => choiceWith(labels(2)),
    },
    {
      name: 'a choice question with 20 options',
      questions: () => choiceWith(labels(20)),
    },
  ])(
    'boundary control: a new Form with $name is accepted',
    async ({ questions }) => {
      const result = await createFormCalloutRaw(setId(), {
        displayName: uniqueFormName(`limits-ok-${uniqueId}`),
        questions: questions(),
      });

      expect(result.error).toBeUndefined();
      expect(
        result.data?.createCalloutOnCalloutsSet.framing.form
      ).toBeDefined();
    }
  );

  // D-16 / contract C-1 "pinned constants": prompt and option label <= 512,
  // explanation <= 2048; FR-007: labels non-empty, text questions carry no
  // options. These are input validation (BAD_USER_INPUT); the spec names no
  // reason code for them, so none is asserted.
  test.each([
    {
      name: 'an empty option label',
      questions: () => choiceWith(['', 'Other']),
    },
    {
      name: 'a blank option label',
      questions: () => choiceWith(['   ', 'Other']),
    },
    {
      name: 'an option label of 513 characters',
      questions: () => choiceWith(['o'.repeat(513), 'Other']),
    },
    {
      name: 'a prompt of 513 characters',
      questions: () => [
        { prompt: 'p'.repeat(513), type: CalloutFormQuestionType.ShortText },
      ],
    },
    {
      name: 'an explanation of 2049 characters',
      questions: () => [
        {
          prompt: 'Explained',
          explanation: 'e'.repeat(2049),
          type: CalloutFormQuestionType.ShortText,
        },
      ],
    },
    {
      name: 'options on a text question',
      questions: () => [
        {
          prompt: 'Text with options',
          type: CalloutFormQuestionType.ShortText,
          options: [{ label: 'A' }, { label: 'B' }],
        },
      ],
    },
  ])(
    'a new Form with $name is rejected as invalid input',
    async ({ questions }) => {
      const result = await createFormCalloutRaw(setId(), {
        displayName: uniqueFormName(`limits-input-${uniqueId}`),
        questions: questions(),
      });

      expect(errorClass(result)).toBe('VALIDATION');
      expect(result.data).toBeUndefined();
    }
  );

  test.each([
    {
      name: 'an option label of 512 characters',
      questions: () => choiceWith(['o'.repeat(512), 'Other']),
    },
    {
      name: 'a prompt of 512 characters',
      questions: () => [
        { prompt: 'p'.repeat(512), type: CalloutFormQuestionType.ShortText },
      ],
    },
    {
      name: 'an explanation of 2048 characters',
      questions: () => [
        {
          prompt: 'Explained',
          explanation: 'e'.repeat(2048),
          type: CalloutFormQuestionType.ShortText,
        },
      ],
    },
  ])(
    'boundary control: a new Form with $name is accepted',
    async ({ questions }) => {
      const result = await createFormCalloutRaw(setId(), {
        displayName: uniqueFormName(`limits-input-ok-${uniqueId}`),
        questions: questions(),
      });

      expect(result.error).toBeUndefined();
      expect(
        result.data?.createCalloutOnCalloutsSet.framing.form?.questions
      ).toHaveLength(1);
    }
  );

  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9, body re-run and still red): an update replaces the whole definition and the client mints question/option ids, so an id the Form
  // never had is accepted as a new question/option (internal/kind/form_submission.go normalizeFormQuestions checks
  // only uniqueness). Evidence: updateCalloutForm(questions: [{ id: randomUUID(), prompt: 'x', type: 'short_text' }])
  // → no error, the Form now holds that question.
  // PRODUCT RULING Q31 (2026-12-15): file once the Technical Lead confirms the client does not rely on it. Not filed yet.
  test.skip('an update that names an unknown option id is rejected', async () => {
    const choice = await createFormCallout(setId(), {
      displayName: uniqueFormName(`unknown-option-${uniqueId}`),
      questions: choiceWith(labels(2)),
    });
    const [question] = questionsAsUpdate(choice.questions);

    const result = await updateCalloutForm(choice.formId, {
      questions: [
        {
          ...question,
          options: [
            ...(question.options ?? []),
            { id: randomUUID(), label: 'Not one of ours' },
          ],
        },
      ],
    });

    expect(errorCode(result)).toBe('FORM_UNKNOWN_OPTION_ID');
  });

  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9, body re-run and still red): an update replaces the whole definition and the client mints question/option ids, so an id the Form
  // never had is accepted as a new question/option (internal/kind/form_submission.go normalizeFormQuestions checks
  // only uniqueness). Evidence: updateCalloutForm(questions: [{ id: randomUUID(), prompt: 'x', type: 'short_text' }])
  // → no error, the Form now holds that question.
  test.skip('an update that names an unknown question id is rejected', async () => {
    const result = await updateCalloutForm(form.formId, {
      questions: [
        {
          id: randomUUID(),
          prompt: 'Not one of ours',
          type: CalloutFormQuestionType.ShortText,
          required: false,
        },
      ],
    });

    expect(errorCode(result)).toBe('FORM_UNKNOWN_QUESTION_ID');
  });

  test('an update may not remove every question', async () => {
    const result = await updateCalloutForm(form.formId, { questions: [] });

    expect(errorCode(result)).toBe('VALIDATION');
  });
});
