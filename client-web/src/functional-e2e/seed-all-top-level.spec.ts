import { expect } from '@playwright/test';
import { TestUserManager } from '@alkemio/tests-lib';
import { TestUser } from '@alkemio/tests-lib';
import { createAuthenticatedSessionFixture } from './fixtures/authenticated-session.fixture';
import { TestScenarioFactory, TestScenarioConfig, OrganizationWithSpaceModel, CommunityMembershipPolicy, SpacePrivacyMode } from './helpers/scenario.helper';

const { test, setupAuthentication, teardownAuthentication } =
  createAuthenticatedSessionFixture({
    storageStateName: 'innovation-pack-seeding.example.json',
    cleanupAfterTests: process.env.cleanupAfterTests === 'true',
  });

const scenarioConfig: TestScenarioConfig = {
  name: 'seed-innovation-pack-with-templates',
  organization: {
    verification: { setVerified: true },
  },
  // Optional space creation (kept minimal here); can be omitted if not needed.
  space: {
    about: {
      profile: {
        displayName: 'Seeded Space for Pack Example',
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
      privacy: { mode: SpacePrivacyMode.Public },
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
      { type: 'WHITEBOARD' as any, profileDisplayName: 'WB Template A' },
      {
        type: 'POST' as any,
        profileDisplayName: 'Post Template A',
        postDefaultDescription: 'Default text for posts',
      },
      {
        type: 'COMMUNITY_GUIDELINES' as any,
        profileDisplayName: 'Community Guidelines A',
      },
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
  // ========== Virtual Contributors Configuration ==========
  // Optional: create Virtual Contributors hosted by an organization
  virtualContributors: {
    useBaseOrganization: true,
    hostOrganization: {
      about: { profile: { displayName: 'VC Host Organization - Example' } },
      verification: { setVerified: true },
    },
    visibility: { listedInStore: true, searchVisibility: 'PUBLIC' },
    virtualContributors: [
      {
        profileDisplayName: 'Expert Assistant',
        profileDescription:
          'An expert assistant to help with complex questions',
        nameID: 'expert-assistant-01',
        aiPersona: {
          engine: 'OPENAI_ASSISTANT',
          prompt: ['You are an expert in technology and innovation.'],
        },
        bodyOfKnowledgeType: 'ALKEMIO_KNOWLEDGE_BASE',
        dataAccessMode: 'SPACE_PROFILE',
      },
    ],
  },
  // ========== Platform Discussion (optional) ==========
  platformDiscussion: {
    title: 'Alkemio forum discussion',
  },
};

// PHOENIX GAP: the scenario cannot create innovation packs (or forum discussions) yet — the TestScenarioConfig innovationPack/platformDiscussion sections are ignored.
type SeedModel = OrganizationWithSpaceModel & {
  innovationPack?: { id: string; nameId: string; templatesSetId: string; providerOrganizationId?: string };
  platformDiscussionId?: string;
};
let baseScenario: SeedModel;

// Keep test mode serial to ensure clean create/cleanup lifecycle
(test.describe as any).configure?.({ mode: 'serial' });

test.describe.skip('Innovation Pack seeding via TestScenarioFactory', () => {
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

  test.skip('Pack and all templates are created before tests execute (PHOENIX GAP: the scenario cannot create innovation packs (or forum discussions) yet — the TestScenarioConfig innovationPack/platformDiscussion sections are ignored)', async () => {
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
