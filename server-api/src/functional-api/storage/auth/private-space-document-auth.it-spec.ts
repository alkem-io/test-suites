import { TestUser } from '@alkemio/tests-lib';
import {
  TestScenarioConfig,
  TestScenarioFactory,
  OrganizationWithSpaceModel,
  SpacePrivacyMode,
} from '@alkemio/tests-lib/legacy/scenario';
import {
  readPrivilege,
  sorted__create_read_update_delete_grant,
  sorted__create_read_update_delete_grant_contribute,
  sorted__create_read_update_delete_grant_contribute_globalAdmin,
  sorted__create_read_update_delete_grant_contribute_updateContent_globalAdmin,
  sorted__create_read_update_delete_grant_fileUp_fileDel,
  sorted__create_read_update_delete_grant_fileUp_fileDel_contribute,
  sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_globalAdmin,
  sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_updateContent_globalAdmin,
  sorted__create_read_update_delete_grant_fileUp_fileDel_globalAdmin,
  sorted__create_read_update_delete_grant_globalAdmin
} from './legacy-privileges';
import {
  expectBucketRow,
  FC_D34_OUTSIDER_FILE,
  FC_D34_OUTSIDER_IMAGE,
  FC_D34_OUTSIDER_LISTING,
  expectDocumentRow,
  rowKey,
  seedBlock,
  type BlockKey,
  type PhoenixRow,
  type SeededFile,
} from './document-auth.phoenix';

/**
 * Phoenix port of the legacy document-authorization matrix (see document-auth.phoenix.ts for how each legacy row is
 * checked: download status, listing, File.can.delete, File.folder). Every legacy row keeps its title; a row Phoenix
 * answers differently is skipped with its marker and evidence in PHOENIX_ROWS.
 */
const OUTSIDERS = [undefined, TestUser.NON_SPACE_MEMBER];
const PHOENIX_ROWS: Record<string, PhoenixRow> = Object.fromEntries(
  OUTSIDERS.flatMap(who => [
    // FC-D34: on a restricted space an outsider still gets the profile image (face tier) but no file listing,
    [rowKey('Access to Space Profile visual', 'document', who), FC_D34_OUTSIDER_IMAGE],
    [rowKey('Access to Space Profile visual', 'bucket', who), FC_D34_OUTSIDER_LISTING],
    // and neither reads nor lists the space's attached files.
    [rowKey('Access to Space Profile reference', 'document', who), FC_D34_OUTSIDER_FILE],
    [rowKey('Access to Space Profile reference', 'bucket', who), FC_D34_OUTSIDER_LISTING],
    [rowKey('Access to Space About (space storage)', 'document', who), FC_D34_OUTSIDER_FILE],
    [rowKey('Access to Space About (space storage)', 'bucket', who), FC_D34_OUTSIDER_LISTING],
  ])
);

let baseScenario: OrganizationWithSpaceModel;
const scenarioConfig: TestScenarioConfig = {
  name: 'storage-auth-private-space-document',
  space: {
    collaboration: {
      addPostCallout: true,
      addPostCollectionCallout: true,
      addWhiteboardCallout: true,
      addTutorialCallouts: false,
    },
    settings: {
      privacy: { mode: SpacePrivacyMode.Private },
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [
        TestUser.SPACE_MEMBER,
        TestUser.SPACE_ADMIN,
        TestUser.SUBSPACE_MEMBER,
        TestUser.SUBSPACE_ADMIN,
        TestUser.SUBSUBSPACE_MEMBER,
        TestUser.SUBSUBSPACE_ADMIN,
      ],
    },
  },
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
});

