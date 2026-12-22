// Polls — a cast vote locks the options until it is removed (alkem-io/server-go#290).
//
// The rule: a person's options are enabled until they vote, disabled once their vote is saved (also after a
// reload), and enabled again after "Remove my vote". Nobody else's vote ever disables them: another voter only
// moves the results. The defect behind #290 broke all three: the answer to `vote` and the live `postChanged`
// push carried `can.respond: false` for a poll, which the client read as "may not vote".
//
// One Space, a member in the browser (`space.member`) and a second voter over the API (`space.admin`). Every
// case has a poll of its own, so the cases are independent.
import { expect } from '@playwright/test';
import { deleteSpaceTree, TestUser, UniqueIDGenerator, vote } from '@alkemio/tests-lib';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import { must, sessionActor } from '../helpers/lib-actor.helper';
import { TestScenarioConfig, OrganizationWithSpaceModel, TestScenarioFactory } from '../helpers/scenario.helper';
import { PollCard, PollDialog, seedPoll, votedOptions, type SeededPoll } from './polls.helpers';

const uniqueId = UniqueIDGenerator.getID();
const OPTIONS = ['Alpha', 'Beta', 'Gamma'];

const scenarioConfig: TestScenarioConfig = {
  name: 'polls-vote-lock',
  space: {
    collaboration: { addTutorialCallouts: false, addPostCollectionCallout: false },
    community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER] },
  },
};

let baseScenario: OrganizationWithSpaceModel;
let multiPoll: SeededPoll;
let singlePoll: SeededPoll;
let sharedPoll: SeededPoll;
let cardPoll: SeededPoll;

const test = createPersonaTest('space.member@alkem.io');

test.beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  const seed = (name: string, max: number) =>
    seedPoll(baseScenario.space.id, `${name} ${uniqueId}`, OPTIONS, max, TestUser.GLOBAL_ADMIN);
  multiPoll = await seed('Several answers poll', 0);
  singlePoll = await seed('One answer poll', 1);
  sharedPoll = await seed('Shared poll', 0);
  cardPoll = await seed('Card poll', 1);
});

// The polls go with their Space. `cleanUpBaseScenario` deletes nothing in client-web (the lib's `deleteSpacesOnCleanUp`
// is off here), so the Space is deleted directly.
test.afterAll(async () => {
  if (!baseScenario?.space?.id) return;
  const { failed } = await deleteSpaceTree(baseScenario.space.id, TestUser.GLOBAL_ADMIN);
  expect(failed, 'the Space of this file is deleted').toEqual([]);
});

test('US1-AS1 Several answers: two options are saved, then the options stay locked until the vote is removed', async ({
  page,
}) => {
  const poll = new PollDialog(page, multiPoll);
  const me = await sessionActor(page);
  await poll.open();
  await poll.expectOptions('checkbox', 'enabled', 3);
  await expect(poll.removeMyVote).toHaveCount(0);

  // The client submits a multiple-choice vote 2 s after the last tick (client-web CalloutPollConnector,
  // CHECKBOX_DEBOUNCE_MS), so two ticks less than 2 s apart are one vote.
  await poll.option('checkbox', 'Alpha').click();
  await poll.option('checkbox', 'Gamma').click();
  await expect.poll(() => votedOptions(multiPoll, me), { message: 'the vote as the server recorded it' }).toEqual(['Alpha', 'Gamma']);

  // Locked, with the vote shown and the way out offered beside it.
  await expect(poll.removeMyVote).toBeVisible();
  await poll.expectOptions('checkbox', 'disabled', 3);
  await expect(poll.option('checkbox', 'Alpha')).toBeChecked();
  await expect(poll.option('checkbox', 'Beta')).not.toBeChecked();
  await expect(poll.option('checkbox', 'Gamma')).toBeChecked();

  // Still locked after a reload: the lock is the saved vote, not page state.
  await page.reload();
  await expect(poll.dialog).toBeVisible({ timeout: 15_000 });
  await expect(poll.removeMyVote).toBeVisible();
  await poll.expectOptions('checkbox', 'disabled', 3);
  await expect(poll.option('checkbox', 'Alpha')).toBeChecked();
  await expect(poll.option('checkbox', 'Gamma')).toBeChecked();

  // Removing the vote unlocks the options and clears the selection.
  await poll.removeVote();
  await expect.poll(() => votedOptions(multiPoll, me)).toEqual([]);
  await expect(poll.removeMyVote).toHaveCount(0);
  await poll.expectOptions('checkbox', 'enabled', 3);
  await expect(poll.option('checkbox', 'Alpha')).not.toBeChecked();

  // … and a new vote can be cast.
  await poll.option('checkbox', 'Beta').click();
  await expect.poll(() => votedOptions(multiPoll, me)).toEqual(['Beta']);
  await poll.expectOptions('checkbox', 'disabled', 3);
});

