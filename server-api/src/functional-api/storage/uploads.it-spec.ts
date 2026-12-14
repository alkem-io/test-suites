import path from 'path';
import { createInnovationHub, downloadFile, execute, readHostedOnAccount, TestUser } from '@alkemio/tests-lib';
import { OrganizationWithSpaceModel, TestScenarioConfig, TestScenarioFactory } from '@alkemio/tests-lib/legacy/scenario';
import { deleteDocument, uploadFileOnRef, uploadImageOnVisual, visualRef } from './upload.params';
import {
  createReferenceOnProfile,
  deleteReferenceOnProfile,
  readOwnerLinks,
  upsertLink,
} from '../references/references.request.params';
import { png, readImage, uploadImage } from '../visual/visual.request.params';
import { newOrganization, orgUid } from '../roleset/_support/organizations';

/**
 * Uploads on Phoenix. The legacy file uploaded onto an ORGANIZATION's reference and visuals; this file proves the
 * same rules on a space (the space is the owner of the file and of the reference
 * link). A file is uploaded with requestUpload + PUT (`upload.params.ts`); "a file on a reference" is a `reference`
 * link carrying the uploaded file (`upsertLink(file)`, read back as `Link.file`); a visual is the owner's image slot
 * (`About.facets` `profile/avatar`).
 */

const isCI = !!process.env.CI;
const FILES = path.join(__dirname, 'files-to-upload');

let refId = '';
let documentEndPoint: string | undefined = '';
let documentId = '';
let spaceId = '';

function getLastPartOfUrl(url: string | undefined): string {
  if (!url) throw new Error('URL is not defined');
  return url.substring(url.lastIndexOf('/') + 1);
}

/** Uploads `file` for the space and points the reference `ref` at it (legacy uploadFileOnReference). */
async function uploadOnReference(file: string, ref: string) {
  const res = await uploadFileOnRef(path.join(FILES, file), spaceId);
  const uploaded = res.data?.uploadFileOnReference;
  if (uploaded) {
    const linked = await upsertLink({ owner: spaceId, id: ref, uri: uploaded.uri, title: file, file: uploaded.id });
    expect(linked.error, JSON.stringify(linked.error)).toBeUndefined();
  }
  return res;
}

/** The file id the reference `ref` holds. */
async function referenceFileId(ref: string): Promise<string | undefined> {
  return (await readOwnerLinks(spaceId)).find(l => l.id === ref)?.file?.id;
}

