import { readFileSync } from 'fs';
import path from 'path';
import { createPngFixture, TestUser, uploadFile } from '@alkemio/tests-lib';
import {
  sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId,
  sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId_globalAdmin,
  sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId,
  sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId_globalAdmin
} from './legacy-privileges';
import {
  actorAliases,
  expectBucketRow,
  expectDocumentRow,
  FILES_DIR,
  type SeededFile,
} from './document-auth.phoenix';
import { newOrganization, personIn, type Org } from '../../roleset/_support/organizations';

/**
 * Phoenix port of the organisation document matrix (see document-auth.phoenix.ts for how a legacy row is checked).
 * The organisation is created for this file; its creator plays the legacy "organization admin" rows and a second
 * admin of the same organisation plays the rows the legacy scenario gave to its other organisation admin persona
 * (listed as SUBSPACE_ADMIN). An organisation's image and attached files are seeded by its admin.
 *
 * An organisation is public: unlike a user's or a restricted space's files, a visitor reads and lists its files, so
 * every legacy row holds as it was.
 */
let org: Org;

const seedOrganizationFile = async (destination: 'avatar' | 'attachment'): Promise<SeededFile> => {
  const avatar = destination === 'avatar';
  const content = avatar
    ? readFileSync(createPngFixture({ width: 200, height: 200 }) as unknown as string)
    : readFileSync(path.join(FILES_DIR, 'doc.pdf'));
  const up = await uploadFile(
    {
      owner: org.id,
      mime: avatar ? 'image/png' : 'application/pdf',
      content,
      fileName: avatar ? 'avatar.png' : 'doc.pdf',
      displayName: destination,
      destination,
    },
    org.admin.actor
  );
  return { owner: org.id, fileId: up.id };
};

beforeAll(async () => {
  org = await newOrganization();
  const second = await personIn(org, 'orgdoc-admin2', ['associate', 'admin']);
  actorAliases.set(TestUser.ORGANIZATION_ADMIN, org.admin.actor);
  actorAliases.set(TestUser.SUBSPACE_ADMIN, second.actor);
});

afterAll(() => {
  actorAliases.delete(TestUser.ORGANIZATION_ADMIN);
  actorAliases.delete(TestUser.SUBSPACE_ADMIN);
});

