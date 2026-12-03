import { TestUserManager } from '@alkemio/tests-lib';
import { TestUser } from '@alkemio/tests-lib';
import { createAuthenticatedSessionFixture } from './fixtures/authenticated-session.fixture';
import { expect } from '@playwright/test';
import { TestScenarioFactory, TestScenarioConfig, OrganizationWithSpaceModel, CommunityMembershipPolicy, SpacePrivacyMode } from './helpers/scenario.helper';

const { test, setupAuthentication, teardownAuthentication } =
  createAuthenticatedSessionFixture({
    storageStateName: 'innovation-pack-seeding.example.json',
    cleanupAfterTests: process.env.cleanupAfterTests === 'true',
  });

const scenarioConfig: TestScenarioConfig = {
  name: 'seed-default-template-per-flow',
  organization: {
    verification: { setVerified: true },
  },
  // Optional space creation (kept minimal here); can be omitted if not needed.
  space: {
    about: {
      profile: {
        displayName: 'Seeded Space for Default Template Per Flow',
      },
    },
    collaboration: {
      addTutorialCallouts: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN],
    },
    settings: {
      privacy: { mode: SpacePrivacyMode.Private },
      membership: { policy: CommunityMembershipPolicy.Applications },
    },
  },
  // New: seed an Innovation Pack (provider org + templates) before tests execute
  innovationPack: {
    useBaseOrganization: true,
    providerOrganization: {
      about: { profile: { displayName: 'Provider Org for Pack - Example' } },
      verification: { setVerified: true },
    },
    pack: {
      displayName: 'Innovation Pack – Example',
      tags: ['innovation', 'pack', 'example'],
    },
    visibility: { listedInStore: true, searchVisibility: 'PUBLIC' },
    templates: [
      // ========== Callout Templates with different framing & response types ==========
      {
        type: 'CALLOUT' as any,
        profileDisplayName: 'Callout (None Framing, Post Responses)',
        calloutFramingType: 'NONE',
        calloutResponseTypes: ['POST'],
        calloutAllowedContributors: 'MEMBERS',
        postDefaultDescription: 'zzz',
      },
      {
        type: 'CALLOUT' as any,
        profileDisplayName: 'Callout (Memo Framing, Memo Responses)',
        calloutFramingType: 'MEMO',
        calloutResponseTypes: ['MEMO'],
        calloutAllowedContributors: 'ADMINS',
        // Optional: customize the memo framing markdown content
        calloutMemoFramingMarkdown:
          '# Guidelines\n\nPlease follow these guidelines:\n- Be respectful\n- Share knowledge\n- Collaborate openly',
      },
      {
        type: 'CALLOUT' as any,
        profileDisplayName: 'Callout (Link Framing, Multi-type Responses)',
        calloutFramingType: 'LINK',
        calloutResponseTypes: ['LINK'],
        calloutAllowedContributors: 'MEMBERS',
        // Optional: customize the link framing URI
        calloutLinkFramingUri: 'https://example.com/resources/detailed-guide',
      },
      {
        type: 'CALLOUT' as any,
        profileDisplayName: 'Callout (Whiteboard Framing, Memo Response Types)',
        calloutFramingType: 'WHITEBOARD',
        calloutResponseTypes: ['MEMO'],
        calloutAllowedContributors: 'MEMBERS',
      },
    ],
  },
};

// PHOENIX GAP: the scenario cannot create innovation packs (or forum discussions) yet — the TestScenarioConfig innovationPack/platformDiscussion sections are ignored.
type SeedModel = OrganizationWithSpaceModel & {
  innovationPack?: { id: string; nameId: string; templatesSetId: string; providerOrganizationId?: string };
  platformDiscussionId?: string;
};
let baseScenario: SeedModel;

test.describe.skip('Default template per flow state', () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(120_000);
    baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);

    // Optional: Auth as any user you need for later UI actions
    await setupAuthentication(browser, TestUserManager.users.globalAdmin.email);
  });

  test.afterAll(async () => {
    test.setTimeout(30_000);
    await teardownAuthentication();

    // Core cleanup for the base scenario
    await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
    // Note: The Innovation Pack provider organization is separate from the scenario org.
    // If you wish to delete it as well, add a helper or call delete via tests-lib here.
  });

  test.skip('Pack and all templates are created before tests execute', async () => {
    expect(baseScenario.scenarioSetupSucceeded).toBeTruthy();
    expect(baseScenario.innovationPack).toBeDefined();

    const pack = baseScenario.innovationPack!;
    expect(pack.id).toBeTruthy();
    expect(pack.templatesSetId).toBeTruthy();

    // Log pack details for inspection
    console.log(`Created Innovation Pack:
      - ID: ${pack.id}
      - NameID: ${pack.nameId}
      - TemplatesSetId: ${pack.templatesSetId}
      - Provider Org ID: ${pack.providerOrganizationId}
    `);
  });
});