let baseScenario: OrganizationWithSpaceModel;
const scenarioConfig: TestScenarioConfig = {
  name: 'storage-files-to-upload',
  space: {
    collaboration: {
      addPostCallout: true,
      addPostCollectionCallout: true,
      addWhiteboardCallout: true,
    },
  },
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  spaceId = baseScenario.space.id;
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

describe('Upload document', () => {
  beforeAll(async () => {
    const createRef = await createReferenceOnProfile(spaceId);
    refId = createRef?.data?.createReferenceOnProfile.id ?? '';
    expect(refId, 'reference link created').not.toEqual('');
  });

  afterAll(async () => {
    if (refId) {
      await deleteReferenceOnProfile(refId);
    }
  });

  describe('DDT upload all file types', () => {
    afterEach(async () => {
      if (documentId && documentId.length === 36) {
        await deleteDocument(documentId, TestUser.GLOBAL_ADMIN);
        documentId = '';
      }
    });

    test.for`
      file
      ${'file-avif.avif'}
      ${'file-gif.gif'}
      ${'file-jpeg.jpeg'}
      ${'file-jpg.jpg'}
      ${'file-png.png'}
      ${'file-svg.svg'}
      ${'file-webp.webp'}
      ${'doc.pdf'}
    `('Successful upload of file type: "$file" on reference', async ({ file }) => {
      const res = await uploadOnReference(file, refId);
      expect(res.errors, JSON.stringify(res.errors)).toBeUndefined();
      documentEndPoint = res.data?.uploadFileOnReference?.uri || 'not found';
      documentId = getLastPartOfUrl(documentEndPoint);

      expect(await referenceFileId(refId)).toEqual(documentId);
      // Images are re-encoded by the file container (png/webp may come back as jpeg): served, not byte-identical.
      expect((await downloadFile(documentId, TestUser.GLOBAL_ADMIN)).status).toBe(200);
    });
  });

  test('DDT upload all file types', async () => {
    const res = await uploadOnReference('image.png', refId);
    documentEndPoint = res.data?.uploadFileOnReference?.uri || 'not found';
    documentId = getLastPartOfUrl(documentEndPoint);

    expect(await referenceFileId(refId)).toEqual(documentId);
  });

  test('upload same file twice', async () => {
    const ref1 = await uploadOnReference('image.png', refId);
    const first = ref1.data?.uploadFileOnReference?.id;
    expect(first).toBeTruthy();
    // While the reference holds it, the first upload is a file of its own.
    expect(await referenceFileId(refId)).toEqual(first);

    const ref2 = await uploadOnReference('image.png', refId);
    const second = ref2.data?.uploadFileOnReference?.id ?? '';
    documentId = second;

    // FC-F2 (CHANGED, signed): identical bytes uploaded twice are two files (legacy deduplicated them into one
    // document, MED-25); the reference holds the latest one.
    expect(second).not.toEqual(first);
    expect(await referenceFileId(refId)).toEqual(second);
    expect((await downloadFile(second, TestUser.GLOBAL_ADMIN)).status).toBe(200);
    // FC-F1 (CHANGED, signed; extended 2026-12-09, S09-FILE-ROW-ONLY-WHILE-OWNED): a file exists only while its owner
    // uses it. The reference was the first file's only use, so pointing it at the second upload removes the first
    // file: it is no longer served (403, as any file without a live owner, FC-D34) and there is nothing left to delete.
    // The first file is read here for the first time: one read moments before its removal answers 404 while the file
    // container still holds its "may read" verdict (seen 2026-12-14 on develop 3f4861a), 403 after.
    expect((await downloadFile(first!, TestUser.GLOBAL_ADMIN)).status).toBe(403);
    const deleteFirst = await deleteDocument(first!, TestUser.GLOBAL_ADMIN);
    expect(deleteFirst.error?.errors.map(e => e.code)).toEqual(['NOT_FOUND']);
  });

  test('delete pdf file', async () => {
    const res = await uploadOnReference('doc.pdf', refId);
    documentEndPoint = res.data?.uploadFileOnReference?.uri || 'not found';
    documentId = getLastPartOfUrl(documentEndPoint);

    // The first delete succeeds; the same delete again answers NOT_FOUND (the file is gone), so it is the earlier
    // success that makes this answer mean "already gone".
    const firstDelete = await deleteDocument(documentId, TestUser.GLOBAL_ADMIN);
    expect(
      firstDelete.error === undefined && firstDelete.data?.deleteDocument?.id === documentId,
      'the document is deleted by the first call'
    ).toBe(true);
    const resDelete = await deleteDocument(documentId, TestUser.GLOBAL_ADMIN);

    expect(resDelete.data?.deleteDocument == null, 'no document is returned by the second delete').toBe(true);
    expect(resDelete.error?.errors.map(e => e.code)).toEqual(['NOT_FOUND']);
    documentId = '';
  });

  if (!isCI) {
    test('read uploaded file', async () => {
      const res = await uploadOnReference('image.png', refId);
      documentEndPoint = res.data?.uploadFileOnReference?.uri || 'not found';
      documentId = getLastPartOfUrl(documentEndPoint);

      const documentAccess = await downloadFile(documentId, TestUser.GLOBAL_ADMIN);
      expect(documentAccess.status).toEqual(200);
    });

    test('fail to read file after document deletion', async () => {
      const res = await uploadOnReference('image.png', refId);
      documentEndPoint = res.data?.uploadFileOnReference?.uri || 'not found';
      documentId = getLastPartOfUrl(documentEndPoint);

      await deleteDocument(documentId, TestUser.GLOBAL_ADMIN);
      const documentAccess = await downloadFile(documentId, TestUser.GLOBAL_ADMIN);
      // FC-F1: a deleted file is no longer served. Phoenix answers 403 (a file without a live owner reads as refused,
      // FC-D34), where legacy answered 404.
      expect(documentAccess.status).toEqual(403);
      documentId = '';
    });

    test('read uploaded file after related reference is removed', async () => {
      const refData = await createReferenceOnProfile(spaceId, 'test2');
      const refId2 = refData?.data?.createReferenceOnProfile?.id ?? '';
      const res = await uploadOnReference('image.png', refId2);
      documentEndPoint = res.data?.uploadFileOnReference?.uri || 'not found';
      documentId = getLastPartOfUrl(documentEndPoint);
      // The reference holds the file (and "read uploaded file" above proves such a file is served): the refusal below
      // is the removal's doing. Not downloaded first: a file read moments before its removal answers 404, not 403,
      // while the file container still holds its "may read" verdict (seen 2026-12-14 on develop 3f4861a).
      expect(await referenceFileId(refId2)).toEqual(documentId);
      await deleteReferenceOnProfile(refId2);
      // FC-F1 (CHANGED, signed; extended 2026-12-09, S09-FILE-ROW-ONLY-WHILE-OWNED): the reference was the file's only
      // use, so the file goes with it and is no longer served — 403, as any file without a live owner (FC-D34).
      // Legacy kept the file in the profile's bucket and served it (MED-24).
      const documentAccess = await downloadFile(documentId, TestUser.GLOBAL_ADMIN);
      expect(documentAccess.status).toEqual(403);
      documentId = '';
    });
  } else {
    test.skip('read uploaded file', async () => {});
    test.skip('fail to read file after document deletion', async () => {});
    test.skip('read uploaded file after related reference is removed', async () => {});
  }

  test('upload file bigger than 15 MB', async () => {
    const res = await uploadOnReference('19mb.png', refId);

    // Phoenix refuses the grant before any byte is sent: requestUpload → VALIDATION FILE_TOO_LARGE (limit 15 MB,
    // space storage.maxFileSize 15728640).
    expect(res?.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ message: 'FILE_TOO_LARGE', extensions: { code: 'VALIDATION' } })])
    );
  });

  test('fail to upload .sql file', async () => {
    const res = await uploadOnReference('file-sql.sql', refId);

    expect(res?.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ message: 'MIME_NOT_ALLOWED', extensions: { code: 'VALIDATION' } })])
    );
  });

  test('file is available after releted reference is deleted', async () => {
    const res = await uploadOnReference('image.png', refId);
    documentEndPoint = res.data?.uploadFileOnReference?.uri || 'not found';
    documentId = getLastPartOfUrl(documentEndPoint);

    await deleteReferenceOnProfile(refId);
    refId = '';

    // FC-F1 (CHANGED, signed; extended 2026-12-09, S09-FILE-ROW-ONLY-WHILE-OWNED): the file went with the reference
    // that was its only use, so deleting it afterwards finds nothing. Legacy kept the file and this delete returned it
    // (MED-24); the legacy title is kept.
    const resDelete = await deleteDocument(documentId, TestUser.GLOBAL_ADMIN);

    expect(resDelete.data?.deleteDocument == null, 'no document is returned: the file is already gone').toBe(true);
    expect(resDelete.error?.errors.map(e => e.code)).toEqual(['NOT_FOUND']);
    documentId = '';
  });
});

