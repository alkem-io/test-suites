/**
 * Poll and Form DEFINITIONS, as the R25 template specs compare them (workspace#080 R25, templates knowledge TPL-13,
 * TPL-19, TPL-27): what a template must carry, and what a post made from the template must equal.
 *
 * Phoenix: a poll is a post of kind `poll` (`content.question`, `content.options`, `content.settings`); a Form is a
 * post of kind `form` whose questions and presentation live in `responseDefaults` and whose response rules (who reads
 * the answers, open or closed, one or many answers per person) live in `responsePolicy`.
 */
import { createPost, type GraphqlActor } from '@alkemio/tests-lib';
import { formPolicy, must, type FormQuestionInit, type FormSettingsInit } from '../callout/phoenix-posts.helpers';
import type { PostRead } from './template-capture.support';

export type PollDefinition = {
  question: string;
  options: string[];
  /** min / max answers, whether voters may add options, and how results are shown. */
  settings: { min: number; max: number; allow_add: boolean; results_visibility: string; results_detail: string };
};

/** A published poll with the given definition; returns its id. */
export const createPollPost = async (parent: string, displayName: string, poll: PollDefinition, actor: GraphqlActor): Promise<string> => {
  const created = must(await createPost({ parent, displayName, kind: 'poll', publish: true, poll }, actor), `create poll ${displayName}`);
  return created.createPost.node.id;
};

const optionsInOrder = (post: PostRead): { id: string; value: string; sortOrder: number }[] =>
  [...(post.content?.options ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);

export const pollOptionIds = (post: PostRead): string[] => optionsInOrder(post).map(o => o.id);

/** The definition a poll post carries, in the shape of `PollDefinition`. */
export const pollShape = (post: PostRead): PollDefinition => ({
  question: post.content?.question,
  options: optionsInOrder(post).map(o => o.value),
  settings: {
    min: post.content?.settings?.min,
    max: post.content?.settings?.max,
    allow_add: post.content?.settings?.allow_add,
    results_visibility: post.content?.settings?.results_visibility,
    results_detail: post.content?.settings?.results_detail,
  },
});

export type FormShape = {
  title: string | null;
  description: string | null;
  defaultCollapsed: boolean;
  questions: { prompt: string; explanation: string | null; type: string; required: boolean; options: string[] }[];
  policy: { read: unknown; who: unknown; accept_new: unknown; max_per_contributor: unknown };
};

/** The definition a Form post carries: title, description, questions (type, options, required) and settings. */
export const formShape = (post: PostRead): FormShape => ({
  title: post.responseDefaults?.title ?? null,
  description: post.responseDefaults?.description ?? null,
  defaultCollapsed: !!post.responseDefaults?.default_collapsed,
  questions: (post.responseDefaults?.questions ?? []).map((q: any) => ({
    prompt: q.prompt,
    explanation: q.explanation ?? null,
    type: q.type,
    required: !!q.required,
    options: (q.options ?? []).map((o: any) => o.label),
  })),
  policy: {
    read: post.responsePolicy?.read,
    who: post.responsePolicy?.who,
    accept_new: post.responsePolicy?.accept_new,
    max_per_contributor: post.responsePolicy?.max_per_contributor ?? null,
  },
});

/** The same shape, built from what the spec asked for when it made the Form. */
export const expectedFormShape = (questions: FormQuestionInit[], settings: FormSettingsInit): FormShape => {
  const policy = formPolicy(settings) as { read: string; who: string; accept_new: boolean; max_per_contributor?: number };
  return {
    title: settings.title ?? null,
    description: settings.description ?? null,
    defaultCollapsed: !!settings.defaultCollapsed,
    questions: questions.map(q => ({
      prompt: q.prompt,
      explanation: q.explanation ?? null,
      type: q.type,
      required: !!q.required,
      options: q.options ?? [],
    })),
    policy: { read: policy.read, who: policy.who, accept_new: policy.accept_new, max_per_contributor: policy.max_per_contributor ?? null },
  };
};

/** Every id a Form definition holds: its questions and their options. */
export const formIds = (post: PostRead): string[] =>
  (post.responseDefaults?.questions ?? []).flatMap((q: any) => [q.id, ...(q.options ?? []).map((o: any) => o.id)]);

/** One answer per question of a Form post as read: text for a text question, the first option otherwise. */
export const answersTo = (post: PostRead) =>
  (post.responseDefaults?.questions ?? []).map((q: any) =>
    q.options?.length ? { questionID: q.id, selectedOptionIDs: [q.options[0].id] } : { questionID: q.id, text: `answer to ${q.prompt}` }
  );