test('US1-AS2 One answer: the pick locks the options, and removing the vote unlocks them', async ({ page }) => {
  const poll = new PollDialog(page, singlePoll);
  const me = await sessionActor(page);
  await poll.open();
  await poll.expectOptions('radio', 'enabled', 3);

  await poll.option('radio', 'Beta').click();
  await expect.poll(() => votedOptions(singlePoll, me)).toEqual(['Beta']);
  await expect(poll.removeMyVote).toBeVisible();
  await poll.expectOptions('radio', 'disabled', 3);
  await expect(poll.option('radio', 'Beta')).toBeChecked();

  await page.reload();
  await expect(poll.dialog).toBeVisible({ timeout: 15_000 });
  await expect(poll.removeMyVote).toBeVisible();
  await poll.expectOptions('radio', 'disabled', 3);

  // The defect: the vote was removed but the options stayed disabled.
  await poll.removeVote();
  await expect.poll(() => votedOptions(singlePoll, me)).toEqual([]);
  await expect(poll.removeMyVote).toHaveCount(0);
  await poll.expectOptions('radio', 'enabled', 3);

  await poll.option('radio', 'Gamma').click();
  await expect.poll(() => votedOptions(singlePoll, me)).toEqual(['Gamma']);
  await poll.expectOptions('radio', 'disabled', 3);

  // The same removal straight after the vote, on a page that was not reloaded in between (#290, scenario 3).
  await poll.removeVote();
  await expect.poll(() => votedOptions(singlePoll, me)).toEqual([]);
  await expect(poll.removeMyVote).toHaveCount(0);
  await poll.expectOptions('radio', 'enabled', 3);
  await expect(poll.option('radio', 'Gamma')).not.toBeChecked();
});

test("US1-AS3 Another person's vote moves the results and leaves my options enabled", async ({ page }) => {
  const poll = new PollDialog(page, sharedPoll);
  const me = await sessionActor(page);
  await poll.open();
  await poll.expectOptions('checkbox', 'enabled', 3);
  await expect(poll.resultBar('Beta', 100)).toHaveCount(0);
  await expect(poll.addReaction).toBeEnabled();

  // The other voter votes while my poll is open: the result arrives without a reload. The server does not replay a
  // change made before the page's live subscription is listening, and repeating the same vote changes nothing, so
  // each attempt removes their vote and casts it again.
  await expect(async () => {
    must(await vote(sharedPoll.id, [], TestUser.SPACE_ADMIN), 'the other voter has no vote');
    must(await vote(sharedPoll.id, [sharedPoll.optionIds[1]], TestUser.SPACE_ADMIN), 'the other voter votes');
    await expect(poll.resultBar('Beta', 100)).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
  // … and it is their vote, not mine: nothing of mine is selected, locked or offered for removal.
  await poll.expectOptions('checkbox', 'enabled', 3);
  await expect(poll.option('checkbox', 'Beta')).not.toBeChecked();
  await expect(poll.removeMyVote).toHaveCount(0);
  // The defect took the reaction control away with the options: both followed `can.respond` (client-web#10896).
  await expect(poll.addReaction).toBeEnabled();

  // I can still vote, for several options (two ticks within the client's 2 s submit delay, as in US1-AS1).
  await poll.option('checkbox', 'Alpha').click();
  await poll.option('checkbox', 'Beta').click();
  await expect.poll(() => votedOptions(sharedPoll, me)).toEqual(['Alpha', 'Beta']);
  await poll.expectOptions('checkbox', 'disabled', 3);

  // Their next change still only moves the results: my vote stays, locked, and removable.
  must(await vote(sharedPoll.id, [], TestUser.SPACE_ADMIN), 'the other voter removes their vote');
  await expect(poll.resultBar('Alpha', 100)).toBeVisible({ timeout: 15_000 });
  await poll.expectOptions('checkbox', 'disabled', 3);
  await expect(poll.option('checkbox', 'Alpha')).toBeChecked();
  expect(await votedOptions(sharedPoll, me)).toEqual(['Alpha', 'Beta']);

  await poll.removeVote();
  await expect.poll(() => votedOptions(sharedPoll, me)).toEqual([]);
  await poll.expectOptions('checkbox', 'enabled', 3);
});

test('US1-AS4 On the Space page card: my vote locks the options, also after a reload, until I remove it', async ({ page }) => {
  const poll = new PollCard(page, cardPoll);
  const me = await sessionActor(page);
  await poll.open(baseScenario.space.nameId);
  await poll.expectOptions('radio', 'enabled', 3);

  await poll.option('radio', 'Beta').click();
  await expect.poll(() => votedOptions(cardPoll, me)).toEqual(['Beta']);
  await expect(poll.removeMyVote).toBeVisible();
  await poll.expectOptions('radio', 'disabled', 3);

  await poll.open(baseScenario.space.nameId);
  await expect(poll.removeMyVote).toBeVisible();
  await poll.expectOptions('radio', 'disabled', 3);

  await poll.removeVote();
  await expect.poll(() => votedOptions(cardPoll, me)).toEqual([]);
  await expect(poll.removeMyVote).toHaveCount(0);
  await poll.expectOptions('radio', 'enabled', 3);
});
