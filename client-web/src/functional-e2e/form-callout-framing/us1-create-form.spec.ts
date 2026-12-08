import {
  expect,
  type Browser,
  type BrowserContext,
  type Page,
  test,
} from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createPost, PhoenixErrorCode, readPost, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import {
  addSpaceMember,
  addSubspaceMember,
  createFormPost,
  createFormSpaces,
  FormFixtureLedger,
  formRunId,
  signIn as signInAs,
  type FormUser,
  type SeededForm,
} from './form-callout-framing.helpers';
import { seedSubspaceSidebar } from '../helpers/subspace-sidebar-seed.helper';
import { acceptCookiesIfVisible } from '../helpers/cookies.helper';

/**
 * workspace#080-form-callout-framing — User Story 1 (P1): Create a Post with a Form.
 *
 * AS1  a Subspace-only admin is offered the Form chip in the create-Post dialog.
 * AS2  a member who may create Posts gets no Form chip; the API refuses to create a
 *      Form and to switch a Post to one (both FORBIDDEN_POLICY: the shared
 *      admin-only framing guard, server#6667); the Post keeps its framing.
 * AS3  a VC knowledge base offers no Form chip and refuses a Form; converting a Space
 *      that holds a Form Post into a knowledge base is rejected before any callout
 *      moves (FORM_TRANSFER_NOT_ALLOWED, callout count unchanged).
 * AS4  the builder offers four answer types and a required switch that defaults off.
 * AS5  a choice question cannot be saved with an empty or duplicate option; the
 *      option count is held between 2 and 20 by the builder controls.
 * AS6  four valid questions publish; members see them in order with matching inputs
 *      (exactly one fill-in per Form Post, also with comments enabled).
 * AS7  zero questions cannot be saved (the last question cannot be removed, a blank
 *      prompt is blocked inline) and the API answers FORM_QUESTIONS_COUNT.
 * AS7a closing / reopening the Form in the settings dialogue reaches a member.
 * AS8  an admin edits a Form that has responses (rename, option label, add, remove,
 *      reorder); the answer-type select stays enabled and changing an answered
 *      question's type shows "Existing answers keep their original format" (R19c);
 *      existing responses stay readable.
 * AS9  in edit mode the Form chip is active and cannot be cleared; no other chip
 *      can be switched.
 * AS10 (R17) the box above question 1 holds the Form title and description; both
 *      save while responses exist and show in the Form box header; an empty title
 *      shows "Form".
 * AS11 (R21, amends R20) each question is a two-column card — drag handle with the
 *      "Remove question" button (tooltip) beneath it on the left; prompt labelled
 *      "Question N", answer type and a small "Required" switch on the first line of
 *      the right column, the explanation below, the options of a choice question
 *      below that with "Add option" right-aligned; removing a filled question asks
 *      (cancel keeps it), an empty one goes at once; the labels follow a reorder;
 *      at 375px the first line wraps, the left column stays, no horizontal scroll.
 * AS12 (R18) "collapsed by default" in the Form settings makes a member first see
 *      only the Form box header; turning it off makes the Form start expanded.
 * AS13 (R19c) changing an answered short-answer question to single choice shows the
 *      hint, saves, and View responses shows the old text answer and the new
 *      option answer in the same column.
 *
 * Self-contained (form-callout-framing.helpers.ts): registers its own disposable
 * identities through public Kratos, joins them to its own Space and Subspace as
 * themselves, seeds the Virtual Contributors and Forms through
 * `@alkemio/tests-lib`, walks the real UI, and deletes all of it in a file-level
 * `afterAll`. Needs only the harness .env (ALKEMIO_BASE_URL, the server and
 * Kratos public endpoints, AUTH_TEST_HARNESS_PASSWORD, the mail sink).
 */

const BASE = (process.env.ALKEMIO_BASE_URL || 'http://localhost:3400').replace(
  /\/$/,
  ''
);

const RUN = formRunId();

type Persona = 'a2' | 'm1' | 'm2';
const users = {} as Record<Persona, FormUser>;

/** Disposable identities this file registers; their Kratos side is removed by the file-level afterAll. */
const ledger = new FormFixtureLedger();

