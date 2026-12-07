import { TestUser } from '@alkemio/tests-lib';
import {
  sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId,
  sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId_globalAdmin,
  sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId,
  sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId_globalAdmin
} from './legacy-privileges';

// PHOENIX GAP: organizations cannot be created through Phoenix's API yet (lib README › Scenario; the legacy scenario's
// `organization` is an empty placeholder), so an organization's profile visual, references and storage bucket cannot
// be seeded. The matrix is kept, every row title intact, until organization creation lands.
describe.skip('Organization - documents', () => {
  describe('Access to Organization Profile visual', () => {
    test.each`
      userRole                       | privileges                                                                  | expectedStatus
      ${undefined}                   | ${['READ']}                                                                 | ${200}
      ${TestUser.NON_SPACE_MEMBER}   | ${['READ']}                                                                 | ${200}
      ${TestUser.GLOBAL_ADMIN}       | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId_globalAdmin} | ${200}
      ${TestUser.ORGANIZATION_ADMIN} | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId}               | ${200}
      ${TestUser.SUBSPACE_ADMIN}     | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId}               | ${200}
      ${TestUser.SPACE_MEMBER}       | ${['READ']}                                                                 | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to organization profile visual document',
      async () => {
        // never runs: the whole file is skipped (PHOENIX GAP above)
      }
    );

    test.each`
      userRole                       | privileges                                                                                 | parentEntityType
      ${undefined}                   | ${['READ']}                                                                                | ${'ORGANIZATION'}
      ${TestUser.NON_SPACE_MEMBER}   | ${['READ']}                                                                                | ${'ORGANIZATION'}
      ${TestUser.GLOBAL_ADMIN}       | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId_globalAdmin} | ${'ORGANIZATION'}
      ${TestUser.ORGANIZATION_ADMIN} | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId}               | ${'ORGANIZATION'}
      ${TestUser.SUBSPACE_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId}               | ${'ORGANIZATION'}
      ${TestUser.SPACE_MEMBER}       | ${['READ']}                                                                                | ${'ORGANIZATION'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to organization profile storage bucket',
      async () => {
        // never runs: the whole file is skipped (PHOENIX GAP above)
      }
    );

  });

  describe('Access to Organization Profile reference document', () => {
    test.each`
      userRole                       | privileges                                                                  | expectedStatus
      ${undefined}                   | ${['READ']}                                                                 | ${200}
      ${TestUser.NON_SPACE_MEMBER}   | ${['READ']}                                                                 | ${200}
      ${TestUser.GLOBAL_ADMIN}       | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId_globalAdmin} | ${200}
      ${TestUser.ORGANIZATION_ADMIN} | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId}               | ${200}
      ${TestUser.SUBSPACE_ADMIN}     | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId}               | ${200}
      ${TestUser.SPACE_MEMBER}       | ${['READ']}                                                                 | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to organization reference document',
      async () => {
        // never runs: the whole file is skipped (PHOENIX GAP above)
      }
    );

    test.each`
      userRole                       | privileges                                                                                 | parentEntityType
      ${undefined}                   | ${['READ']}                                                                                | ${'ORGANIZATION'}
      ${TestUser.NON_SPACE_MEMBER}   | ${['READ']}                                                                                | ${'ORGANIZATION'}
      ${TestUser.GLOBAL_ADMIN}       | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId_globalAdmin} | ${'ORGANIZATION'}
      ${TestUser.ORGANIZATION_ADMIN} | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId}               | ${'ORGANIZATION'}
      ${TestUser.SUBSPACE_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId}               | ${'ORGANIZATION'}
      ${TestUser.SPACE_MEMBER}       | ${['READ']}                                                                                | ${'ORGANIZATION'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to organization profile reference storage bucket',
      async () => {
        // never runs: the whole file is skipped (PHOENIX GAP above)
      }
    );

  });

  describe('Access to Organization storage bucket', () => {
    test.each`
      userRole                       | privileges                                                                  | expectedStatus
      ${undefined}                   | ${['READ']}                                                                 | ${200}
      ${TestUser.NON_SPACE_MEMBER}   | ${['READ']}                                                                 | ${200}
      ${TestUser.GLOBAL_ADMIN}       | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId_globalAdmin} | ${200}
      ${TestUser.ORGANIZATION_ADMIN} | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId}               | ${200}
      ${TestUser.SUBSPACE_ADMIN}     | ${sorted__create_read_update_delete_grant_notificationsAdmin_updateNameId}               | ${200}
      ${TestUser.SPACE_MEMBER}       | ${['READ']}                                                                 | ${200}
    `(
      'User: "$userRole" has this privileges: "$privileges" to organization description visual document',
      async () => {
        // never runs: the whole file is skipped (PHOENIX GAP above)
      }
    );

    test.each`
      userRole                       | privileges                                                                                 | parentEntityType
      ${undefined}                   | ${['READ']}                                                                                | ${'ORGANIZATION'}
      ${TestUser.NON_SPACE_MEMBER}   | ${['READ']}                                                                                | ${'ORGANIZATION'}
      ${TestUser.GLOBAL_ADMIN}       | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId_globalAdmin} | ${'ORGANIZATION'}
      ${TestUser.ORGANIZATION_ADMIN} | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId}               | ${'ORGANIZATION'}
      ${TestUser.SUBSPACE_ADMIN}     | ${sorted__create_read_update_delete_grant_fileUp_fileDel_notificationsAdmin_updateNameId}               | ${'ORGANIZATION'}
      ${TestUser.SPACE_MEMBER}       | ${['READ']}                                                                                | ${'ORGANIZATION'}
    `(
      'User: "$userRole" has this privileges: "$privileges" to organization description (storageBucket) document',
      async () => {
        // never runs: the whole file is skipped (PHOENIX GAP above)
      }
    );

  });
});
