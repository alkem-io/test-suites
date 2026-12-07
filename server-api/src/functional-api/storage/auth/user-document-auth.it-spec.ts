import { readFileSync } from 'fs';
import path from 'path';
import { createPngFixture, deleteIdentity, registerTestUser, TestUser, uploadFile, type TestUserAccount } from '@alkemio/tests-lib';
import {
  sorted__create_read_update_delete_fileUpload_fileDelete_readUserPii_readUserSettings_globalAdmin,
  sorted__create_read_update_delete_fileUpload_fileDelete_readUserPii_updateNameId,
  sorted__create_read_update_delete_readUserPii_readUserSettings_globalAdmin,
  sorted__create_read_update_delete_readUserPii_updateNameId
} from './legacy-privileges';
import {
  actorAliases,
  expectBucketRow,
  expectDocumentRow,
  FC_D34_OUTSIDER_FILE,
  FC_D34_OUTSIDER_IMAGE,
  FC_D34_OUTSIDER_LISTING,
  FILES_DIR,
  type PhoenixRow,
  type SeededFile,
} from './document-auth.phoenix';

/**
 * Phoenix port of the user document matrix (see document-auth.phoenix.ts for how a legacy row is checked). The legacy
 * owner was the shared QA persona; Phoenix's harness forbids changing a persona's profile, so a disposable registered
 * user plays the `qa.user` rows (actorAliases). A user's images and attached files are public (legacy GDPR ruling).
 */
let owner: TestUserAccount;

/**
 * Anonymous rows: a signed-out visitor holds only a user's face tier (READ_META) — user profiles are read by signed-in
 * actors (FC-AUDIENCE-ACTOR-KIND) and file bytes follow READ of their owner (FC-D34) — so the visitor still gets the
 * avatar image but neither lists the user's files nor reads the attached ones. Signed-in rows keep the legacy values.
 */
const anonymous = (image: boolean, table: 'document' | 'bucket'): PhoenixRow =>
  table === 'bucket' ? FC_D34_OUTSIDER_LISTING : image ? FC_D34_OUTSIDER_IMAGE : FC_D34_OUTSIDER_FILE;

const seedUserFile = async (destination: 'avatar' | 'attachment'): Promise<SeededFile> => {
  const avatar = destination === 'avatar';
  const content = avatar
    ? readFileSync(createPngFixture({ width: 200, height: 200 }) as unknown as string)
    : readFileSync(path.join(FILES_DIR, 'doc.pdf'));
  const up = await uploadFile(
    {
      owner: owner.id,
      mime: avatar ? 'image/png' : 'application/pdf',
      content,
      fileName: avatar ? 'avatar.png' : 'doc.pdf',
      displayName: destination,
      destination,
    },
    { session: owner.session }
  );
  return { owner: owner.id, fileId: up.id };
};

beforeAll(async () => {
  owner = await registerTestUser();
  actorAliases.set(TestUser.QA_USER, { session: owner.session });
});

afterAll(async () => {
  actorAliases.delete(TestUser.QA_USER);
  // PHOENIX GAP: users cannot be deleted; only the Kratos identity is removed.
  if (owner) await deleteIdentity(owner.identityId);
});

describe('User - documents', () => {
  describe('Access to User Profile visual', () => {
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedUserFile('avatar');
    });

    test.for`
      userRole                     | privileges                                                                         | expectedStatus
      ${undefined}                 | ${['READ']} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']} | ${200}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_readUserPii_readUserSettings_globalAdmin} | ${200}
      ${TestUser.QA_USER}          | ${sorted__create_read_update_delete_readUserPii_updateNameId} | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to user profile visual document',
      async ({ userRole, privileges, expectedStatus }) => {
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, userRole ? undefined : anonymous(true, 'document'));
      }
    );

    test.for`
      userRole                     | privileges                                                                   | parentEntityType
      ${undefined}                 | ${['READ']}                                                                  | ${'USER'}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                                                  | ${'USER'}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_fileUpload_fileDelete_readUserPii_readUserSettings_globalAdmin} | ${'USER'}
      ${TestUser.QA_USER}          | ${sorted__create_read_update_delete_fileUpload_fileDelete_readUserPii_updateNameId}       | ${'USER'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to user profile storage bucket',
      async ({ userRole, privileges, parentEntityType }) => {
        await expectBucketRow(seed, userRole, privileges, parentEntityType, userRole ? undefined : anonymous(true, 'bucket'));
      }
    );

  });

  describe('Access to User Profile reference document', () => {
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedUserFile('attachment');
    });

    test.for`
      userRole                     | privileges                                                                         | expectedStatus
      ${undefined}                 | ${['READ']} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']} | ${200}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_readUserPii_readUserSettings_globalAdmin} | ${200}
      ${TestUser.QA_USER}          | ${sorted__create_read_update_delete_readUserPii_updateNameId} | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to user reference document',
      async ({ userRole, privileges, expectedStatus }) => {
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, userRole ? undefined : anonymous(false, 'document'));
      }
    );

    test.for`
      userRole                     | privileges                                                                   | parentEntityType
      ${undefined}                 | ${['READ']}                                                                  | ${'USER'}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                                                  | ${'USER'}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_fileUpload_fileDelete_readUserPii_readUserSettings_globalAdmin} | ${'USER'}
      ${TestUser.QA_USER}          | ${sorted__create_read_update_delete_fileUpload_fileDelete_readUserPii_updateNameId}       | ${'USER'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to user profile reference storage bucket',
      async ({ userRole, privileges, parentEntityType }) => {
        await expectBucketRow(seed, userRole, privileges, parentEntityType, userRole ? undefined : anonymous(false, 'bucket'));
      }
    );

  });

  describe('Access to User storage bucket', () => {
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedUserFile('attachment');
    });

    test.for`
      userRole                     | privileges                                                                         | expectedStatus
      ${undefined}                 | ${['READ']} | ${200}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']} | ${200}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_readUserPii_readUserSettings_globalAdmin} | ${200}
      ${TestUser.QA_USER}          | ${sorted__create_read_update_delete_readUserPii_updateNameId} | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to user description visual document',
      async ({ userRole, privileges, expectedStatus }) => {
        await expectDocumentRow(seed, userRole, privileges, expectedStatus, userRole ? undefined : anonymous(false, 'document'));
      }
    );

    test.for`
      userRole                     | privileges                                                                   | parentEntityType
      ${undefined}                 | ${['READ']}                                                                  | ${'USER'}
      ${TestUser.NON_SPACE_MEMBER} | ${['READ']}                                                                  | ${'USER'}
      ${TestUser.GLOBAL_ADMIN}     | ${sorted__create_read_update_delete_fileUpload_fileDelete_readUserPii_readUserSettings_globalAdmin} | ${'USER'}
      ${TestUser.QA_USER}          | ${sorted__create_read_update_delete_fileUpload_fileDelete_readUserPii_updateNameId}       | ${'USER'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to user description (storageBucket) document',
      async ({ userRole, privileges, parentEntityType }) => {
        await expectBucketRow(seed, userRole, privileges, parentEntityType, userRole ? undefined : anonymous(false, 'bucket'));
      }
    );

  });
});