describe('Organization - documents', () => {
  describe('Access to Organization Profile visual', () => {
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedOrganizationFile('avatar');
    });

    test.for`
      userRole                       | privileges                                                                               | expectedStatus
      ${undefined}                   | ${['READ']}                                                                              | ${200}
      ${TestUser.NON_SPACE_MEMBER}   | ${['READ']}                                                                              | ${200}
      ${TestUser.GLOBAL_ADMIN}       | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId_globalAdmin} | ${200}
      ${TestUser.ORGANIZATION_ADMIN} | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId}             | ${200}
      ${TestUser.SUBSPACE_ADMIN}     | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId}             | ${200}
      ${TestUser.SPACE_MEMBER}       | ${['READ']}                                                                              | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to organization profile visual document',
      async ({ userRole, privileges, expectedStatus }) => {
        await expectDocumentRow(seed, userRole, privileges, expectedStatus);
      }
    );

    test.for`
      userRole                       | privileges                                                                                              | parentEntityType
      ${undefined}                   | ${['READ']}                                                                                             | ${'ORGANIZATION'}
      ${TestUser.NON_SPACE_MEMBER}   | ${['READ']}                                                                                             | ${'ORGANIZATION'}
      ${TestUser.GLOBAL_ADMIN}       | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId_globalAdmin} | ${'ORGANIZATION'}
      ${TestUser.ORGANIZATION_ADMIN} | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId}             | ${'ORGANIZATION'}
      ${TestUser.SUBSPACE_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId}             | ${'ORGANIZATION'}
      ${TestUser.SPACE_MEMBER}       | ${['READ']}                                                                                             | ${'ORGANIZATION'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to organization profile storage bucket',
      async ({ userRole, privileges, parentEntityType }) => {
        await expectBucketRow(seed, userRole, privileges, parentEntityType);
      }
    );
  });

  describe('Access to Organization Profile reference document', () => {
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedOrganizationFile('attachment');
    });

    test.for`
      userRole                       | privileges                                                                               | expectedStatus
      ${undefined}                   | ${['READ']}                                                                              | ${200}
      ${TestUser.NON_SPACE_MEMBER}   | ${['READ']}                                                                              | ${200}
      ${TestUser.GLOBAL_ADMIN}       | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId_globalAdmin} | ${200}
      ${TestUser.ORGANIZATION_ADMIN} | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId}             | ${200}
      ${TestUser.SUBSPACE_ADMIN}     | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId}             | ${200}
      ${TestUser.SPACE_MEMBER}       | ${['READ']}                                                                              | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to organization reference document',
      async ({ userRole, privileges, expectedStatus }) => {
        await expectDocumentRow(seed, userRole, privileges, expectedStatus);
      }
    );

    test.for`
      userRole                       | privileges                                                                                              | parentEntityType
      ${undefined}                   | ${['READ']}                                                                                             | ${'ORGANIZATION'}
      ${TestUser.NON_SPACE_MEMBER}   | ${['READ']}                                                                                             | ${'ORGANIZATION'}
      ${TestUser.GLOBAL_ADMIN}       | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId_globalAdmin} | ${'ORGANIZATION'}
      ${TestUser.ORGANIZATION_ADMIN} | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId}             | ${'ORGANIZATION'}
      ${TestUser.SUBSPACE_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId}             | ${'ORGANIZATION'}
      ${TestUser.SPACE_MEMBER}       | ${['READ']}                                                                                             | ${'ORGANIZATION'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to organization profile reference storage bucket',
      async ({ userRole, privileges, parentEntityType }) => {
        await expectBucketRow(seed, userRole, privileges, parentEntityType);
      }
    );
  });

  describe('Access to Organization storage bucket', () => {
    let seed: SeededFile;
    beforeAll(async () => {
      seed = await seedOrganizationFile('attachment');
    });

    test.for`
      userRole                       | privileges                                                                               | expectedStatus
      ${undefined}                   | ${['READ']}                                                                              | ${200}
      ${TestUser.NON_SPACE_MEMBER}   | ${['READ']}                                                                              | ${200}
      ${TestUser.GLOBAL_ADMIN}       | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId_globalAdmin} | ${200}
      ${TestUser.ORGANIZATION_ADMIN} | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId}             | ${200}
      ${TestUser.SUBSPACE_ADMIN}     | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId}             | ${200}
      ${TestUser.SPACE_MEMBER}       | ${['READ']}                                                                              | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to organization description visual document',
      async ({ userRole, privileges, expectedStatus }) => {
        await expectDocumentRow(seed, userRole, privileges, expectedStatus);
      }
    );

    test.for`
      userRole                       | privileges                                                                                              | parentEntityType
      ${undefined}                   | ${['READ']}                                                                                             | ${'ORGANIZATION'}
      ${TestUser.NON_SPACE_MEMBER}   | ${['READ']}                                                                                             | ${'ORGANIZATION'}
      ${TestUser.GLOBAL_ADMIN}       | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId_globalAdmin} | ${'ORGANIZATION'}
      ${TestUser.ORGANIZATION_ADMIN} | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId}             | ${'ORGANIZATION'}
      ${TestUser.SUBSPACE_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId}             | ${'ORGANIZATION'}
      ${TestUser.SPACE_MEMBER}       | ${['READ']}                                                                                             | ${'ORGANIZATION'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to organization description (storageBucket) document',
      async ({ userRole, privileges, parentEntityType }) => {
        await expectBucketRow(seed, userRole, privileges, parentEntityType);
      }
    );
  });
});