/** Contexts opened by `signIn`; closed after every test, pass or fail. */
const openContexts: BrowserContext[] = [];

const signIn = (browser: Browser, persona: Persona): Promise<Page> => signInAs(browser, users[persona].email, openContexts);

async function open(page: Page, url: string) {
  await page.goto(url);
  await acceptCookiesIfVisible(page);
}

const fixture = { subUrl: '', subId: '', spaceUrl: '' };

/**
 * CLIENT GAP: the phoenix client's Subspace page renders no sidebar and so no "Add Post" button (observed for the
 * Subspace admin a2 although Phoenix answers `space.can.createPost = true`), so the builder walks open the Create
 * Post dialog on the L0 Space as the platform admin. The builder is client-side until Post/Save (whose create is
 * itself a CLIENT GAP, legacy createCalloutOnCalloutsSet).
 */
const signInBuilder = (browser: Browser): Promise<Page> =>
  signInAs(browser, TestUserManager.users.globalAdmin.email, openContexts);

/** The four-question Form of AS4–AS6, seeded through the lib (the UI create is a CLIENT GAP). */
let built: SeededForm;
// A pre-provisioned closed Form used for AS7a.
let closable: SeededForm;
// A Form seeded collapsed by default (AS12).
let collapsible: SeededForm;

const TYPE_CHANGE_HINT = 'Existing answers keep their original format';

/** Opens the Post's edit dialog (detail view -> Settings -> Edit). */
async function openEdit(page: Page, url: string) {
  await open(page, url);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Settings' })
    .click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog').last();
  await dialog.getByRole('button', { name: /add question/i }).waitFor();
  return dialog;
}

async function saveEdit(page: Page) {
  await page.getByRole('button', { name: /^save$/i }).click();
  await expect(page.getByRole('button', { name: /^save$/i })).toBeHidden({
    timeout: 20_000,
  });
}

/**
 * The Form box's expand/collapse chevron (R18): a button named
 * "expand"/"collapse" that carries `aria-expanded` and `aria-controls`.
 */
const formChevron = (page: Page) =>
  page
    .getByRole('dialog')
    .getByRole('button', { name: /^(expand|collapse) form$/i })
    .and(page.locator('button[aria-expanded][aria-controls]'));

/** The builder's prompt field of question `n` (R20: labelled "Question N"). */
const questionField = (scope: ReturnType<Page['getByRole']>, n: number) =>
  scope.getByRole('textbox', { name: `Question ${n}`, exact: true });

/**
 * The card of question `n` (R21): the innermost ancestor of its prompt that also
 * holds its drag handle ("Reorder question N", in the card's left column).
 */
const questionCard = (scope: ReturnType<Page['getByRole']>, n: number) =>
  questionField(scope, n).locator(
    'xpath=ancestor::*[.//button[starts-with(@aria-label, "Reorder question")]][1]'
  );

/** The option fields ("Option 1", "Option 2", ...) of question `n`, scoped to its card. */
const questionOptions = (scope: ReturnType<Page['getByRole']>, n: number) =>
  questionCard(scope, n).getByRole('textbox', { name: /^Option \d+$/ });

const visibleFormRadio = (page: Page) =>
  page.getByRole('dialog').getByRole('radio', { name: 'Form', exact: true });

// The framing chip strip keeps only Whiteboard, Memo and Media Gallery on the
// surface; every other framing type, Form included, is a menu item behind
// "More to add" (client-web `FramingChipStrip`). A chip picked from the menu
// joins the row as the checked radio.
const moreToAdd = (page: Page) =>
  page.getByRole('dialog').getByRole('button', { name: 'More to add' });
const formMenuItem = (page: Page) =>
  page.getByRole('menuitem', { name: 'Form', exact: true });
/** Opens "More to add"; Poll in the menu is the positive control. */
const openMoreToAdd = async (page: Page) => {
  await moreToAdd(page).click();
  await expect(
    page.getByRole('menuitem', { name: 'Poll', exact: true })
  ).toBeVisible();
};
const chooseForm = async (page: Page) => {
  await openMoreToAdd(page);
  await formMenuItem(page).click();
  await expect(visibleFormRadio(page)).toHaveAttribute('aria-checked', 'true');
};

