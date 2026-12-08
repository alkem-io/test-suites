/**
 * Document post templates — template/post isolation (workspace#085): making a post from a document template copies the
 * template's content into a new document that owns its own backing file, and editing that copy changes nothing else.
 * A browser cannot hash a file, so this suite is the isolation proof (legacy file of the same name; knowledge
 * templates.md TPL-14, TPL-23).
 *
 * Phoenix (seen 2026-12-08 on develop 78226a9): the legacy "callout template framed by a Collabora document" is a POST
 * template saved from a live document post — `createTemplate(scope, kind: POST, source: <post>)`. A document template
 * cannot be authored from nothing (`kind: POST | DOCUMENT` without a source answers UNAVAILABLE), so the set-up makes a
 * live post whose office document holds the fixture and saves it. The template's document is `Template.documents[0]`;
 * a post is made from it with `createPost({ template })`.
 *
 * Set-up note: the office-documents entitlement is granted by `grantOfficeDocuments`, which writes the harness
 * database (Phoenix has no plan-assignment mutation). The cases themselves read only the API.
 */
import { createPost, errorCode, execute, PhoenixErrorCode, readNode, TestUser, TestUserManager, updateSpaceSettings, type GraphqlActor } from '@alkemio/tests-lib';
import { plainUser, type Person } from '../_support/platform-users';
import { newSpace, seat, uid, type SpaceRef } from '../journey/conversion/move.support';
import { captureTemplate, fromTemplateBlueprint, postAs, postsByName, type CapturedTemplate } from '../templates/template-capture.support';
import {
  collaboraFixtures,
  createCollaboraFramingCallout,
  fetchDocumentBytesHash,
  fixtureHash,
  grantOfficeDocuments,
  readOfficeDocument,
  replaceCollaboraDocument,
} from './collabora.request.params';

const ADMIN = TestUser.GLOBAL_ADMIN;
const importHash = fixtureHash(collaboraFixtures.import);
const replacementHash = fixtureHash(collaboraFixtures.replacement);

/** Space A holds the template and the posts; space B is a second entitled space whose admin holds no role in A. */
let spaceA: SpaceRef;
let spaceB: SpaceRef;
let adminA: Person;
let memberA: Person;
let adminB: Person;
let sourceDocumentId: string;
let template: CapturedTemplate;

/** The id of the file that holds a document's bytes now. */
const fileOf = async (documentId: string, actor: GraphqlActor = ADMIN): Promise<string> => {
  const id = (await readOfficeDocument(documentId, actor)).data?.node?.contentFile?.id;
  if (!id) throw new Error(`document ${documentId} has no content file`);
  return id;
};

const fromTemplateRaw = (parent: string, name: string, actor: GraphqlActor) =>
  createPost({ parent, displayName: name, template: template.id, publish: true, blueprint: fromTemplateBlueprint(name, 'document') } as any, actor);

/** A post made from the template by `actor` in space A: its id, its document and that document's file. */
const fromTemplate = async (tag: string, actor: GraphqlActor) => {
  const res: any = await fromTemplateRaw(spaceA.id, `collabora-post-${tag}-${uid()}`, actor);
  if (res.error) throw new Error(`post ${tag} from the template: ${JSON.stringify(res.error.errors ?? res.error)}`);
  const postId = res.data.createPost.node.id as string;
  const documentId = (await postAs(postId, actor))!.content.document.id as string;
  return { postId, documentId, fileId: await fileOf(documentId, actor) };
};

beforeAll(async () => {
  const account = (await TestUserManager.user(ADMIN)).accountId;
  [spaceA, spaceB] = await Promise.all([newSpace({ account }), newSpace({ account })]);
  [adminA, memberA, adminB] = await Promise.all([plainUser('collabora-tpl-admin'), plainUser('collabora-tpl-member'), plainUser('collabora-tpl-foreign')]);
  await seat(adminA, [spaceA], ['admin']);
  await seat(memberA, [spaceA]);
  await seat(adminB, [spaceB], ['admin']);
  // Load-bearing for the member leg of AC2: without it a member may not create a post at all.
  expect((await updateSpaceSettings(spaceA.id, { allow_callouts: true } as any, ADMIN)).error).toBeUndefined();
  // B is entitled on purpose, so AC6's refusal can only come from reading the source.
  await grantOfficeDocuments(spaceA.id);
  await grantOfficeDocuments(spaceB.id);

  const source = await createCollaboraFramingCallout(spaceA.id, `collabora-source-${uid()}`, adminA.actor);
  sourceDocumentId = source.documentId;
  const uploaded = await replaceCollaboraDocument(collaboraFixtures.import, sourceDocumentId, undefined, adminA.actor);
  if (uploaded.errors) throw new Error(`upload the fixture into the source document: ${JSON.stringify(uploaded.errors)}`);
  template = await captureTemplate({ scope: spaceA.id, kind: 'POST', source: source.calloutId, displayName: `collabora-template-${uid()}` }, adminA.actor);
  if (!template.documents[0]?.contentFile?.id) throw new Error('the template carries no document file — the cases would assert against nothing');
});

