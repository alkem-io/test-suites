import { randomUUID } from 'node:crypto';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import {
  addToSpaceByInvitation,
  addToSubspace,
  createPost,
  deleteIdentity,
  readPost,
  readPostResponses,
  updatePost,
  registerTestUser,
  SpaceRole,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  type GraphqlActor,
  type GraphqlResult,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { ensurePersonaState } from '../fixtures/authenticated-session.fixture';
import {
  CommunityMembershipPolicy,
  SpacePrivacyMode,
  TestScenarioFactory,
  type SpaceModel,
} from '../helpers/scenario.helper';

/**
 * Shared Phoenix fixture plumbing for the workspace#080 Form walks (us1–us4a).
 *
 * Phoenix model (phoenix/internal/kind/form*.go, cmd/core/post_controls_test.go):
 * - a Form callout is a post of kind `form` whose `response_defaults` hold the definition
 *   (`{ title?, description?, default_collapsed?, questions: [{ id, prompt, type, required?, explanation?,
 *   options?: [{ id, label }] }] }`, question types `short_text | long_text | single_choice | multiple_choice`)
 *   and whose `response_policy` holds the settings (`read: admins | all | own`, `max_per_contributor: 1` = SINGLE and
 *   `null` = MULTIPLE (an absent key means 1), `accept_new: false` = CLOSED, `who: members`);
 * - a response is a child post of kind `form_response` carrying one `core.form_answers` attribute
 *   (`[{ questionID, text?, selectedOptionIDs? }]`) and `acknowledged_visibility` in its data;
 * - responses are read as the post's `responses` (each one's answers in `FormResponseContent.answers`).
 *
 * The client (client-web 60a2f211f, src/main/crdPages/space/callout/CalloutFramingFormConnector.tsx; observed live on
 * 2026-12-07) runs the Form box on the native schema: it submits with CalloutFormSubmitResponse (`createPost` of a
 * `form_response`), lists the viewer's own responses with SpacePostResponses (`mine: true`, the newest one, the
 * earlier ones behind "Show earlier responses"), withdraws with `deletePost` and reviews every response with
 * CalloutFormResponsePage (pages of 50). By source the create and edit dialogs write natively too (calloutBlueprint.ts,
 * useCalloutFormDefinitionSave.ts). The walk steps still marked CLIENT GAP in us2 / us3 / us4a were cut on 3 December,
 * when all of this ran on the legacy schema.
 *
 * On 2026-12-07 (phoenix 78226a9) `post(id) { can { readAllResponses moderateResponses } }` answered false for the
 * Form's Subspace admin and the platform admin. The client reads the two flags through `post(id)` (query
 * CalloutFormSummary), so "View responses" was offered to nobody; by 2026-12-11 (server-go ccd5b48) an admin is
 * offered it again (US3-AS5, US4a-AS2). The lib's `readPost` reads through `post(id)` as well.
 *
 * Identities are disposable (Kratos self-service registration + verification) and signed in through the harness
 * storage state (`ensurePersonaState`). PHOENIX GAP: spaces and users cannot be deleted; teardown removes the Kratos
 * identities only.
 */

/** One id per file run; lowercase alphanumeric, handle- and email-safe. */
export const formRunId = (): string => UniqueIDGenerator.getID();

export const BASE = (process.env.ALKEMIO_BASE_URL || 'http://localhost:3400').replace(/\/$/, '');

export type FormUser = { id: string; email: string; actor: GraphqlActor; account: TestUserAccount };

/** Everything a walk seeded that can be undone on Phoenix (Kratos identities). */
export class FormFixtureLedger {
  private readonly accounts: TestUserAccount[] = [];

  async registerUser(tag: string, run: string, first: string, last: string): Promise<FormUser> {
    const email = `form-${tag}-${run}@alkem.io`;
    const account = await registerTestUser({ email, name: { first, last } });
    this.accounts.push(account);
    return { id: account.id, email, actor: { email }, account };
  }

  async teardown(): Promise<void> {
    const failures: string[] = [];
    for (const account of this.accounts.splice(0)) {
      try {
        await deleteIdentity(account.identityId);
      } catch (e) {
        failures.push(`${account.email}: ${(e as Error).message}`);
      }
    }
    if (failures.length) throw new Error(`teardown: ${failures.join('; ')}`);
  }
}

/**
 * A public L0 Space with an OPEN membership and one Subspace (members may create posts there), both on the admin
 * persona's account, and no persona community. Users are then brought in with `addMember`.
 */
export async function createFormSpaces(
  name: string,
  options: { privacy?: 'PUBLIC' | 'PRIVATE' } = {}
): Promise<{ space: SpaceModel; subspace: SpaceModel }> {
  await TestUserManager.ensure();
  const model = await TestScenarioFactory.createBaseScenario({
    name,
    space: {
      settings: {
        privacy: { mode: options.privacy === 'PRIVATE' ? SpacePrivacyMode.Private : SpacePrivacyMode.Public },
        membership: { policy: CommunityMembershipPolicy.Open },
      },
      subspace: {
        settings: {
          membership: { policy: CommunityMembershipPolicy.Open },
          collaboration: { allowMembersToCreateCallouts: true, inheritMembershipRights: true },
        },
      },
    },
  });
  return { space: model.space, subspace: model.subspace };
}

/** Member of the L0 (invite + accept: Phoenix admits nobody directly), with extra `roles` there. */
export async function addSpaceMember(spaceId: string, user: FormUser, roles: string[] = []): Promise<void> {
  await addToSpaceByInvitation(spaceId, { id: user.id, actor: user.actor }, [SpaceRole.MEMBER, ...roles], TestUser.GLOBAL_ADMIN);
}

/** Member of a Subspace (direct grant below the top level), with extra `roles` there. */
export async function addSubspaceMember(subspaceId: string, user: FormUser, roles: string[] = []): Promise<void> {
  await addToSubspace(subspaceId, user.id, roles, TestUser.GLOBAL_ADMIN);
}

export type FormQuestionInit = {
  prompt: string;
  type: 'short_text' | 'long_text' | 'single_choice' | 'multiple_choice';
  required?: boolean;
  explanation?: string;
  options?: string[];
};

export type FormSettingsInit = {
  /** Legacy CalloutFormResponseVisibility: ADMINS → read 'admins', MEMBERS → read 'all'. */
  visibility?: 'ADMINS' | 'MEMBERS';
  /** Legacy CalloutFormResponseMode. */
  mode?: 'SINGLE' | 'MULTIPLE';
  /** Legacy CalloutFormState. */
  state?: 'OPEN' | 'CLOSED';
  defaultCollapsed?: boolean;
  title?: string;
  description?: string;
  /** Default true; false leaves the post a DRAFT. */
  publish?: boolean;
};

export type SeededForm = {
  id: string;
  url: string;
  displayName: string;
  questions: { id: string; prompt: string; options: { id: string; label: string }[] }[];
};

/** A published Form post (legacy Form-framed callout) under `parent`. */
export async function createFormPost(
  parent: string,
  displayName: string,
  questions: FormQuestionInit[],
  settings: FormSettingsInit,
  actor: GraphqlActor,
  description = 'Form walk'
): Promise<SeededForm> {
  const defined = questions.map(q => ({
    id: randomUUID(),
    prompt: q.prompt,
    type: q.type,
    ...(q.required ? { required: true } : {}),
    ...(q.explanation ? { explanation: q.explanation } : {}),
    ...(q.options ? { options: q.options.map(label => ({ id: randomUUID(), label })) } : {}),
  }));
  const result = await createPost(
    {
      parent,
      displayName,
      description,
      kind: 'form',
      responseKind: 'form_response',
      publish: settings.publish !== false,
      data: {
        response_defaults: {
          ...(settings.title !== undefined ? { title: settings.title } : {}),
          ...(settings.description !== undefined ? { description: settings.description } : {}),
          ...(settings.defaultCollapsed ? { default_collapsed: true } : {}),
          questions: defined,
        },
      },
      responsePolicy: {
        read: settings.visibility === 'MEMBERS' ? 'all' : 'admins',
        who: 'members',
        accept_new: settings.state !== 'CLOSED',
        // SINGLE is 1; MULTIPLE must be an explicit null: Phoenix reads an absent key as the `form` kind's default of 1
        // (internal/app/content_create.go `responseCapacity`, kind option `max_per_contributor_default`).
        max_per_contributor: settings.mode === 'MULTIPLE' ? null : 1,
      },
    },
    actor
  );
  const node = must(result, `create form ${displayName}`).createPost.node as { id: string; url?: string | null } | null;
  if (!node?.id) throw new Error(`create form ${displayName}: no node`);
  return {
    id: node.id,
    url: node.url ? new URL(node.url, BASE).toString() : '',
    displayName,
    questions: defined.map(q => ({ id: q.id, prompt: q.prompt, options: q.options ?? [] })),
  };
}

export type FormAnswer = { questionID: string; text?: string; selectedOptionIDs?: string[] };

/** The raw create-post result of a Form submission (a `form_response` child post). */
export function submitFormResponseRaw(
  formId: string,
  answers: FormAnswer[],
  actor: GraphqlActor,
  acknowledgedVisibility: 'admins' | 'members' = 'admins'
): Promise<GraphqlResult<unknown>> {
  return createPost(
    {
      parent: formId,
      displayName: '',
      blueprint: {
        v: 1,
        root: 'post',
        nodes: [
          {
            key: 'post',
            parent: null,
            type: 'post',
            data: { content_kind: 'form_response', settings: {}, response_policy: {}, acknowledged_visibility: acknowledgedVisibility },
            attributes: [
              {
                type: 'core.form_answers',
                value: answers.map(a => ({ questionID: a.questionID, text: a.text ?? null, selectedOptionIDs: a.selectedOptionIDs ?? [] })),
              },
            ],
          },
        ],
        choiceSets: [],
        labels: [],
        references: [],
        links: [],
        defaults: [],
        files: [],
        assets: {},
        artifacts: {},
        bindings: { assets: {}, documents: {} },
      },
    },
    actor
  ) as Promise<GraphqlResult<unknown>>;
}

/** Submits a response; returns the response post id. */
export async function submitFormResponse(
  formId: string,
  answers: FormAnswer[],
  actor: GraphqlActor,
  acknowledgedVisibility: 'admins' | 'members' = 'admins'
): Promise<string> {
  const data = must(await submitFormResponseRaw(formId, answers, actor, acknowledgedVisibility), `submit to ${formId}`) as {
    createPost: { node: { id: string } | null };
  };
  if (!data.createPost.node?.id) throw new Error(`submit to ${formId}: no node`);
  return data.createPost.node.id;
}

/** The responses `actor` may list on the Form (ids and authors). */
export async function readFormResponses(formId: string, actor: GraphqlActor) {
  const data = must(await readPostResponses({ id: formId }, actor), `responses of ${formId}`);
  return (data.post?.responses.edges ?? []).map(e => ({ id: e.node.id, author: e.node.author?.id ?? null }));
}

/** The Form post as `actor` reads it (null when not readable). */
export async function readForm(formId: string, actor: GraphqlActor) {
  return (await readPost(formId, actor)).data?.post ?? null;
}

/** A signed-in browser context for `email` (harness storage state; registers nothing new for an existing identity). */
export async function signIn(browser: Browser, email: string, contexts: BrowserContext[]): Promise<Page> {
  const context = await browser.newContext({
    storageState: await ensurePersonaState(browser, email),
    viewport: { width: 1500, height: 1300 },
    locale: 'en-US',
  });
  contexts.push(context);
  return context.newPage();
}

/** An anonymous browser context. */
export async function anonymousPage(browser: Browser, contexts: BrowserContext[]): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1500, height: 1300 }, locale: 'en-US' });
  contexts.push(context);
  return context.newPage();
}