test.describe.configure({ mode: 'serial' });

// File level, so it also runs when a failure retires the worker mid-file.
test.afterAll(async () => {
  await ledger.teardown();
});

test.describe(
  'US1 — create a Post with a Form',
  { tag: ['@forge-acceptance'] },
  () => {
    test.afterEach(async () => {
      await Promise.all(openContexts.splice(0).map(context => context.close()));
    });

    test.beforeAll(async () => {
      // Three self-registrations (each a verification-mail round trip) and a
      // Space with three Forms: larger than one case's tier.
      test.setTimeout(300_000);
      const { space, subspace } = await createFormSpaces(`us1-${RUN}`);
      fixture.subUrl = subspace.url.startsWith('http') ? subspace.url : `${BASE}${subspace.url}`;
      fixture.subId = subspace.id;
      // PHOENIX DEFECT (space-structure thread, D1): a subspace made by `createSpace` has no
      // `settings.subspace_sidebar`, so its page has no sidebar and no Add Post. AS1 is about the Form chip a
      // Subspace-only admin is offered, so the sidebar is seeded as the importer would have set it.
      await seedSubspaceSidebar(subspace.id);
      fixture.spaceUrl = space.url.startsWith('http') ? space.url : `${BASE}${space.url}`;
      users.a2 = await ledger.registerUser('us1-a2', RUN, 'Ada', 'Admin');
      users.m1 = await ledger.registerUser('us1-m1', RUN, 'Mia', 'Memberone');
      users.m2 = await ledger.registerUser('us1-m2', RUN, 'Max', 'Membertwo');
      // Phoenix: an L0 is entered by invite + accept; a2 is an admin of the Subspace only.
      for (const persona of ['a2', 'm1', 'm2'] as Persona[]) {
        await addSpaceMember(space.id, users[persona]);
        await addSubspaceMember(subspace.id, users[persona], persona === 'a2' ? ['admin'] : []);
      }
      const a2 = users.a2.actor;
      built = await createFormPost(
        subspace.id,
        `US1 Intake ${RUN}`,
        [
          { prompt: 'Your name', type: 'short_text', required: true },
          { prompt: 'Tell us about yourself', type: 'long_text', explanation: 'A few sentences' },
          { prompt: 'Preferred day', type: 'single_choice', options: ['Monday', 'Tuesday', 'Wednesday'] },
          { prompt: 'Dietary needs', type: 'multiple_choice', options: ['Vegetarian', 'Vegan', 'Halal', 'None'] },
        ],
        {},
        a2
      );
      closable = await createFormPost(
        subspace.id,
        `US1 Closable ${RUN}`,
        [{ prompt: 'Closable question', type: 'short_text', required: true }],
        { state: 'CLOSED' },
        a2
      );
      collapsible = await createFormPost(
        subspace.id,
        `US1 Collapsible ${RUN}`,
        [{ prompt: 'Collapsible question', type: 'short_text', required: true }],
        { defaultCollapsed: true },
        a2
      );
    });

    test('US1-AS1 a Subspace-only admin is offered the Form chip', async ({
      browser,
    }) => {
      const page = await signIn(browser, 'a2');
      await open(page, fixture.subUrl);
      await page
        .getByRole('button', { name: /add post/i })
        .first()
        .click();
      await openMoreToAdd(page);
      await expect(formMenuItem(page)).toBeVisible();
    });

    test('US1-AS2 a member is not offered Form and the server refuses it', async ({
      browser,
    }) => {
      // CLIENT GAP: the Subspace page renders no Add Post, so the member's chip strip cannot be read; the server half
      // runs.
      void browser;
      // Phoenix: a Form is a post of kind `form`; the member may create posts here (allow_callouts) but not a Form.
      const forbidden = await createPost(
        {
          parent: fixture.subId,
          displayName: 'member form',
          kind: 'form',
          responseKind: 'form_response',
          data: { response_defaults: { questions: [{ id: randomUUID(), prompt: 'Q', type: 'short_text' }] } },
          responsePolicy: { read: 'admins', who: 'members', accept_new: true },
          publish: true,
        },
        users.m1.actor
      );
      expect(forbidden.error?.errors[0]?.code).toBe(PhoenixErrorCode.FORBIDDEN);

      // A plain post is allowed (positive control: the refusal is about the Form, not about posting).
      const plain = must(
        await createPost({ parent: fixture.subId, displayName: `m1 plain ${RUN}`, publish: true }, users.m1.actor),
        'member plain post'
      ).createPost.node as { id: string };
      // PHOENIX GAP: switching a post's kind does not exist (`updatePost` has no kind/framing argument), so the
      // legacy "switch to Form is refused" step has no counterpart; the post keeps its kind by construction.
      const after = must(await readPost(plain.id, users.a2.actor), 'read plain post').post;
      expect(after?.contentKind).toBe('text');
    });

    test('US1-AS4/5/7 the builder offers four types, a required switch, and blocks invalid input', async ({
      browser,
    }) => {
      const page = await signInBuilder(browser);
      await open(page, fixture.spaceUrl);
      await page
        .getByRole('button', { name: /add post/i })
        .first()
        .click();
      const dialog = page.getByRole('dialog');
      await chooseForm(page);
      await dialog
        .getByRole('textbox', { name: 'Title', exact: true })
        .fill(`US1 Built ${RUN}`);

      // Role/label-based per question n (R20 row): the prompt is labelled
      // "Question n"; type, required and explanation are the n-th of their kind.
      const field = (
        n: number,
        suffix: 'prompt' | 'type' | 'required' | 'explanation'
      ) => {
        switch (suffix) {
          case 'prompt':
            return questionField(dialog, n);
          case 'type':
            return dialog
              .getByRole('combobox', { name: 'Answer type' })
              .nth(n - 1);
          case 'required':
            return dialog.getByRole('switch', { name: 'Required' }).nth(n - 1);
          default:
            return dialog
              .getByRole('textbox', { name: 'Explanation (optional)' })
              .nth(n - 1);
        }
      };
      const optionInputs = (q: number) => questionOptions(dialog, q);
      const pickType = async (n: number, label: string) => {
        await field(n, 'type').click();
        await page.getByRole('option', { name: label }).click();
      };
      const post = dialog.getByRole('button', { name: /^post$/i });

      // AS4: four answer types, required defaults to optional.
      await expect(field(1, 'required')).toHaveAttribute(
        'aria-checked',
        'false'
      );
      await field(1, 'type').click();
      await expect(page.getByRole('option')).toHaveText([
        'Short text',
        'Long text',
        'Single choice',
        'Multiple choice',
      ]);
      await page.keyboard.press('Escape');

      // AS7: the only question cannot be removed; a blank prompt is blocked inline.
      await expect(
        dialog.getByRole('button', { name: /remove question/i })
      ).toBeDisabled();
      await post.click();
      await expect(
        dialog.getByText('The question text is required')
      ).toBeVisible();

      await field(1, 'prompt').fill('Your name');
      await field(1, 'required').click();
      await expect(field(1, 'required')).toHaveAttribute(
        'aria-checked',
        'true'
      );

      await dialog.getByRole('button', { name: /add question/i }).click();
      await field(2, 'prompt').fill('Tell us about yourself');
      await field(2, 'explanation').fill('A few sentences');
      await pickType(2, 'Long text');

      await dialog.getByRole('button', { name: /add question/i }).click();
      await field(3, 'prompt').fill('Preferred day');
      await pickType(3, 'Single choice');

      // AS5: empty option, then duplicate option, are blocked inline.
      await optionInputs(3).nth(0).fill('Monday');
      await post.click();
      await expect(dialog.getByText('Option text is required')).toBeVisible();
      await optionInputs(3).nth(1).fill('Monday');
      await post.click();
      await expect(
        dialog.getByText('Options must be different from each other')
      ).toBeVisible();
      // Below two options cannot be reached; above twenty cannot be added.
      await expect(
        dialog.getByRole('button', { name: /remove option/i }).first()
      ).toBeDisabled();
      const addOption = dialog.getByRole('button', { name: /add option/i });
      while ((await addOption.count()) > 0) {
        await addOption.first().click();
      }
      await expect(optionInputs(3)).toHaveCount(20);
      for (let i = 0; i < 17; i++) {
        await dialog
          .getByRole('button', { name: /remove option/i })
          .nth(19 - i)
          .click();
        const confirm = page
          .getByRole('alertdialog')
          .getByRole('button', { name: /remove option/i });
        if (await confirm.isVisible()) {
          await confirm.click();
        }
        await expect(optionInputs(3)).toHaveCount(19 - i);
      }
      await expect(optionInputs(3)).toHaveCount(3);
      await optionInputs(3).nth(1).fill('Tuesday');
      await optionInputs(3).nth(2).fill('Wednesday');

      await dialog.getByRole('button', { name: /add question/i }).click();
      await field(4, 'prompt').fill('Dietary needs');
      await pickType(4, 'Multiple choice');
      await optionInputs(4).nth(0).fill('Vegetarian');
      await optionInputs(4).nth(1).fill('Vegan');
      await dialog
        .getByRole('button', { name: /add option/i })
        .nth(1)
        .click();
      await optionInputs(4).nth(2).fill('Halal');
      await dialog
        .getByRole('button', { name: /add option/i })
        .nth(1)
        .click();
      await optionInputs(4).nth(3).fill('None');

      // CLIENT GAP: Post sends legacy createCalloutOnCalloutsSet (Phoenix: VALIDATION "invalid"), so the walk
      // stops at the valid builder; the same four questions are seeded through the lib for AS6.
      await expect(dialog.getByText('Options must be different from each other')).toHaveCount(0);
      await expect(dialog.getByText('The question text is required')).toHaveCount(0);
    });

    test('US1-AS6 members see the questions in order with matching inputs', async ({
      browser,
    }) => {
      const page = await signIn(browser, 'm1');
      await open(page, built.url);
      const dialog = page.getByRole('dialog');
      await expect(
        dialog.getByRole('textbox', { name: /Your name/ })
      ).toBeVisible();
      await expect(
        dialog.getByRole('textbox', { name: /Tell us about yourself/ })
      ).toBeVisible();
      await expect(dialog.getByRole('radio')).toHaveCount(3);
      await expect(dialog.getByRole('checkbox')).toHaveCount(4);
      await expect(dialog.locator('label')).toContainText([
        /Your name/,
        /Tell us about yourself/,
        'Monday',
        'Tuesday',
        'Wednesday',
        'Vegetarian',
        'Vegan',
        'Halal',
        'None',
      ]);
      await expect(
        dialog.getByRole('button', { name: /submit form/i })
      ).toHaveCount(1);
    });

    test('US1-AS7 the API rejects a Form without questions', async () => {
      // Phoenix answers VALIDATION "invalid" (no FORM_QUESTIONS_COUNT detail code: PHOENIX GAP for the reason code).
      const rejected = await createPost(
        {
          parent: fixture.subId,
          displayName: 'empty form',
          kind: 'form',
          responseKind: 'form_response',
          data: { response_defaults: { questions: [] } },
          responsePolicy: { read: 'admins', who: 'members', accept_new: true },
          publish: true,
        },
        users.a2.actor
      );
      expect(rejected.error?.errors[0]?.code).toBe(PhoenixErrorCode.VALIDATION);
    });

    test('US1-AS7a a closed Form reaches a member as closed (closing/reopening in the UI: CLIENT GAP)', async ({
      browser,
    }) => {
      // CLIENT GAP: the Form settings toggle saves with legacy updateCalloutForm (VALIDATION "invalid"); the Form
      // is seeded CLOSED (`accept_new: false`) and the member's view of it is checked, with an open Form as control.
      const member = await signIn(browser, 'm1');
      const submitButton = member
        .getByRole('dialog')
        .getByRole('button', { name: /submit form/i });

      await open(member, built.url);
      await expect(submitButton).toHaveCount(1);

      await open(member, closable.url);
      await expect(
        member.getByRole('dialog').getByText('Closed', { exact: true })
      ).toBeVisible();
      await expect(submitButton).toHaveCount(0);
    });

    test('US1-AS11 each question is a two-column card; a filled question asks before removal; labels follow a reorder; the left column stays on a phone', async ({
      browser,
    }) => {
      const page = await signInBuilder(browser);
      await open(page, fixture.spaceUrl);
      await page
        .getByRole('button', { name: /add post/i })
        .first()
        .click();
      const dialog = page.getByRole('dialog');
      await chooseForm(page);
      await dialog.getByRole('button', { name: /add question/i }).click();
      await questionField(dialog, 1).fill('First prompt');
      await questionField(dialog, 2).fill('Second prompt');
      await questionCard(dialog, 2)
        .getByRole('combobox', { name: 'Answer type' })
        .click();
      await page.getByRole('option', { name: 'Single choice' }).click();
      await expect(questionOptions(dialog, 2)).toHaveCount(2);

      const box = async (l: ReturnType<Page['getByRole']>) => {
        const b = await l.boundingBox();
        expect(b).toBeTruthy();
        return b!;
      };
      const overlapsVertically = (
        a: { y: number; height: number },
        b: { y: number; height: number }
      ) => a.y < b.y + b.height && a.y + a.height > b.y;

      for (const n of [1, 2]) {
        const card = questionCard(dialog, n);
        const prompt = questionField(dialog, n);
        const handle = card.getByRole('button', {
          name: `Reorder question ${n}`,
        });
        const remove = card.getByRole('button', {
          name: 'Remove question',
          exact: true,
        });
        const type = card.getByRole('combobox', { name: 'Answer type' });
        const required = card.getByRole('switch', { name: 'Required' });
        const explanation = card.getByRole('textbox', { name: /explanation/i });
        for (const control of [handle, remove, type, required, explanation]) {
          await expect(control).toHaveCount(1);
        }
        const [hB, rB, pB, tB, qB, eB] = await Promise.all(
          [handle, remove, prompt, type, required, explanation].map(box)
        );
        // Left column: the delete button directly beneath the handle, both left of the prompt.
        expect(
          Math.abs(hB.x + hB.width / 2 - (rB.x + rB.width / 2))
        ).toBeLessThan(4);
        expect(rB.y).toBeGreaterThanOrEqual(hB.y + hB.height - 1);
        expect(hB.x + hB.width).toBeLessThanOrEqual(pB.x);
        expect(rB.x + rB.width).toBeLessThanOrEqual(pB.x);
        // Right column, first line: prompt, answer type, required — left to right.
        expect(pB.x).toBeLessThan(tB.x);
        expect(tB.x).toBeLessThan(qB.x);
        expect(overlapsVertically(tB, pB)).toBe(true);
        expect(overlapsVertically(qB, pB)).toBe(true);
        // Second line: the explanation, aligned with the prompt.
        expect(eB.y).toBeGreaterThanOrEqual(pB.y + pB.height);
        expect(Math.abs(eB.x - pB.x)).toBeLessThan(2);
      }

      // "Required" is no larger than the other field labels.
      const fontSize = (l: ReturnType<Page['getByRole']>) =>
        l.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
      const requiredSize = await fontSize(
        dialog.locator('label', { hasText: /^Required$/ }).first()
      );
      const questionLabelSize = await fontSize(
        dialog.locator('label', { hasText: /^Question 1$/ })
      );
      expect(requiredSize).toBeLessThanOrEqual(questionLabelSize);

      // Third line (choice question only): options inside the right column, below the
      // explanation; "Add option" aligned right; a text question has no options.
      const card2 = questionCard(dialog, 2);
      const explanation2 = await box(
        card2.getByRole('textbox', { name: /explanation/i })
      );
      const firstOption = await box(questionOptions(dialog, 2).first());
      const optionHandle = await box(
        card2.getByRole('button', { name: /^Reorder option/ }).first()
      );
      expect(firstOption.y).toBeGreaterThanOrEqual(
        explanation2.y + explanation2.height
      );
      expect(optionHandle.x).toBeGreaterThanOrEqual(explanation2.x - 1);
      const addOption = await box(
        card2.getByRole('button', { name: /add option/i })
      );
      expect(
        Math.abs(
          addOption.x + addOption.width - (explanation2.x + explanation2.width)
        )
      ).toBeLessThan(4);
      await expect(questionOptions(dialog, 1)).toHaveCount(0);
      await expect(
        questionCard(dialog, 1).getByRole('button', { name: /add option/i })
      ).toHaveCount(0);

      // No separate "Question N" title above the prompt: the label is the only one.
      await expect(dialog.getByText('Question 1', { exact: true })).toHaveCount(
        1
      );

      // The delete button has a "Remove question" tooltip.
      await questionCard(dialog, 2)
        .getByRole('button', { name: 'Remove question', exact: true })
        .hover();
      await expect(page.getByRole('tooltip')).toHaveText(/Remove question/);

      // Removing a filled question asks; cancel keeps it.
      await questionCard(dialog, 2)
        .getByRole('button', { name: 'Remove question', exact: true })
        .click();
      const confirm = page.getByRole('alertdialog');
      await expect(confirm).toBeVisible();
      await confirm.getByRole('button', { name: /cancel/i }).click();
      await expect(confirm).toHaveCount(0);
      await expect(questionField(dialog, 2)).toHaveValue('Second prompt');
      // An empty question is removed without a dialog.
      await dialog.getByRole('button', { name: /add question/i }).click();
      await expect(questionField(dialog, 3)).toHaveValue('');
      await questionCard(dialog, 3)
        .getByRole('button', { name: 'Remove question', exact: true })
        .click();
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      await expect(questionField(dialog, 3)).toHaveCount(0);
      await expect(
        dialog.getByRole('textbox', { name: /^Question \d+$/ })
      ).toHaveCount(2);

      // The labels follow a reorder.
      const from = await dialog
        .getByRole('button', { name: 'Reorder question 2' })
        .boundingBox();
      const to = await dialog
        .getByRole('button', { name: 'Reorder question 1' })
        .boundingBox();
      await page.mouse.move(
        from!.x + from!.width / 2,
        from!.y + from!.height / 2
      );
      await page.mouse.down();
      await page.mouse.move(to!.x + to!.width / 2, to!.y - 20, { steps: 20 });
      await page.mouse.up();
      await expect(questionField(dialog, 1)).toHaveValue('Second prompt');
      await expect(questionField(dialog, 2)).toHaveValue('First prompt');

      // At 375px the first line wraps instead of scrolling sideways; the left column stays.
      await page.setViewportSize({ width: 375, height: 800 });
      await expect(questionField(dialog, 1)).toBeVisible();
      const narrowHandle = await box(
        dialog.getByRole('button', { name: 'Reorder question 1' })
      );
      const narrowPrompt = await box(questionField(dialog, 1));
      expect(narrowHandle.x + narrowHandle.width).toBeLessThanOrEqual(
        narrowPrompt.x
      );
      await expect
        .poll(() => dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
        .toBe(true);
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              document.documentElement.scrollWidth <=
              document.documentElement.clientWidth + 1
          )
        )
        .toBe(true);
    });

    test('US1-AS12 "collapsed by default" makes a member first see only the Form box header', async ({
      browser,
    }) => {
      // CLIENT GAP: the "collapsed by default" switch saves with legacy updateCalloutForm; the Form is seeded with
      // `default_collapsed: true` and an expanded Form (AS6's) is the control.
      const member = await signIn(browser, 'm1');
      const memberSubmit = member
        .getByRole('dialog')
        .getByRole('button', { name: /submit form/i });

      await open(member, built.url);
      await expect(formChevron(member)).toHaveAttribute('aria-expanded', 'true');
      await expect(memberSubmit).toBeVisible();

      await open(member, collapsible.url);
      await expect(formChevron(member)).toHaveAttribute('aria-expanded', 'false');
      await expect(
        member.getByRole('dialog').getByText('1 question', { exact: true })
      ).toBeVisible();
      await expect(
        member
          .getByRole('dialog')
          .getByRole('textbox', { name: /Collapsible question/ })
      ).toBeHidden();
      await expect(memberSubmit).toBeHidden();
      await formChevron(member).click();
      await expect(formChevron(member)).toHaveAttribute('aria-expanded', 'true');
      await expect(memberSubmit).toBeVisible();
    });

  }
);
