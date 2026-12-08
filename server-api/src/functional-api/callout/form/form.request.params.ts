 
import {
  createPost,
  deletePost,
  execute,
  readPost,
  readViewer,
  setPlatformRoles,
  TestUser,
  UniqueIDGenerator,
  updatePost,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';
import { submitFormResponseRaw } from '../phoenix-posts.helpers';

/**
 * Form callout helpers on Phoenix, under the legacy names (templates/ and notifications/ import them).
 *
 * Phoenix model (phoenix/internal/kind/form*.go): a Form callout is a post of kind `form` whose
 * `response_defaults` hold the definition `{ title?, description?, default_collapsed?, questions }` and whose
 * `response_policy` holds the settings (`read: admins | all`, `max_per_contributor: 1` = SINGLE, `accept_new:
 * false` = CLOSED, `who: members`). A response is a child post of kind `form_response` with a `core.form_answers`
 * attribute; the server stores the answers as a snapshot `{ questionID, prompt, type, text?, selectedOptions? }`.
 * The legacy `formID` is the Form post's id (`FormCallout.formId === calloutId`).
 *
 * Errors: Phoenix answers a generic code (VALIDATION, FORBIDDEN, NOT_FOUND, CONFLICT, …) and keeps the reason in the
 * server log; there is no `extensions.details.code`. `errorCode` therefore returns the Phoenix code.
 */

// Legacy enums, valued as Phoenix stores them.
export const CalloutFormQuestionType = {
  ShortText: 'short_text',
  LongText: 'long_text',
  SingleChoice: 'single_choice',
  MultipleChoice: 'multiple_choice',
} as const;
export type CalloutFormQuestionType = (typeof CalloutFormQuestionType)[keyof typeof CalloutFormQuestionType];
export const CalloutFormResponseVisibility = { Admins: 'ADMINS', Members: 'MEMBERS' } as const;
export type CalloutFormResponseVisibility = (typeof CalloutFormResponseVisibility)[keyof typeof CalloutFormResponseVisibility];
export const CalloutFormResponseMode = { Single: 'SINGLE', Multiple: 'MULTIPLE' } as const;
export type CalloutFormResponseMode = (typeof CalloutFormResponseMode)[keyof typeof CalloutFormResponseMode];
export const CalloutFormState = { Open: 'OPEN', Closed: 'CLOSED' } as const;
export type CalloutFormState = (typeof CalloutFormState)[keyof typeof CalloutFormState];
/** Legacy RoleName → Phoenix space roles / platform roles. */
export const RoleName = {
  Admin: 'admin',
  Member: 'member',
  Lead: 'lead',
  PlatformSpacesReader: 'spaces-reader',
  PlatformSupport: 'support',
  PlatformContentFullAccess: 'content-full-access',
} as const;
export type RoleName = (typeof RoleName)[keyof typeof RoleName];

export type CreateCalloutFormQuestionInput = {
  id?: string;
  prompt: string;
  explanation?: string | null;
  type: CalloutFormQuestionType | string;
  required?: boolean;
  options?: { id?: string; label: string }[] | null;
};
export type CreateCalloutFormSettingsInput = {
  visibility?: CalloutFormResponseVisibility | string;
  responseMode?: CalloutFormResponseMode | string;
  state?: CalloutFormState | string;
  defaultCollapsed?: boolean | null;
};
export type UpdateCalloutFormInput = {
  title?: string | null;
  description?: string | null;
  questions?: CreateCalloutFormQuestionInput[];
  settings?: CreateCalloutFormSettingsInput;
};
export type CalloutFormAnswerInput = { questionID: string; text?: string | null; selectedOptionIDs?: string[] };

export type FormQuestion = {
  id: string;
  prompt: string;
  explanation?: string | null;
  type: CalloutFormQuestionType | string;
  required: boolean;
  options?: { id: string; label: string }[] | null;
};

export type FormCallout = {
  calloutId: string;
  /** Phoenix: the Form post id (same as `calloutId`). */
  formId: string;
  displayName: string;
  url: string;
  title: string | null;
  description: string | null;
  questions: FormQuestion[];
};

type AnyResult = { error?: { errors?: Array<{ code?: string; message?: string }> } } | undefined;

/** The Phoenix error code of a rejection (VALIDATION, FORBIDDEN, NOT_FOUND, CONFLICT, …). */
export const errorCode = (result: AnyResult | GraphqlResult<unknown>): string | undefined =>
  (result as AnyResult)?.error?.errors?.[0]?.code;

/** Same as `errorCode` on Phoenix (one code per error). */
export const errorClass = errorCode;

/** True when authorization refused it, or the target is hidden from the caller (FC-D36: NOT_FOUND). */
export const isDenied = (result: AnyResult | GraphqlResult<unknown>): boolean =>
  ['FORBIDDEN', 'NOT_FOUND', 'UNAUTHENTICATED'].includes(errorCode(result) ?? '');

/** True only for an authorization refusal of a visible target (FORBIDDEN). */
export const isForbiddenByPolicy = (result: AnyResult | GraphqlResult<unknown>): boolean =>
  errorCode(result) === 'FORBIDDEN';

/** The whole error payload as text — used to assert an answer never leaks. */
export const errorText = (result: AnyResult | GraphqlResult<unknown>): string =>
  JSON.stringify((result as AnyResult)?.error?.errors?.[0] ?? {});

// ---------------------------------------------------------------------------
// Definitions
// ---------------------------------------------------------------------------

/** One question of every type: required short, optional long, single 3, multiple 4. */
export const defaultFormQuestions = (): CreateCalloutFormQuestionInput[] => [
  { prompt: 'What is your name?', explanation: 'Your full name', type: CalloutFormQuestionType.ShortText, required: true },
  { prompt: 'Tell us more', type: CalloutFormQuestionType.LongText, required: false },
  {
    prompt: 'Pick one',
    type: CalloutFormQuestionType.SingleChoice,
    required: false,
    options: [{ label: 'Alpha' }, { label: 'Beta' }, { label: 'Gamma' }],
  },
  {
    prompt: 'Pick several',
    type: CalloutFormQuestionType.MultipleChoice,
    required: false,
    options: [{ label: 'One' }, { label: 'Two' }, { label: 'Three' }, { label: 'Four' }],
  },
];

export const uniqueFormName = (tag: string): string => `form-${tag}-${UniqueIDGenerator.getID()}`;

/** Gives every question and option an id (Phoenix: the client mints the UUIDs). */
export const withIds = (questions: CreateCalloutFormQuestionInput[]) =>
  questions.map(q => ({
    id: q.id ?? crypto.randomUUID(),
    prompt: q.prompt,
    type: q.type,
    ...(q.required ? { required: true } : {}),
    ...(q.explanation != null ? { explanation: q.explanation } : {}),
    ...(q.options ? { options: q.options.map(o => ({ id: o.id ?? crypto.randomUUID(), label: o.label })) } : {}),
  }));

/** The Phoenix response policy of legacy Form settings (merged over `current`). */
export const policyOf = (settings: CreateCalloutFormSettingsInput = {}, current: Record<string, unknown> = { read: 'admins', who: 'members', accept_new: true }) => {
  const policy: Record<string, unknown> = { ...current };
  if (settings.visibility) policy.read = settings.visibility === CalloutFormResponseVisibility.Members ? 'all' : 'admins';
  if (settings.state) policy.accept_new = settings.state !== CalloutFormState.Closed;
  if (settings.responseMode === CalloutFormResponseMode.Single) policy.max_per_contributor = 1;
  // Phoenix: an absent max falls back to the kind's default (one per contributor for a form, legacy SINGLE); an
  // explicit null is unlimited (app/content_create.go responseCapacity).
  if (settings.responseMode === CalloutFormResponseMode.Multiple) policy.max_per_contributor = null;
  return policy;
};

/** The legacy Form view of a Phoenix form post. */
export const formView = (post: any) => {
  const defaults = post?.responseDefaults ?? {};
  const policy = post?.responsePolicy ?? {};
  return {
    id: post?.id as string,
    title: (defaults.title ?? null) as string | null,
    description: (defaults.description ?? null) as string | null,
    questions: ((defaults.questions ?? []) as any[]).map(q => ({
      id: q.id,
      prompt: q.prompt,
      explanation: q.explanation ?? null,
      type: q.type,
      required: !!q.required,
      options: q.options ?? null,
    })) as FormQuestion[],
    settings: {
      // PHOENIX GAP: Post.responsePolicy never carries `read` (createPost moves it to the post's response audience,
      // app/content_create.go splitResponseAudience) and no Post field serves that audience, so the visibility is
      // null on read unless the policy echoes it. Likewise `max_per_contributor` is not echoed.
      visibility: (policy.read === 'all'
        ? CalloutFormResponseVisibility.Members
        : policy.read === 'admins'
          ? CalloutFormResponseVisibility.Admins
          : null) as CalloutFormResponseVisibility | null,
      responseMode: (!('max_per_contributor' in policy)
        ? null
        : policy.max_per_contributor === 1
          ? CalloutFormResponseMode.Single
          : CalloutFormResponseMode.Multiple) as CalloutFormResponseMode | null,
      state: policy.accept_new === false ? CalloutFormState.Closed : CalloutFormState.Open,
      defaultCollapsed: !!defaults.default_collapsed,
    },
  };
};

type FormCalloutOptions = {
  title?: string;
  description?: string;
  questions?: CreateCalloutFormQuestionInput[];
  settings?: CreateCalloutFormSettingsInput;
  displayName?: string;
  /** Publish at creation (default). */
  publish?: boolean;
  /** Legacy: extra contribution types. Phoenix: a Form post's only response kind is `form_response`; ignored. */
  contributionTypes?: unknown[];
};

const legacyCallout = (post: any) => ({
  id: post.id,
  framing: { type: 'FORM', profile: { displayName: post.about?.displayName, url: post.url }, form: formView(post) },
});

/** Creates a Form post. Returns `{ data: { createCalloutOnCalloutsSet } } | { error }`. */
export const createFormCalloutRaw = async (
  calloutsSetID: string,
  options: FormCalloutOptions = {},
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  const s = options.settings ?? {};
  const questions = withIds(options.questions ?? defaultFormQuestions());
  const result = await createPost(
    {
      parent: calloutsSetID,
      displayName: options.displayName ?? uniqueFormName('callout'),
      description: 'Form callout framing',
      kind: 'form',
      responseKind: 'form_response',
      publish: options.publish ?? true,
      data: {
        response_defaults: {
          ...(options.title !== undefined ? { title: options.title } : {}),
          ...(options.description !== undefined ? { description: options.description } : {}),
          ...(s.defaultCollapsed ? { default_collapsed: true } : {}),
          questions,
        },
      },
      responsePolicy: policyOf(s),
    },
    userRole
  );
  if (result.error) return { error: result.error, data: undefined };
  const id = (result.data as any).createPost.node.id as string;
  const read = await readPost(id, userRole);
  return { data: { createCalloutOnCalloutsSet: legacyCallout(read.data?.post ?? (result.data as any).createPost.node) }, error: undefined };
};

/** Creates (and by default publishes) a Form post; throws when creation fails. */
export const createFormCallout = async (
  calloutsSetID: string,
  options: FormCalloutOptions = {},
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<FormCallout> => {
  const created = await createFormCalloutRaw(calloutsSetID, options, userRole);
  const callout = created.data?.createCalloutOnCalloutsSet;
  if (!callout) throw new Error(`createFormCallout failed for ${String(userRole)}: ${JSON.stringify(created.error)}`);
  return {
    calloutId: callout.id,
    formId: callout.id,
    displayName: callout.framing.profile.displayName,
    url: callout.framing.profile.url,
    title: callout.framing.form.title,
    description: callout.framing.form.description,
    questions: callout.framing.form.questions,
  };
};

/** `{ data: { lookup: { callout: { framing: { type, form } } } } }` — callout null when hidden. */
export const getFormDefinition = async (calloutId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const result = await readPost(calloutId, userRole);
  if (result.error) return { error: result.error, data: undefined };
  const post = result.data.post;
  return {
    data: { lookup: { callout: post ? { id: post.id, framing: { type: 'FORM', form: formView(post) } } : null } },
    error: undefined,
  };
};

/**
 * Edits the Form: a full replacement of the definition (`responseDefaults`) and the settings (`responsePolicy`),
 * computed from the current post and the legacy partial input. `title`/`description`: undefined keeps, null or ''
 * clears. `defaultCollapsed`: undefined/null keeps.
 */
export const updateCalloutForm = async (
  formID: string,
  input: UpdateCalloutFormInput,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  const current = (await readPost(formID, TestUser.GLOBAL_ADMIN)).data?.post as any;
  const defaults: Record<string, unknown> = { ...(current?.responseDefaults ?? {}) };
  const setText = (key: 'title' | 'description', value: string | null | undefined) => {
    if (value === undefined) return;
    if (value === null || value === '') delete defaults[key];
    else defaults[key] = value;
  };
  setText('title', input.title);
  setText('description', input.description);
  if (input.questions) defaults.questions = withIds(input.questions);
  const collapsed = input.settings?.defaultCollapsed;
  if (collapsed === true) defaults.default_collapsed = true;
  if (collapsed === false) delete defaults.default_collapsed;
  const changesPolicy = !!(input.settings?.visibility || input.settings?.state || input.settings?.responseMode);
  const result = await updatePost(
    formID,
    {
      responseDefaults: defaults,
      ...(changesPolicy ? { responsePolicy: policyOf(input.settings, current?.responsePolicy ?? undefined) } : {}),
    },
    userRole
  );
  if (result.error) return { error: result.error, data: undefined };
  const read = await readPost(formID, TestUser.GLOBAL_ADMIN);
  return { data: { updateCalloutForm: formView(read.data?.post) }, error: undefined };
};

/** Turns a definition back into a full-replacement question list that keeps every id. */
export const questionsAsUpdate = (questions: FormQuestion[]): CreateCalloutFormQuestionInput[] =>
  questions.map(question => ({
    id: question.id,
    prompt: question.prompt,
    explanation: question.explanation ?? undefined,
    type: question.type,
    required: question.required,
    options: question.options?.map(option => ({ id: option.id, label: option.label })),
  }));

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

const RESPONSES = `query FormResponses($id: UUID!, $mine: Boolean) {
  post(id: $id) {
    id
    can { readAllResponses moderateResponses }
    content { ... on FormContent { responseCount myResponseCount } }
    responses(first: 100, mine: $mine) {
      totalCount
      edges { node { id createdAt author { id } content { ... on FormResponseContent { answers } } } }
    }
  }
}`;

/** A stored answer: the server's snapshot of the question at submit time. */
export type FormAnswerSnapshot = {
  questionID: string;
  prompt: string;
  type: string;
  text?: string | null;
  selectedOptions?: { id: string; label: string }[];
};
export type FormResponse = { id: string; createdDate: string; createdBy: { id: string } | null; answers: FormAnswerSnapshot[] };

const responseOf = (node: any): FormResponse => ({
  id: node.id as string,
  createdDate: node.createdAt as string,
  createdBy: node.author ? { id: node.author.id as string } : null,
  answers: (node.content?.answers ?? []) as FormAnswerSnapshot[],
});

/** Submits a response (legacy acknowledgedVisibility ADMINS/MEMBERS → admins/members). */
export const submitFormResponse = async (
  formID: string,
  answers: CalloutFormAnswerInput[],
  acknowledgedVisibility: CalloutFormResponseVisibility | string,
  userRole: GraphqlActor = TestUser.SUBSPACE_MEMBER
) => {
  const result = await submitFormResponseRaw(
    formID,
    answers as any,
    userRole,
    acknowledgedVisibility === CalloutFormResponseVisibility.Members ? 'members' : 'admins'
  );
  if (result.error) return { error: result.error, data: undefined };
  const id = (result.data as any).createPost.node.id as string;
  const read = await execute<any, any>(
    'query($id: UUID!) { post(id: $id) { id createdAt author { id } content { ... on FormResponseContent { answers } } } }',
    { id },
    userRole
  );
  const node = read.data?.post ?? { id };
  return { data: { submitCalloutFormResponse: responseOf(node) }, error: undefined };
};

export const deleteFormResponse = async (responseID: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const result = await deletePost(responseID, userRole);
  if (result.error) return { error: result.error, data: undefined };
  return { data: { deleteCalloutFormResponse: { id: result.data.deletePost.deletedId } }, error: undefined };
};

/**
 * The legacy `calloutFormResponses` lookup on Phoenix: `all` = the responses Phoenix lists to the reader (its
 * server-side read scope: every response for a reader of all, the reader's own otherwise); `mine` =
 * `responses(mine: true)`; `canReadAll` / `canModerate` = `PostCan.readAllResponses` / `.moderateResponses`.
 * PHOENIX DEFECT: those two flags answer false even for the space admin and the platform admin, who hold
 * READ_RESPONSES on the Form and see every response (local stack 2026-12-03), so specs prove read scope by the
 * listing and moderation by deleting, not by the flags. A hidden Form: an error (NOT_FOUND), like legacy's refusal.
 */
export const getFormResponses = async (formID: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN, _first?: number, _after?: string) => {
  const all = await execute<any, any>(RESPONSES, { id: formID, mine: false }, userRole);
  if (all.error) return { error: all.error, data: undefined };
  const post = all.data.post;
  if (!post) return { error: { status: 200, errors: [{ message: 'not found', code: 'NOT_FOUND' }] }, data: undefined };
  const mine = await execute<any, any>(RESPONSES, { id: formID, mine: true }, userRole);
  return {
    data: {
      lookup: {
        calloutFormResponses: {
          formID,
          canReadAll: !!post.can?.readAllResponses,
          canModerate: !!post.can?.moderateResponses,
          mine: ((mine.data?.post?.responses.edges ?? []) as any[]).map((e: any) => responseOf(e.node)),
          all: {
            total: post.responses.totalCount as number,
            responses: (post.responses.edges as any[]).map((e: any) => responseOf(e.node)),
          },
        },
      },
    },
    error: undefined,
  };
};

/** The viewer-scoped summary of a lookup, flattened for assertions. */
export const responsesView = (result: Awaited<ReturnType<typeof getFormResponses>>) => {
  const view = result.data?.lookup.calloutFormResponses;
  if (!view) throw new Error(`form responses returned no data: ${JSON.stringify(result.error ?? result)}`);
  return {
    mine: view.mine.length,
    total: view.all.total,
    listed: view.all.responses.length,
    canReadAll: view.canReadAll,
    canModerate: view.canModerate,
  };
};

// Anonymous / arbitrary-actor variants (Phoenix: cookie sessions, so "bearer" is any GraphqlActor).
export const getFormResponsesAnonymous = (formID: string) => getFormResponses(formID, 'anonymous');
export const submitFormResponseAnonymous = (formID: string, answers: CalloutFormAnswerInput[], ack: CalloutFormResponseVisibility | string) =>
  submitFormResponse(formID, answers, ack, 'anonymous');
export const deleteFormResponseAnonymous = (responseID: string) => deleteFormResponse(responseID, 'anonymous');
export const deleteFormResponseWithBearer = (responseID: string, actor: GraphqlActor) => deleteFormResponse(responseID, actor);
export const getFormResponsesWithBearer = (formID: string, actor: GraphqlActor) => getFormResponses(formID, actor);
export const responsesViewRaw = responsesView;
export const submitFormResponseWithBearer = (
  formID: string,
  answers: CalloutFormAnswerInput[],
  ack: CalloutFormResponseVisibility | string,
  actor: GraphqlActor
) => submitFormResponse(formID, answers, ack, actor);

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

/**
 * A valid answer set for `questions` (text → a short text, single choice → first option, multiple → first two).
 * `overrides` is keyed by question index: a value replaces that question's answer, `null` omits it.
 */
export const answersFor = (
  questions: FormQuestion[],
  overrides: Record<number, Partial<CalloutFormAnswerInput> | null> = {}
): CalloutFormAnswerInput[] => {
  const answers: CalloutFormAnswerInput[] = [];
  questions.forEach((question, index) => {
    const override = overrides[index];
    if (override === null) return;
    let base: CalloutFormAnswerInput;
    switch (question.type) {
      case CalloutFormQuestionType.ShortText:
        base = { questionID: question.id, text: 'a short answer' };
        break;
      case CalloutFormQuestionType.LongText:
        base = { questionID: question.id, text: 'a longer answer' };
        break;
      case CalloutFormQuestionType.SingleChoice:
        base = { questionID: question.id, selectedOptionIDs: [question.options?.[0]?.id ?? ''] };
        break;
      default:
        base = { questionID: question.id, selectedOptionIDs: (question.options ?? []).slice(0, 2).map(o => o.id) };
    }
    answers.push({ ...base, ...(override ?? {}) });
  });
  return answers;
};

/** Only the required questions, answered minimally. */
export const requiredAnswersOnly = (questions: FormQuestion[]): CalloutFormAnswerInput[] => {
  const keep: Record<number, Partial<CalloutFormAnswerInput> | null> = {};
  questions.forEach((question, index) => {
    if (!question.required) keep[index] = null;
  });
  return answersFor(questions, keep);
};

// ---------------------------------------------------------------------------
// Platform roles (Phoenix: setPlatformRoles sets the exact set; the subject's own viewer read gives the current one)
// ---------------------------------------------------------------------------

const platformRolesOf = async (persona: GraphqlActor): Promise<{ id: string; roles: string[] }> => {
  const viewer = (await readViewer(persona)) as any;
  const actor = viewer.data?.viewer?.actor ?? viewer.data?.viewer;
  return { id: actor?.id, roles: viewer.data?.viewer?.platformRoles ?? actor?.platformRoles ?? [] };
};

export const grantPlatformRole = async (persona: GraphqlActor, role: string, granter: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const { id, roles } = await platformRolesOf(persona);
  if (roles.includes(role)) return;
  const result = await setPlatformRoles(id, [...roles, role], granter);
  if (result.error) throw new Error(`unable to grant ${role}: ${JSON.stringify(result.error)}`);
};

export const revokePlatformRole = async (persona: GraphqlActor, role: string, granter: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const { id, roles } = await platformRolesOf(persona);
  if (!roles.includes(role)) return;
  const result = await setPlatformRoles(id, roles.filter(r => r !== role), granter);
  if (result.error) throw new Error(`unable to revoke ${role}: ${JSON.stringify(result.error)}`);
};
export const removePlatformRole = revokePlatformRole;

/** Phoenix: a space is its own callouts set and role set. */
export const getSpaceSets = async (spaceId: string, _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => ({
  calloutsSetId: spaceId,
  roleSetId: spaceId,
});