describe('document post templates - template and post content are independent', () => {
  test('AC1: the template carries the uploaded content', async () => {
    const document = template.documents[0];

    expect(template.documents).toHaveLength(1);
    expect(document.docType).toBe('OFFICE_TEXT');
    // Its own document and its own file, not the live post's.
    expect(document.id).not.toBe(sourceDocumentId);
    expect(document.contentFile!.id).not.toBe(await fileOf(sourceDocumentId));
    await expect(fetchDocumentBytesHash(document.contentFile!.id)).resolves.toEqual(importHash);
  });

  test('AC2: two posts from one template have three distinct files, all with the fixture content', async () => {
    const a1 = await fromTemplate('a1', adminA.actor);
    const a2 = await fromTemplate('a2', memberA.actor);

    const templateFile = template.documents[0].contentFile!.id;
    expect(new Set([templateFile, a1.fileId, a2.fileId]).size).toEqual(3);
    expect(new Set([template.documents[0].id, a1.documentId, a2.documentId]).size).toEqual(3);
    await expect(fetchDocumentBytesHash(templateFile)).resolves.toEqual(importHash);
    await expect(fetchDocumentBytesHash(a1.fileId)).resolves.toEqual(importHash);
    await expect(fetchDocumentBytesHash(a2.fileId, memberA.actor)).resolves.toEqual(importHash);
  });

  test("US2: the member's post gets a document that member can edit", async () => {
    // client-web#10423: "Creating a post from that template gives an editable document".
    const a2 = await fromTemplate('member', memberA.actor);

    const document = (await readNodeCan(a2.documentId, memberA.actor))!;
    expect(document.edit).toBe(true);
    expect(document.privileges).toContain('UPDATE_CONTENT');
    // Control: the same member may not edit the template's own document.
    const templateDocument = (await readNodeCan(template.documents[0].id, memberA.actor))!;
    expect(templateDocument.edit).toBe(false);
  });

  test('AC3: editing one post changes only that post', async () => {
    const a1 = await fromTemplate('edited', adminA.actor);
    const a2 = await fromTemplate('untouched', adminA.actor);

    const replaced = await replaceCollaboraDocument(collaboraFixtures.replacement, a1.documentId, undefined, adminA.actor);

    expect(replaced.errors).toBeUndefined();
    await expect(fetchDocumentBytesHash(await fileOf(a1.documentId))).resolves.toEqual(replacementHash);
    // The template, the other post and the live source were not written: same files, same bytes.
    expect(await fileOf(template.documents[0].id)).toBe(template.documents[0].contentFile!.id);
    expect(await fileOf(a2.documentId)).toBe(a2.fileId);
    await expect(fetchDocumentBytesHash(template.documents[0].contentFile!.id)).resolves.toEqual(importHash);
    await expect(fetchDocumentBytesHash(a2.fileId)).resolves.toEqual(importHash);
    await expect(fetchDocumentBytesHash(await fileOf(sourceDocumentId))).resolves.toEqual(importHash);
  });

  test('AC6: a foreign source is refused, and nothing is persisted', async () => {
    // Precondition: B's admin cannot read A's template at all, while A's admin can.
    expect((await readNode(template.id, adminB.actor)).data?.node ?? null).toBeNull();
    expect((await readNode(template.id, adminA.actor)).data?.node?.id).toBe(template.id);
    const before = Object.keys(await postsByName(spaceB.id, adminB.actor)).sort();
    const attemptedName = `collabora-post-b-${uid()}`;

    const refused = await fromTemplateRaw(spaceB.id, attemptedName, adminB.actor);

    // The refusal is about the source: a template the caller may not read does not exist for them.
    expect(errorCode(refused)).toBe(PhoenixErrorCode.NOT_FOUND);
    // Control: the same person creates a post in B without the template, so the refusal is not about B.
    const controlName = `collabora-control-b-${uid()}`;
    expect((await createPost({ parent: spaceB.id, displayName: controlName, publish: true }, adminB.actor)).error).toBeUndefined();
    // Only the control arrived in B (the reader is proven live by it), and the template still has its one file.
    expect(Object.keys(await postsByName(spaceB.id, adminB.actor)).sort()).toEqual([...before, controlName].sort());
    expect(await fileOf(template.documents[0].id)).toBe(template.documents[0].contentFile!.id);
  });
});

/** The `can` verdicts `actor` holds on a document; null when it is not readable. */
async function readNodeCan(documentId: string, actor: GraphqlActor): Promise<{ edit: boolean; privileges: string[] } | null> {
  const res = await execute<any, any>('query DocCan($id: UUID!) { node(id: $id) { id ... on Document { can { edit privileges } } } }' as any, { id: documentId }, actor);
  if (res.error) throw new Error(`read document ${documentId}: ${JSON.stringify(res.error)}`);
  return (res.data as any)?.node?.can ?? null;
}