describe('Upload visual tests', () => {
  let visualId = '';
  let visualFileId: string | undefined;
  beforeAll(async () => {
    // Legacy: the organization profile's first visual (its avatar) → the space's avatar slot.
    visualId = visualRef(spaceId, 'avatar');
  });

  test('upload visual', async () => {
    const res = await uploadImageOnVisual(path.join(FILES, '200-square.jpg'), visualId);
    expect(res.errors, JSON.stringify(res.errors)).toBeUndefined();
    documentEndPoint = res.data?.uploadImageOnVisual?.uri || 'not found';
    visualFileId = getLastPartOfUrl(documentEndPoint);
    expect((await readImage(spaceId, 'avatar'))?.file_id).toEqual(visualFileId);
  });

  test('upload same visual twice', async () => {
    await uploadImageOnVisual(path.join(FILES, '200-square.jpg'), visualId);

    const res = await uploadImageOnVisual(path.join(FILES, '200-square.jpg'), visualId);
    documentEndPoint = res?.data?.uploadImageOnVisual?.uri || 'not found';
    visualFileId = getLastPartOfUrl(documentEndPoint);
    expect((await readImage(spaceId, 'avatar'))?.file_id).toEqual(visualFileId);
  });

  test('should not upload unsupported file type', async () => {
    // image.png is far outside the avatar slot's 190–410 px square bounds (config.visualConstraints `avatar`).
    const res = await uploadImageOnVisual(path.join(FILES, 'image.png'), visualId);

    // The file container refuses the bytes (PUT 400 invalid_upload); the slot keeps the image it had.
    expect(res?.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ extensions: { code: 'PUT_400' } })])
    );
    expect((await readImage(spaceId, 'avatar'))?.file_id).toEqual(visualFileId);
  });

  if (!isCI) {
    test('read uploaded visual', async () => {
      const res = await uploadImageOnVisual(path.join(FILES, '200-square.jpg'), visualId, TestUser.GLOBAL_ADMIN);
      documentEndPoint = res.data?.uploadImageOnVisual?.uri;
      const id = getLastPartOfUrl(documentEndPoint);

      const documentAccess = await downloadFile(id, TestUser.GLOBAL_ADMIN);
      expect(documentAccess.status).toEqual(200);
    });
  } else {
    test.skip('read uploaded visual', async () => {});
  }
});

