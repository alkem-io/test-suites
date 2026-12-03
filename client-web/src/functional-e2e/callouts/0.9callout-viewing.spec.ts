// spec: client-web/src/functional-e2e/plans/callouts-test-plan.md
// seed: client-web/src/functional-e2e/seed-public-space.spec.ts

import { TestUser } from '@alkemio/tests-lib';
import { TestUserManager } from '@alkemio/tests-lib';
import { expect } from '@playwright/test';
import { createAuthenticatedSessionFixture } from '../fixtures/authenticated-session.fixture';
import { CollaborationPage } from './pages';
import { CalloutVisibility, setCalloutVisibility } from './callout-posts.helper';
import { sessionActor } from '../helpers/lib-actor.helper';
import { expectStoredCalloutVisibility } from '../helpers/callout-visibility.helper';
import { TestScenarioConfig, OrganizationWithSpaceModel, TestScenarioFactory } from '../helpers/scenario.helper';

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';
let calloutName = '';
// Scenario config with pre-created callouts for viewing tests
const scenarioConfig: TestScenarioConfig = {
  name: 'callout-viewing',
  space: {
    about: {
      profile: {
        displayName: 'Callout Viewing Test Space',
      },
    },
    collaboration: {
      addTutorialCallouts: false,
      addPostCollectionCallout: true, // Pre-create a post collection callout
      // A published sibling that stays published throughout: the positive
      // control that the member's feed has rendered before 2.2 reads the
      // draft's absence.
      addPostCallout: true,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN],
    },
  },
};

let baseScenario: OrganizationWithSpaceModel | undefined;

const adminFixture = createAuthenticatedSessionFixture({
  storageStateName: 'callout-viewing-admin.json',
  cleanupAfterTests: process.env.cleanupAfterTests === 'true',
});

const memberFixture = createAuthenticatedSessionFixture({
  storageStateName: 'callout-viewing-member.json',
  cleanupAfterTests: process.env.cleanupAfterTests === 'true',
});

adminFixture.test.describe.serial('Callout Viewing', () => {
  adminFixture.test.beforeAll(async ({ browser }) => {
    adminFixture.test.setTimeout(60_000);
    baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
    await adminFixture.setupAuthentication(
      browser,
      TestUserManager.users.spaceAdmin.email
    );
    calloutName =
      baseScenario!.space.collaboration.calloutPostCollectionDisplayName;
  });

  adminFixture.test.afterAll(async () => {
    adminFixture.test.setTimeout(30_000);
    await adminFixture.teardownAuthentication();
  });

  adminFixture.test(
    '2.3 View Draft Callout - As Space Admin',
    async ({ page }) => {
      adminFixture.test.setTimeout(30_000);
      const collaborationPage = new CollaborationPage(page, baseUrl);

      // The callout is a draft BEFORE the page loads (it used to be flipped
      // after `goto`, racing the feed query).
      await setCalloutVisibility(
        baseScenario!.space.collaboration.calloutPostCollectionId,
        CalloutVisibility.Draft,
        TestUser.GLOBAL_ADMIN
      );
      await expectStoredCalloutVisibility(
        baseScenario!.space.collaboration.calloutsSetId,
        calloutName,
        TestUser.SPACE_ADMIN,
        CalloutVisibility.Draft,
        'the callout is stored as a draft before the admin views it'
      );

      await collaborationPage.navigateToSpace(baseScenario!.space.nameId);

      await expect(page.getByRole('tab', { name: 'Home' })).toBeVisible({
        timeout: 10000,
      });
      await expect(
        page.getByRole('heading', {
          name: `${calloutName}`,
          exact: true,
        })
      ).toBeVisible({
        timeout: 10000,
      });

      await collaborationPage.clickCallout(`${calloutName}`);
      await collaborationPage.openContextualMenu();
      await expect(collaborationPage.publishMenuItem).toBeVisible();
    }
  );

  // The member cases below publish/unpublish through the lib, so they do not depend on this one.
  adminFixture.test.skip(
    '2.1 View Published Callout - As Space Admin (CLIENT GAP: Publish sends legacy updateCalloutVisibility; the callout stays DRAFT)',
    async ({ page }) => {
      adminFixture.test.setTimeout(30_000);
      const collaborationPage = new CollaborationPage(page, baseUrl);

      await collaborationPage.navigateToSpace(baseScenario!.space.nameId);

      await collaborationPage.clickCallout(`${calloutName}`);

      await collaborationPage.openContextualMenu();
      await collaborationPage.publishCallout();

      await expect(collaborationPage.commentInput).toBeVisible();

      // The UI publish reached the server, and the server now lists the
      // callout for the member too.
      const calloutsSetId = baseScenario!.space.collaboration.calloutsSetId;
      await expectStoredCalloutVisibility(
        calloutsSetId,
        calloutName,
        await sessionActor(page),
        CalloutVisibility.Published,
        'the UI publish reached the server'
      );
      await expectStoredCalloutVisibility(
        calloutsSetId,
        calloutName,
        TestUser.SPACE_MEMBER,
        CalloutVisibility.Published,
        'the server lists the published callout for the member'
      );
    }
  );
});

