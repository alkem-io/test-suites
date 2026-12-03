import { TestUser } from '@alkemio/tests-lib';
import { OrganizationWithSpaceModel, TestScenarioFactory } from '@alkemio/tests-lib/legacy/scenario';
import { responsesOf } from '../../callout/phoenix-posts.helpers';
import { createLiveR25Form, submitR25Answers } from '../poll-form-template.request.params';

/**
 * workspace#080, ruling R25 (server#6435) — US5-AS1/AS2/AS5/AS6, FR-025–FR-027b: a callout template may carry a Poll
 * or a Form; the template keeps the definition only and is never respondable.
 *
 * PHOENIX GAP: a legacy CALLOUT template is a Phoenix POST template (phoenix specs/000-domain-model/templates.md:29),
 * and `createTemplate(scope: <space>, kind: POST, …)` answers UNAVAILABLE; core log: "createTemplate transaction:
 * this template kind needs a structural body: unavailable". There is no deleteTemplate either. Every case that needs
 * a callout template is skipped; the live-post positive control runs.
 */
let baseScenario: OrganizationWithSpaceModel;

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario({
    name: 'r25-callout-templates',
    space: { community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_MEMBER] } },
  });
});

describe('R25 — a callout template carries a Poll (US5-AS5, FR-027)', () => {
  // PHOENIX GAP: createTemplate(kind: POST) UNAVAILABLE ("needs a structural body").
  test.skip('createTemplate (CALLOUT) keeps the poll title, options in order and settings, with no votes', async () => {});
});

describe('R25 — a callout template carries a Form (US5-AS1/AS2, FR-025–FR-027)', () => {
  // PHOENIX GAP: createTemplate(kind: POST) UNAVAILABLE ("needs a structural body").
  test.skip('createTemplate (CALLOUT) keeps the Form title, description, questions (types, options, required) and settings', async () => {});
});

describe('R25 — a template Form never accepts responses (US5-AS6, FR-027b)', () => {
  // PHOENIX GAP: no callout template Form exists to submit to (createTemplate(kind: POST) UNAVAILABLE).
  test.skip('submitCalloutFormResponse on a callout template Form is refused with FORM_TEMPLATE_NOT_RESPONDABLE', async () => {});

  test('positive control: the same definition on a live Post accepts the same answers from the same persona', async () => {
    const live = await createLiveR25Form(baseScenario.space.id, 'form-live', TestUser.GLOBAL_ADMIN);

    const responseId = await submitR25Answers(live, TestUser.GLOBAL_ADMIN);

    expect(responseId).toBeTruthy();
    const responses = await responsesOf(live.id, TestUser.GLOBAL_ADMIN);
    expect(responses.map(r => r.id)).toContain(responseId);
  });
});

describe('R25 — a template Form definition is edited by the template admin (FR-027b, R25d)', () => {
  // PHOENIX GAP: no callout template Form exists (createTemplate(kind: POST) UNAVAILABLE).
  test.skip('a space member (no UPDATE on the template) cannot edit the template Form, and it is left unchanged', async () => {});
  // PHOENIX GAP: no callout template Form exists (createTemplate(kind: POST) UNAVAILABLE).
  test.skip('positive control: the template admin (space admin) edits the title, a question and a setting', async () => {});
});

describe('R25 — a Form callout template is removed like any template (server#6435)', () => {
  // PHOENIX GAP: no callout template, and no deleteTemplate mutation.
  test.skip('deleteTemplate by the template admin removes the Form template: it can no longer be read', async () => {});
});
