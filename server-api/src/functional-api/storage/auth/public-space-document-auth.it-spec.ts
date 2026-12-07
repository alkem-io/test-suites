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
const PHOENIX_ROWS: Record<string, PhoenixRow> = {};

let baseScenario: OrganizationWithSpaceModel;
const scenarioConfig: TestScenarioConfig = {
  name: 'storage-auth-public-space-document',
  space: {
    collaboration: {
      addPostCallout: true,
      addPostCollectionCallout: true,
      addWhiteboardCallout: true,
      addTutorialCallouts: false,
    },
    settings: {
      privacy: { mode: SpacePrivacyMode.Public },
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

describe('Public Space - visual on profile', () => {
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
      'User: "$userRole" has this privileges: "$privileges" to space profile visual document',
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
      'User: "$userRole" has this privileges: "$privileges" to space profile reference document',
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
      'User: "$userRole" has this privileges: "$privileges" to space about (storageBucket) document',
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
      ${undefined}                 | ${['READ']}                                           | ${200}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                           | ${200}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                             | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space link collection callout (storageBucket) document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                           | parentEntityType
      ${undefined}                 | ${['READ']}                                                          | ${'CALLOUT_FRAMING'}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_globalAdmin} | ${'CALLOUT_FRAMING'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute} | ${'CALLOUT_FRAMING'}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                                          | ${'CALLOUT_FRAMING'}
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
      ${undefined}                 | ${['READ']}                                           | ${200}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                           | ${200}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                             | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space visual for post of call for post  callout (storageBucket) document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                           | parentEntityType
      ${undefined}                 | ${['READ']}                                                          | ${'POST'}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_globalAdmin} | ${'POST'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute} | ${'POST'}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                                          | ${'POST'}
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
      ${undefined}                 | ${['READ']}                                           | ${200}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                           | ${200}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                             | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space visual for post of call for post  callout (storageBucket) document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                           | parentEntityType
      ${undefined}                 | ${['READ']}                                                          | ${'POST'}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_globalAdmin} | ${'POST'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute} | ${'POST'}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                                          | ${'POST'}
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
      ${undefined}                 | ${['READ']}                                                         | ${200}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_updateContent_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute}               | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                                         | ${200}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                                           | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space visual for whiteboard of call for whiteboards callout (storageBucket) document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                                         | parentEntityType
      ${undefined}                 | ${['READ']}                                                                        | ${'WHITEBOARD'}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_updateContent_globalAdmin} | ${'WHITEBOARD'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute}               | ${'WHITEBOARD'}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                                                        | ${'WHITEBOARD'}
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
      ${undefined}                 | ${['READ']}                                           | ${200}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                           | ${200}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                             | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space visual for post of call for post  callout (storageBucket) document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                           | parentEntityType
      ${undefined}                 | ${['READ']}                                                          | ${'CALLOUT_FRAMING'}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_globalAdmin} | ${'CALLOUT_FRAMING'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute} | ${'CALLOUT_FRAMING'}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                                          | ${'CALLOUT_FRAMING'}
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
      ${undefined}                 | ${['READ']}                                           | ${200}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                           | ${200}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                             | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space visual for post of call for post  callout (storageBucket) document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                           | parentEntityType
      ${undefined}                 | ${['READ']}                                                          | ${'CALLOUT_FRAMING'}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_globalAdmin} | ${'CALLOUT_FRAMING'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute} | ${'CALLOUT_FRAMING'}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                                          | ${'CALLOUT_FRAMING'}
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
      ${undefined}                 | ${['READ']}                                                         | ${200}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_updateContent_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute}               | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                                         | ${200}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                                           | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space visual for whiteboard callout (storageBucket) document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                                         | parentEntityType
      ${undefined}                 | ${['READ']}                                                                        | ${'WHITEBOARD'}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_updateContent_globalAdmin} | ${'WHITEBOARD'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute}               | ${'WHITEBOARD'}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                                                        | ${'WHITEBOARD'}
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
      ${undefined}                 | ${['READ']}                                                         | ${200}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_contribute_updateContent_globalAdmin} | ${200}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_contribute}               | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                                         | ${200}
      ${TestUser.SPACE_MEMBER}     | ${['CONTRIBUTE', 'READ']}                                           | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to space visual for whiteboardRt callout (storageBucket) document',
      async ({ userRole, privileges, expectedStatus }, ctx) => {
        const phoenix = PHOENIX_ROWS[rowKey(block, 'document', userRole)];
        if (typeof phoenix === 'string') ctx.skip(phoenix);
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, phoenix);
      }
    );

    test.for`
      userRole                     | privileges                                                                         | parentEntityType
      ${undefined}                 | ${['READ']}                                                                        | ${'WHITEBOARD'}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute_updateContent_globalAdmin} | ${'WHITEBOARD'}
      ${TestUser.SPACE_ADMIN}      | ${sorted__create_read_update_delete_grant_fileUp_fileDel_contribute}               | ${'WHITEBOARD'}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                                                        | ${'WHITEBOARD'}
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
