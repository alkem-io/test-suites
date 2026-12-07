import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import {
  createPost,
  listMails,
  mailIsAddressedTo,
  readNotifications,
  type GraphqlActor,
  type Mail,
} from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { BASE, type FormQuestionInit, type SeededForm } from './form-callout-framing.helpers';

/**
 * Reads for the US4 notification walk (us4-notifications.spec.ts) on Phoenix.
 *
 * Phoenix notifies the admins of the Form's own (Sub)space about a `form_response` post with the purpose
 * `space_admin_collaboration_callout_form_response_received` (phoenix internal/kind/notification_content.go,
 * `formResponseRecipients`), in-app, by email and by push, all on by default. The in-app row carries ids only
 * (`payload.refs`: `actors` = the submitter, `posts` = the RESPONSE post, `spaces` = the Form's space); the client
 * resolves names and the destination from them.
 */

/** The purpose of the admin notification about a Form response. */
export const FORM_RESPONSE_PURPOSE = 'space_admin_collaboration_callout_form_response_received';

/**
 * Phoenix's generic "new contribution" purposes (`response_received` to members,
 * `space_admin_collaboration_callout_contribution_created` to admins), or any other purpose that names a contribution.
 */
export const isGenericContributionPurpose = (type: string): boolean =>
  type === 'response_received' || type.toLowerCase().includes('contribution');

export type InAppRow = {
  id: string;
  type: string;
  /** `payload.refs.actors`: who triggered it. */
  actors: string[];
  /** `payload.refs.posts`: for a Form response, the response post. */
  posts: string[];
  /** `payload.refs.spaces`. */
  spaces: string[];
  /** The whole payload as sent, for "carries no answer" checks. */
  raw: string;
};

const ids = (refs: Record<string, unknown>, key: string): string[] => {
  const value = refs[key];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
};

/** The actor's in-app notifications (newest first, at most 100). */
export async function inAppRows(actor: GraphqlActor): Promise<InAppRow[]> {
  const data = must(await readNotifications(actor), 'in-app notifications');
  return (data.notifications?.edges ?? []).map(({ node }) => {
    const payload = (node.payload ?? {}) as { refs?: Record<string, unknown> };
    const refs = payload.refs ?? {};
    return {
      id: node.id,
      type: node.type,
      actors: ids(refs, 'actors'),
      posts: ids(refs, 'posts'),
      spaces: ids(refs, 'spaces'),
      raw: JSON.stringify(node.payload ?? null),
    };
  });
}

/**
 * Mail to any of `addresses` (matched exactly) received since `since` whose subject contains `subject`
 * (case-insensitive, filtered by Swarmail). The inbox is shared with other sessions: every read is scoped to the
 * walk's own addresses, its own mark and a subject that carries one of its own unique names.
 */
export async function mailsToAny(addresses: string[], since: number, subject: string): Promise<Mail[]> {
  const perAddress = await Promise.all(addresses.map(to => listMails({ to, subject, since }, 250)));
  const seen = new Map<string, Mail>();
  for (const mail of perAddress.flat()) seen.set(mail.id, mail);
  return [...seen.values()];
}

/** The mails addressed to `address` (header or envelope recipient, matched exactly). */
export const mailsAddressedTo = (mails: Mail[], address: string): Mail[] =>
  mails.filter(m => mailIsAddressedTo(m, address));

/** The mails with exactly this subject addressed to `address`. */
export const mailsWith = (mails: Mail[], subject: string, address: string): Mail[] =>
  mails.filter(m => m.subject === subject && mailIsAddressedTo(m, address));

/** A mail's HTML body (the text part when there is none). */
export const mailHtml = (mail: Mail): string => mail.html ?? mail.text ?? '';

/** A mail's body as plain text: entities decoded, tags and runs of white space collapsed. */
export const mailText = (mail: Mail): string =>
  mailHtml(mail)
    .replace(/&#34;|&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Negative check for asynchronous channels: `read()` must equal `expected` on every sample across the settle
 * window, so a late delivery is caught.
 */
export async function staysAt(read: () => Promise<number>, expected: number, windowMs = 10_000): Promise<void> {
  const until = Date.now() + windowMs;
  for (;;) {
    expect(await read()).toBe(expected);
    if (Date.now() >= until) return;
    await new Promise(resolve => setTimeout(resolve, 1_000));
  }
}

/**
 * A published, Admins-only Form that takes any number of responses per contributor (legacy MULTIPLE mode).
 *
 * `createFormPost(…, { mode: 'MULTIPLE' })` leaves `max_per_contributor` out of the response policy, and Phoenix
 * then applies the `form` kind's default of ONE response per contributor (phoenix internal/app/content_create.go
 * `responseCapacity`, kind option `max_per_contributor_default: 1`); only an explicit `null` lifts the limit.
 * Observed 2026-12-07: on a Form created that way the same member's second submission was refused FORBIDDEN.
 * Same shape as `createFormPost` otherwise; drop this once that helper sends the null itself.
 */
export async function createMultipleResponseForm(
  parent: string,
  displayName: string,
  questions: FormQuestionInit[],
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
      publish: true,
      data: { response_defaults: { questions: defined } },
      responsePolicy: { read: 'admins', who: 'members', accept_new: true, max_per_contributor: null },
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
