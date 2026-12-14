import { listMails, markMailbox, TestUser, TestUserManager, UniqueIDGenerator, waitForMail, type Mail } from '@alkemio/tests-lib';
import { CalloutFormResponseVisibility } from './form.request.params';
import {
  answersFor,
  createFormCallout,
  FormCallout,
  submitFormResponse,
  uniqueFormName,
} from './form.request.params';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

/**
 * The one presentation rule that needs the mail sink (R17/R18): a Form's
 * `title` and `description` never reach a notification — the response receipt
 * names the Post by its display name.
 *
 * Phoenix: mail is read from Swarmail since a mark, scoped by the Form post's run-unique display name.
 *
 * Split out of `form-presentation.it-spec.ts` and kept OFF the nightly
 * (`vitest.config.ts`, nightly `exclude`): its positive control is a single
 * receipt mail, and the shared test cluster's MailSlurper drops a few mails per
 * run mid-DATA (2026-10-29 01:09:55 UTC, run 40792632135), which reads as a
 * red for a rule the product has never broken. Run it locally with
 * `pnpm test:callouts`; put it back on the nightly once the sink is replaced.
 */

const uniqueId = UniqueIDGenerator.getID();
const ADMINS = CalloutFormResponseVisibility.Admins;

const scenarioConfig: TestScenarioConfig = {
  name: 'form-presentation-receipt',
  space: {
    collaboration: {
      addPostCallout: false,
      addPostCollectionCallout: false,
      addWhiteboardCallout: false,
      addTutorialCallouts: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN],
    },
  },
};

let baseScenario: OrganizationWithSpaceModel;

const setId = () => baseScenario.space.collaboration.calloutsSetId;

const newForm = (
  tag: string,
  options: Omit<Parameters<typeof createFormCallout>[1], 'displayName'> = {}
) =>
  createFormCallout(setId(), {
    ...options,
    displayName: uniqueFormName(`${tag}-${uniqueId}`),
  });

const respond = async (form: FormCallout) => {
  const result = await submitFormResponse(
    form.formId,
    answersFor(form.questions),
    ADMINS,
    TestUser.SPACE_MEMBER
  );
  if (!result.data?.submitCalloutFormResponse.id) {
    throw new Error(
      `the member could not respond: ${JSON.stringify(
        result.error?.errors ?? result
      )}`
    );
  }
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

describe('Form presentation — never in a notification', () => {
  // The receipt is sent on develop 3f4861a (purpose `user_collaboration_callout_form_response_receipt`; enabled
  // 2026-12-14). On 2026-12-03 no mail about a Form was sent at all.
  test('the receipt for a titled Form names the Post, not the Form title or description', async () => {
    const titleMarker = `form-title-${uniqueId}`;
    const descriptionMarker = `form-description-${uniqueId}`;
    const form = await newForm('mail', { title: titleMarker, description: descriptionMarker });
    const memberEmail = TestUserManager.users.spaceMember.email;
    const since = await markMailbox();

    await respond(form);

    // Positive control: the receipt to the submitter arrives and names the Post (scoped by its run-unique name).
    // The subject is the receipt's own ("<space> - Your response to "<post>" was received"), so a mail about the
    // Form's publication cannot stand in for it.
    const receipt = await waitForMail({ to: memberEmail, subject: `Your response to "${form.displayName}" was received`, since }, 60_000);
    expect(receipt.subject).toContain(form.displayName);
    // Every mail about this Form since the mark (receipt + any admin mail) carries neither marker.
    const text = (m: Mail) => `${m.subject}\n${m.html ?? ''}\n${m.text ?? ''}`;
    const about = (await listMails({ since }, 250)).filter(
      m => text(m).includes(form.displayName) || text(m).includes(titleMarker) || text(m).includes(descriptionMarker)
    );
    expect(about.length).toBeGreaterThanOrEqual(1);
    for (const mail of about) {
      expect(text(mail)).not.toContain(titleMarker);
      expect(text(mail)).not.toContain(descriptionMarker);
    }
  });
});
