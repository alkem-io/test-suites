/**
 * A new office-document post gets its preview picture (alkem-io/alkemio#2264, fixed by server-go#277, release 88).
 *
 * The defect: "the background render of an Office document's preview was discarded whenever the document was written
 * during the render, which the create flow (draft, then the post adopts it) always does, so new document posts had no
 * preview until the file service restarted." Both create flows of the web client are that flow: a blank document
 * framing a post, and a file imported as a contribution. Each is created here and its preview awaited.
 *
 * The preview is rendered in the background, so it is polled for (no fixed wait). A preview is a picture file with
 * content; the document's own file is the control that it is not the document handed back.
 *
 * Runs in the `collabora` project: it needs the office-documents flag on the Space (harness set-up, loopback stack)
 * and a running Collabora.
 */
import { execute, TestUser, TestUserManager, type GraphqlActor } from '@alkemio/tests-lib';
import { newSpace, uid, type SpaceRef } from '../journey/conversion/move.support';
import {
  collaboraFixtures,
  createCollaboraContributionCallout,
  createCollaboraFramingCallout,
  grantOfficeDocuments,
  importCollaboraDocument,
} from './collabora.request.params';

const ADMIN = TestUser.GLOBAL_ADMIN;
const PREVIEW_TIMEOUT_MS = 60_000;

const DOCUMENT = 'query DocumentPreview($id: UUID!) { node(id: $id) { ... on Document { contentFile { id } preview { id mime size } } } }';
type Preview = { id: string; mime: string; size: number } | null;

const read = async (documentId: string, reader: GraphqlActor = ADMIN): Promise<{ contentFile: string | null; preview: Preview }> => {
  const res = await execute<any, any>(DOCUMENT as any, { id: documentId }, reader);
  expect(res.error, 'reading the document').toBeUndefined();
  return { contentFile: res.data.node.contentFile?.id ?? null, preview: res.data.node.preview };
};

const expectPreview = async (documentId: string) => {
  await expect.poll(async () => (await read(documentId)).preview, { timeout: PREVIEW_TIMEOUT_MS, interval: 1_000 }).not.toBeNull();
  const { contentFile, preview } = await read(documentId);
  expect(preview!.mime).toMatch(/^image\//);
  expect(preview!.size).toBeGreaterThan(0);
  expect(preview!.id).not.toBe(contentFile);
};

let space: SpaceRef;

beforeAll(async () => {
  space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId });
  await grantOfficeDocuments(space.id);
});

describe('a new office-document post gets a preview without a restart of the file service', () => {
  test('a blank document that frames a post', async () => {
    const { documentId } = await createCollaboraFramingCallout(space.id, `preview-framing-${uid()}`);
    await expectPreview(documentId);
  });

  test('a blank document added as a contribution', async () => {
    const { documentId } = await createCollaboraContributionCallout(space.id, `preview-contribution-${uid()}`);
    await expectPreview(documentId);
  });

  test('a file imported as a contribution', async () => {
    const { calloutId } = await createCollaboraContributionCallout(space.id, `preview-import-${uid()}`);
    const imported = await importCollaboraDocument(collaboraFixtures.import, calloutId, `imported-${uid()}`);
    expect(imported.errors).toBeUndefined();
    await expectPreview(imported.data!.importCollaboraDocument.collaboraDocument.id);
  });
});
