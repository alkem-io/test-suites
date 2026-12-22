// Polls — API seeding, read-backs and the poll's locators, shared by the specs of this area.
import { expect, type Locator, type Page } from '@playwright/test';
import { createPost, PostKind, readPost, testConfig, type GraphqlActor } from '@alkemio/tests-lib';
import { postCard, renderFeed } from '../callout-placement/callout-placement.helpers';
import { must } from '../helpers/lib-actor.helper';

export type SeededPoll = { id: string; url: string; displayName: string; question: string; optionIds: string[] };

type PollRead = { myVotes: string[]; totalVotes: number | null; options: { id: string; value: string; sortOrder: number; votes: number | null }[] };

const pollOf = async (id: string, actor: GraphqlActor): Promise<PollRead> => {
  const post = must(await readPost(id, actor), 'read poll').post as { content?: PollRead | null } | null;
  if (!post?.content?.options) throw new Error(`post ${id} carries no poll`);
  return post.content;
};

/** A published poll in `parent`, results fully visible. `max` 0 = any number of options, 1 = single choice. */
export async function seedPoll(
  parent: string,
  displayName: string,
  options: string[],
  max: number,
  actor: GraphqlActor
): Promise<SeededPoll> {
  const question = `${displayName}?`;
  const post = must(
    await createPost(
      {
        parent,
        displayName,
        publish: true,
        kind: PostKind.POLL,
        poll: { question, options, settings: { min: 1, max, allow_add: false, results_visibility: 'visible', results_detail: 'full' } },
      },
      actor
    ),
    `create poll ${displayName}`
  ).createPost.node as { id: string; url?: string | null };
  if (!post.url) throw new Error(`poll ${displayName} has no url`);
  const read = await pollOf(post.id, actor);
  const optionIds = [...read.options].sort((a, b) => a.sortOrder - b.sortOrder).map(o => o.id);
  return { id: post.id, url: post.url, displayName, question, optionIds };
}

/** The option VALUES `actor` has voted for, in the poll's order: the server's record of that person's vote. */
export async function votedOptions(poll: SeededPoll, actor: GraphqlActor): Promise<string[]> {
  const read = await pollOf(poll.id, actor);
  return [...read.options].sort((a, b) => a.sortOrder - b.sortOrder).filter(o => read.myVotes.includes(o.id)).map(o => o.value);
}

const appUrl = (path: string) => new URL(path, process.env.ALKEMIO_BASE_URL || testConfig.baseUrl).toString();

/** A poll wherever the page shows it: `root` is the dialog or card around it. */
class PollView {
  readonly removeMyVote: Locator;
  /** The post's own reaction control, shown only to a reader who may react. The comment box has an "Add reaction"
   * button too (it inserts an emoji); that one opens a dialog, this one a menu. */
  readonly addReaction: Locator;

  constructor(
    protected readonly page: Page,
    protected readonly poll: SeededPoll,
    readonly root: Locator
  ) {
    this.removeMyVote = root.getByRole('button', { name: 'Remove my vote', exact: true });
    this.addReaction = root
      .getByRole('button', { name: 'Add reaction', exact: true })
      .and(page.locator('[aria-haspopup="true"]'));
  }

  /** Every option control of the poll: checkboxes (several answers) or radios (one answer). */
  options(role: 'checkbox' | 'radio'): Locator {
    return this.root.getByRole(role);
  }

  /** One option. Its accessible name is the option text wrapped in its live result ("Alpha (0)", then
   * "50 Alpha 50% (1) 2 total votes"), so it is matched by the option's word; the specs give every option a
   * distinct one-word text. */
  option(role: 'checkbox' | 'radio', text: string): Locator {
    return this.root.getByRole(role, { name: new RegExp(`\\b${text}\\b`) });
  }

  /** The result bar of an option at an exact percentage ("Alpha: 50%"). A poll without votes shows no bars. */
  resultBar(text: string, percentage: number): Locator {
    return this.root.getByRole('progressbar', { name: `${text}: ${percentage}%`, exact: true });
  }

  async expectOptions(role: 'checkbox' | 'radio', state: 'enabled' | 'disabled', count: number) {
    const options = this.options(role);
    await expect(options).toHaveCount(count);
    for (let i = 0; i < count; i++) {
      if (state === 'enabled') await expect(options.nth(i)).toBeEnabled();
      else await expect(options.nth(i)).toBeDisabled();
    }
  }

  /** "Remove my vote" → confirm. */
  async removeVote() {
    await this.removeMyVote.click();
    const confirm = this.page.getByRole('alertdialog', { name: 'Remove your vote?', exact: true });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Remove vote', exact: true }).click();
    await expect(confirm).toBeHidden();
  }
}

/** The poll as its post's detail dialog shows it. */
export class PollDialog extends PollView {
  readonly dialog = this.root;

  constructor(page: Page, poll: SeededPoll) {
    super(page, poll, page.getByRole('dialog', { name: poll.displayName, exact: true }));
  }

  async open() {
    await this.page.goto(appUrl(this.poll.url));
    await expect(this.dialog).toBeVisible({ timeout: 15_000 });
  }
}

/** The poll on its post's card, on the Space page. */
export class PollCard extends PollView {
  constructor(page: Page, poll: SeededPoll) {
    super(page, poll, postCard(page, poll.displayName));
  }

  /** Opens the Space page, or reloads it when it is open. */
  async open(spaceNameId: string) {
    await this.page.goto(appUrl(`/${spaceNameId}`));
    // Feed cards mount when they scroll into view.
    await renderFeed(this.page, [this.poll.id]);
    await expect(this.root).toBeVisible({ timeout: 15_000 });
  }
}