describe('Private Space - visual on profile', () => {
  describe('Access to Space Profile visual', () => {
    const block: BlockKey = 'Access to Space Profile visual';
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedBlock(block, baseScenario.space.id);
    });

    test.for`
      userRole                     | privileges                                 | expectedStatus
      ${undefined}                 | ${readPrivilege}                           | ${200}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${readPrivilege}                           | ${200}
      ${TestUser.SPACE_MEMBER}     | ${readPrivilege}                           | ${200}
    `(
      'User: "$userRole" has privileges: "$privileges" (REST $expectedStatus) on space profile visual document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                | parentEntityType
      ${undefined}                 | ${readPrivilege}                                          | ${'SPACE_ABOUT'}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_globalAdmin} | ${'SPACE_ABOUT'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel} | ${'SPACE_ABOUT'}
      ${TestUser.NON_SPACE_MEMBER} | ${readPrivilege}                                          | ${'SPACE_ABOUT'}
      ${TestUser.SPACE_MEMBER}     | ${readPrivilege}                                          | ${'SPACE_ABOUT'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space profile storage bucket',
      async ({ userRole, privileges, parentEntityType }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'bucket', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectBucketRow(seed, userRole, privileges, parentEntityType, phoenix);
      }
    );

  });

  describe('Access to Space Profile reference', () => {
    const block: BlockKey = 'Access to Space Profile reference';
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedBlock(block, baseScenario.space.id);
    });

    test.for`
      userRole                     | privileges                                 | expectedStatus
      ${undefined}                 | ${readPrivilege}                           | ${200}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${readPrivilege}                           | ${200}
      ${TestUser.SPACE_MEMBER}     | ${readPrivilege}                           | ${200}
    `(
      'User: "$userRole" has privileges: "$privileges" (REST $expectedStatus) on space profile reference document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                | parentEntityType
      ${undefined}                 | ${readPrivilege}                                          | ${'SPACE_ABOUT'}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_globalAdmin} | ${'SPACE_ABOUT'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel} | ${'SPACE_ABOUT'}
      ${TestUser.NON_SPACE_MEMBER} | ${readPrivilege}                                          | ${'SPACE_ABOUT'}
      ${TestUser.SPACE_MEMBER}     | ${readPrivilege}                                          | ${'SPACE_ABOUT'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space profile storage bucket',
      async ({ userRole, privileges, parentEntityType }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'bucket', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectBucketRow(seed, userRole, privileges, parentEntityType, phoenix);
      }
    );

  });

  describe('Access to Space About (space storage)', () => {
    const block: BlockKey = 'Access to Space About (space storage)';
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedBlock(block, baseScenario.space.id);
    });

    test.for`
      userRole                     | privileges                                 | expectedStatus
      ${undefined}                 | ${readPrivilege}                           | ${200}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${readPrivilege}                           | ${200}
      ${TestUser.SPACE_MEMBER}     | ${readPrivilege}                           | ${200}
    `(
      'User: "$userRole" has privileges: "$privileges" (REST $expectedStatus) on space about document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                | parentEntityType
      ${undefined}                 | ${readPrivilege}                                          | ${'SPACE_ABOUT'}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_globalAdmin} | ${'SPACE_ABOUT'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel} | ${'SPACE_ABOUT'}
      ${TestUser.NON_SPACE_MEMBER} | ${readPrivilege}                                          | ${'SPACE_ABOUT'}
      ${TestUser.SPACE_MEMBER}     | ${readPrivilege}                                          | ${'SPACE_ABOUT'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space about storage bucket',
      async ({ userRole, privileges, parentEntityType }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'bucket', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectBucketRow(seed, userRole, privileges, parentEntityType, phoenix);
      }
    );

  });

  describe('Access to Link collections', () => {
    const block: BlockKey = 'Access to Link collections';
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedBlock(block, baseScenario.space.id);
    });

    test.for`
      userRole                     | privileges                                            | expectedStatus
      ${undefined}                 | ${undefined}                                          | ${403}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                          | ${403}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                             | ${200}
    `(
      'User: "$userRole" has privileges: "$privileges" (REST $expectedStatus) on space link collection callout document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                           | parentEntityType
      ${undefined}                 | ${undefined}                                                         | ${undefined}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_globalAdmin} | ${'CALLOUT_FRAMING'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute} | ${'CALLOUT_FRAMING'}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                                         | ${undefined}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'FILE_UPLOAD', 'READ']}                             | ${'CALLOUT_FRAMING'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space link collection callout storage bucket',
      async ({ userRole, privileges, parentEntityType }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'bucket', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectBucketRow(seed, userRole, privileges, parentEntityType, phoenix);
      }
    );

  });

  describe('Access to Call for Posts Post Card visual(banner) documents', () => {
    const block: BlockKey = 'Access to Call for Posts Post Card visual(banner) documents';
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedBlock(block, baseScenario.space.id);
    });

    test.for`
      userRole                     | privileges                                            | expectedStatus
      ${undefined}                 | ${undefined}                                          | ${403}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                          | ${403}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                             | ${200}
    `(
      'User: "$userRole" has privileges: "$privileges" (REST $expectedStatus) on post card visual document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                           | parentEntityType
      ${undefined}                 | ${undefined}                                                         | ${undefined}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_globalAdmin} | ${'POST'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute} | ${'POST'}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                                         | ${undefined}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'FILE_UPLOAD', 'READ']}                             | ${'POST'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space post collection callout storage bucket',
      async ({ userRole, privileges, parentEntityType }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'bucket', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectBucketRow(seed, userRole, privileges, parentEntityType, phoenix);
      }
    );

  });

  describe('Access to Call for Posts Post Card reference documents', () => {
    const block: BlockKey = 'Access to Call for Posts Post Card reference documents';
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedBlock(block, baseScenario.space.id);
    });

    test.for`
      userRole                     | privileges                                            | expectedStatus
      ${undefined}                 | ${undefined}                                          | ${403}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                          | ${403}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                             | ${200}
    `(
      'User: "$userRole" has privileges: "$privileges" (REST $expectedStatus) on post card reference document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                           | parentEntityType
      ${undefined}                 | ${undefined}                                                         | ${undefined}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_globalAdmin} | ${'POST'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute} | ${'POST'}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                                         | ${undefined}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'FILE_UPLOAD', 'READ']}                             | ${'POST'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space post collection callout storage bucket',
      async ({ userRole, privileges, parentEntityType }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'bucket', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectBucketRow(seed, userRole, privileges, parentEntityType, phoenix);
      }
    );

  });

  describe('Access to Call for Whitaboards Whiteboard visual(banner) documents', () => {
    const block: BlockKey = 'Access to Call for Whitaboards Whiteboard visual(banner) documents';
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedBlock(block, baseScenario.space.id);
    });

    test.for`
      userRole                     | privileges                                                          | expectedStatus
      ${undefined}                 | ${undefined}                                                        | ${403}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_updateContent_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute}               | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                                        | ${403}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                                           | ${200}
    `(
      'User: "$userRole" has privileges: "$privileges" (REST $expectedStatus) on whiteboard collection callout document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                                         | parentEntityType
      ${undefined}                 | ${undefined}                                                                       | ${undefined}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_updateContent_globalAdmin} | ${'WHITEBOARD'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute}               | ${'WHITEBOARD'}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                                                       | ${undefined}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'FILE_UPLOAD', 'READ']}                                           | ${'WHITEBOARD'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space whiteboard collection callout storage bucket',
      async ({ userRole, privileges, parentEntityType }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'bucket', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectBucketRow(seed, userRole, privileges, parentEntityType, phoenix);
      }
    );

  });

  describe('Access to Call for Posts Callout reference documents', () => {
    const block: BlockKey = 'Access to Call for Posts Callout reference documents';
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedBlock(block, baseScenario.space.id);
    });

    test.for`
      userRole                     | privileges                                            | expectedStatus
      ${undefined}                 | ${undefined}                                          | ${403}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                          | ${403}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                             | ${200}
    `(
      'User: "$userRole" has privileges: "$privileges" (REST $expectedStatus) on post callout reference document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                           | parentEntityType
      ${undefined}                 | ${undefined}                                                         | ${undefined}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_globalAdmin} | ${'CALLOUT_FRAMING'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute} | ${'CALLOUT_FRAMING'}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                                         | ${undefined}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'FILE_UPLOAD', 'READ']}                             | ${'CALLOUT_FRAMING'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space link collection callout storage bucket',
      async ({ userRole, privileges, parentEntityType }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'bucket', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectBucketRow(seed, userRole, privileges, parentEntityType, phoenix);
      }
    );

  });

  describe('Access to Call for Posts Callout visual(banner) documents', () => {
    const block: BlockKey = 'Access to Call for Posts Callout visual(banner) documents';
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedBlock(block, baseScenario.space.id);
    });

    test.for`
      userRole                     | privileges                                            | expectedStatus
      ${undefined}                 | ${undefined}                                          | ${403}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                          | ${403}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                             | ${200}
    `(
      'User: "$userRole" has privileges: "$privileges" (REST $expectedStatus) on post callout visual document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                           | parentEntityType
      ${undefined}                 | ${undefined}                                                         | ${undefined}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_globalAdmin} | ${'CALLOUT_FRAMING'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute} | ${'CALLOUT_FRAMING'}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                                         | ${undefined}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'FILE_UPLOAD', 'READ']}                             | ${'CALLOUT_FRAMING'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space link collection callout storage bucket',
      async ({ userRole, privileges, parentEntityType }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'bucket', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectBucketRow(seed, userRole, privileges, parentEntityType, phoenix);
      }
    );

  });

  describe('Access to Whiteboard Callout visual(banner) documents', () => {
    const block: BlockKey = 'Access to Whiteboard Callout visual(banner) documents';
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedBlock(block, baseScenario.space.id);
    });

    test.for`
      userRole                     | privileges                                                          | expectedStatus
      ${undefined}                 | ${undefined}                                                        | ${403}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_updateContent_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute}               | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                                        | ${403}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                                           | ${200}
    `(
      'User: "$userRole" has privileges: "$privileges" (REST $expectedStatus) on whiteboard callout document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                                         | parentEntityType
      ${undefined}                 | ${undefined}                                                                       | ${undefined}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_updateContent_globalAdmin} | ${'WHITEBOARD'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute}               | ${'WHITEBOARD'}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                                                       | ${undefined}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'FILE_UPLOAD', 'READ']}                                           | ${'WHITEBOARD'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space whiteboard callout storage bucket',
      async ({ userRole, privileges, parentEntityType }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'bucket', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectBucketRow(seed, userRole, privileges, parentEntityType, phoenix);
      }
    );

  });

  describe('Access to WhiteboardRt Callout visual(banner) documents', () => {
    const block: BlockKey = 'Access to WhiteboardRt Callout visual(banner) documents';
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedBlock(block, baseScenario.space.id);
    });

    test.for`
      userRole                     | privileges                                                          | expectedStatus
      ${undefined}                 | ${undefined}                                                        | ${403}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_updateContent_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute}               | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                                        | ${403}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                                           | ${200}
    `(
      'User: "$userRole" has privileges: "$privileges" (REST $expectedStatus) on whiteboardRt callout document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                                         | parentEntityType
      ${undefined}                 | ${undefined}                                                                       | ${undefined}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_updateContent_globalAdmin} | ${'WHITEBOARD'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute}               | ${'WHITEBOARD'}
      ${TestUser.NON_SPACE_MEMBER} | ${undefined}                                                                       | ${undefined}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'FILE_UPLOAD', 'READ']}                                           | ${'WHITEBOARD'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space whiteboardRt callout storage bucket',
      async ({ userRole, privileges, parentEntityType }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'bucket', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectBucketRow(seed, userRole, privileges, parentEntityType, phoenix);
      }
    );

  });

});