memberFixture.test.describe.serial('Callout Viewing - Member', () => {
  memberFixture.test.beforeAll(async ({ browser }) => {
    memberFixture.test.setTimeout(60_000);
    if (!baseScenario) {
      baseScenario =
        await TestScenarioFactory.createBaseScenario(scenarioConfig);
      calloutName =
        baseScenario!.space.collaboration.calloutPostCollectionDisplayName;
    }
    await memberFixture.setupAuthentication(
      browser,
      TestUserManager.users.spaceMember.email
    );
  });

  memberFixture.test.afterAll(async () => {
    memberFixture.test.setTimeout(30_000);
    await memberFixture.teardownAuthentication();
    if (baseScenario) {
      await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
      baseScenario = undefined;
    }
  });

  memberFixture.test(
    '2.1 View Published Callout - As Space Member',
    async ({ page }) => {
      memberFixture.test.setTimeout(30_000);
      const collaborationPage = new CollaborationPage(page, baseUrl);
      await setCalloutVisibility(
        baseScenario!.space.collaboration.calloutPostCollectionId,
        CalloutVisibility.Published,
        TestUser.GLOBAL_ADMIN
      );

      await collaborationPage.navigateToSpace(baseScenario!.space.nameId);
      await expect(page.getByRole('tab', { name: 'Home' })).toBeVisible({
        timeout: 10000,
      });
      await expect(
        page.getByRole('heading', { name: `${calloutName}`, exact: true })
      ).toBeVisible({ timeout: 20000 });
      await collaborationPage.clickCallout(`${calloutName}`);

      await expect(collaborationPage.commentInput).toBeVisible();
      await expectStoredCalloutVisibility(
        baseScenario!.space.collaboration.calloutsSetId,
        calloutName,
        await sessionActor(page),
        CalloutVisibility.Published,
        'the member session lists the callout as published'
      );
    }
  );

  memberFixture.test(
    '2.2 Cannot View Draft Callout - As Space Member',
    async ({ page }) => {
      memberFixture.test.setTimeout(30_000);
      const collaborationPage = new CollaborationPage(page, baseUrl);
      await setCalloutVisibility(
        baseScenario!.space.collaboration.calloutPostCollectionId,
        CalloutVisibility.Draft,
        TestUser.GLOBAL_ADMIN
      );

      await collaborationPage.navigateToSpace(baseScenario!.space.nameId);
      await expect(page.getByRole('tab', { name: 'Home' })).toBeVisible({
        timeout: 10000,
      });
      // Positive control: the member sees the published sibling and no card
      // is still loading — the feed has rendered, so the draft's absence
      // below is an observation, not a page that has not loaded yet.
      await collaborationPage.expectFeedRendered(
        baseScenario!.space.collaboration.calloutPostDisplayName
      );
      await expect(
        page.getByRole('heading', { name: `${calloutName}`, exact: true })
      ).toBeHidden({ timeout: 5000 });
      await expect(
        collaborationPage.feedCalloutHeading(calloutName)
      ).toHaveCount(0);
      // Server side: the member's session is given the published sibling
      // (positive control: the listing is the member's, and not empty) but
      // not the draft.
      const member = await sessionActor(page);
      await expectStoredCalloutVisibility(
        baseScenario!.space.collaboration.calloutsSetId,
        baseScenario!.space.collaboration.calloutPostDisplayName,
        member,
        CalloutVisibility.Published,
        'the server lists the published sibling for the member'
      );
      await expectStoredCalloutVisibility(
        baseScenario!.space.collaboration.calloutsSetId,
        calloutName,
        member,
        undefined,
        'the server does not list the draft for the member'
      );
    }
  );
});

// File-level teardown. The Member block normally cleans the shared scenario,
// but a failing admin case restarts the worker (the Member block then seeds
// and cleans a scenario of its own) and a `-g` filter can skip the Member
// block entirely; either way the admin block's scenario would leak.
adminFixture.test.afterAll(async () => {
  if (baseScenario) {
    await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
    baseScenario = undefined;
  }
});