// Legacy: an innovation hub's banner (its first visual) takes an uploaded image and serves it. On Phoenix a hub is
// created with `createCatalogue` (type INNOVATION_HUB) on an account; its banner is the hub's `banner` image slot.
describe('Upload visual to innovation space', () => {
  let hubId = '';
  beforeAll(async () => {
    // An own organisation's account: an account takes one hub only (ENT), so the shared admin account is not used.
    const org = await newOrganization();
    const account = ((await readHostedOnAccount(org.id, TestUser.GLOBAL_ADMIN)).data!.node as { account: { id: string } }).account.id;
    const handle = orgUid('uplhub');
    const hub = await createInnovationHub(account, { displayName: handle, subdomain: handle }, TestUser.GLOBAL_ADMIN);
    expect(hub.error, JSON.stringify(hub.error)).toBeUndefined();
    hubId = hub.data!.createCatalogue.id;
  });

  /** The file in the hub's banner slot (its `profile/banner` facet). */
  const hubBanner = async (): Promise<string | undefined> => {
    const res = await execute<any, any>(
      'query HubBanner($id: UUID!) { node(id: $id) { ... on InnovationHub { about { facets(namespace: "profile") { name value } } } } }' as any,
      { id: hubId },
      TestUser.GLOBAL_ADMIN
    );
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    return res.data.node.about.facets.find((f: { name: string }) => f.name === 'banner')?.value?.file_id;
  };

  test('upload visual', async () => {
    expect(await hubBanner()).toBeUndefined();
    const content = png(1920, 192);

    const uploaded = await uploadImage(hubId, 'banner', content);

    expect(uploaded.error).toBeUndefined();
    // The hub's banner is the uploaded file, and the file is served (re-encoded by the file container, so not
    // compared byte for byte).
    expect(await hubBanner()).toEqual(uploaded.id);
    const served = await downloadFile(uploaded.id!, TestUser.GLOBAL_ADMIN);
    expect(served.status).toEqual(200);
    expect(served.contentType).toMatch(/^image\//);
    expect(served.body.length).toBeGreaterThan(0);
  });
});