/** Merges `defaults` / `policy` into the Form's stored response_defaults / response_policy (legacy updateCalloutForm). */
export async function updateFormDefinition(
  formId: string,
  changes: { defaults?: Record<string, unknown>; policy?: Record<string, unknown> },
  actor: GraphqlActor
): Promise<void> {
  const post = must(await readPost(formId, actor), `read form ${formId}`).post;
  if (!post) throw new Error(`form ${formId} not readable`);
  must(
    await updatePost(
      formId,
      {
        ...(changes.defaults ? { responseDefaults: { ...(post.responseDefaults ?? {}), ...changes.defaults } } : {}),
        ...(changes.policy ? { responsePolicy: { ...(post.responsePolicy ?? {}), ...changes.policy } } : {}),
      },
      actor
    ),
    `update form ${formId}`
  );
}

/**
 * The responses `actor` may list on the Form with the text of each one's first answer (legacy
 * `lookup.calloutFormResponses`: on Phoenix the post's `responses`, each answer snapshot in its
 * `FormResponseContent.answers`). `canReadAll` / `canModerate` are the Form post's `can.readAllResponses` /
 * `can.moderateResponses` as `post(id)` answers them: false for every reader today (PHOENIX DEFECT, see the file head).
 */
export async function lookupResponses(formId: string, actor: GraphqlActor) {
  const form = (await readPost(formId, actor)).data?.post ?? null;
  const listed = form ? await readFormResponses(formId, actor) : [];
  const texts: string[] = [];
  for (const r of listed) {
    const content = (await readPost(r.id, actor)).data?.post?.content as { answers?: { text?: string | null }[] } | null;
    texts.push(content?.answers?.[0]?.text ?? '');
  }
  return {
    canReadAll: form?.can.readAllResponses ?? false,
    canModerate: form?.can.moderateResponses ?? false,
    total: listed.length,
    ids: listed.map(r => r.id),
    authors: listed.map(r => r.author),
    texts,
  };
}
