/**
 * Template files: a template holds its own copies of the files it shows (server#6596 / server#6656; knowledge
 * templates.md TPL-19 "no file is trusted from the source", TPL-35 the repair).
 *
 * PHOENIX GAP (TF-1, TF-2; seen 2026-12-08 on develop 78226a9, re-checked 2026-12-16 on develop efbd39c): Phoenix serves no
 * `adminRepairTemplateFiles`; the field is not in the schema (HTTP 422 VALIDATION). The repair it named listed, per
 * template, the files a template's text referenced in another bucket; it was a dry run unless told otherwise, and
 * only a run with `dryRun: false` copied them.
 *
 * NOT A REPLACEMENT (decided 2026-12-16 on develop efbd39c): server-go has `ops(command: "repair-file-references")`
 * (internal/app/file_repair.go; docs/files-and-documents.md), behind the same privilege, PLATFORM_OPERATIONS_ADMIN.
 * It is a different function:
 *  - it always writes: it takes no arguments at all (any `args` is VALIDATION), so there is no dry run — TF-2 ("reports
 *    and changes nothing") cannot be asked of it;
 *  - it is platform-wide, over every file-carrying row (profiles, attributes, choices, links, messages), not over
 *    templates; it copies each foreign file into the owner's bucket, rewrites the pointer, removes references it cannot
 *    place, and needs every collaboration editor closed while it runs;
 *  - it reports counts per carrier kind (carriersChanged, filesPlaced, referencesRemoved, messagesWithForeignFiles),
 *    not the scanned templates, the foreign references with their fields, or the missing files TF-2 asserts.
 * The cases below therefore stay skipped. TF-1 (who may run it) could be re-pointed at the new command, but its
 * positive control would run a platform-wide content rewrite in the nightly; that belongs to the exclusive project and
 * needs a product decision that the new command replaces the template repair (no FC or GAP row records one). The same
 * holds for A11.adminRepairTemplateFiles (platform-roles GROUP_GAPS.A11).
 *
 * Besides the missing mutation, the fixture of TF-2 — a template whose text points at a file it does not hold — is
 * what the capture below is built to prevent. Titles kept so the rule list survives.
 *
 * What the repair existed to restore is proven directly instead: saving a post as a template copies the file its
 * description shows, so the template never points into the source (phoenix functional-changes TFC9, signed).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import nodePath from 'node:path';
import { createPost, deletePost, downloadFile, readFiles, readNode, TestUser, TestUserManager, updatePost, uploadFile, type GraphqlActor } from '@alkemio/tests-lib';
import { must } from '../../callout/phoenix-posts.helpers';
import { plainUser } from '../../_support/platform-users';
import { newSpace, seat, uid } from '../../journey/conversion/move.support';
import { captureTemplate, postAs } from '../template-capture.support';

const ADMIN = TestUser.GLOBAL_ADMIN;
const IMAGE = readFileSync(nodePath.join(__dirname, '..', '..', 'storage', 'files-to-upload', 'image.png'));
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

const fileIdsOf = async (resource: string, actor: GraphqlActor = ADMIN): Promise<string[]> => {
  const res: any = await readFiles(resource, actor);
  if (res.error) throw new Error(`files of ${resource}: ${JSON.stringify(res.error)}`);
  return res.data.files.edges.map((edge: any) => edge.node.id);
};

/** The file ids a markdown text shows. */
const referencedFiles = (markdown: string | null): string[] => [...(markdown ?? '').matchAll(/\/api\/files\/([0-9a-f-]{36})/g)].map(m => m[1]);

describe('a template holds its own copy of the file its description shows', () => {
  test('saving a post as a template copies the image; the template keeps it after the source post is deleted', async () => {
    const space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId });
    const member = await plainUser('tpl-file-member');
    await seat(member, [space]);
    const postId = must(await createPost({ parent: space.id, displayName: `with-image-${uid()}`, publish: true }, ADMIN), 'create the post').createPost.node.id;
    const sourceFile = (await uploadFile({ owner: postId, mime: 'image/png', content: IMAGE, fileName: 'image.png', destination: 'inline', displayName: 'image.png' } as any, ADMIN)).id;
    must(await updatePost(postId, { about: { description: `Look ![img](/api/files/${sourceFile})` } } as any, ADMIN), 'describe the post');
    expect(referencedFiles((await postAs(postId))!.about.description)).toEqual([sourceFile]);
    // The bytes as the server stores and serves them (an uploaded image is not kept byte-for-byte).
    const stored = await downloadFile(sourceFile, ADMIN);
    expect(stored.status).toBe(200);
    const storedHash = sha(stored.body);

    const template = await captureTemplate({ scope: space.id, kind: 'POST', source: postId, displayName: `image-tpl-${uid()}` });

    // The template's text shows one file, and it is not the source's.
    const [templateFile] = referencedFiles((await postAs(template.body.id))!.about.description);
    expect(referencedFiles((await postAs(template.body.id))!.about.description)).toHaveLength(1);
    expect(templateFile).not.toBe(sourceFile);
    // The template holds that file, with the same bytes.
    expect(await fileIdsOf(template.id)).toContain(templateFile);
    expect(await fileIdsOf(template.id)).not.toContain(sourceFile);
    expect(sha((await downloadFile(templateFile, ADMIN)).body)).toBe(storedHash);

    must(await deletePost(postId, ADMIN), 'delete the source post');

    // Control: the source is really gone, post and file.
    expect((await readNode(postId, ADMIN)).data?.node ?? null).toBeNull();
    expect((await downloadFile(sourceFile, ADMIN)).status).not.toBe(200);
    // The template still shows its image, to a member who reads the library too.
    expect(referencedFiles((await postAs(template.body.id))!.about.description)).toEqual([templateFile]);
    const kept = await downloadFile(templateFile, member.actor);
    expect(kept.status).toBe(200);
    expect(sha(kept.body)).toBe(storedHash);
  });
});

describe('TF-1 — non-operations callers are refused', () => {
  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9; re-checked 2026-12-16 on develop efbd39c, still 422 VALIDATION): no
  // adminRepairTemplateFiles; ops("repair-file-references") is not a replacement, see the file header.
  test.skip.each([
    ['a', 'anonymous'],
    ['b', 'registered user with no platform role'],
    ['c', "admin of the template's own space"],
  ] as const)('TF-1 row %s — %s cannot run the repair', async () => {});

  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9; re-checked 2026-12-16 on develop efbd39c, still 422 VALIDATION): no
  // adminRepairTemplateFiles; ops("repair-file-references") is not a replacement, see the file header.
  test.skip('TF-1 ctl — Platform Operations Admin is allowed (positive control)', async () => {});
});

describe('TF-2 — dry run reports the documented shape and changes nothing', () => {
  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9; re-checked 2026-12-16 on develop efbd39c, still 422 VALIDATION): no
  // adminRepairTemplateFiles; ops("repair-file-references") is not a replacement, see the file header.
  test.skip('TF-2 — counts: one template scanned, one with foreign files, nothing copied', () => {});
  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9; re-checked 2026-12-16 on develop efbd39c, still 422 VALIDATION): no
  // adminRepairTemplateFiles; ops("repair-file-references") is not a replacement, see the file header.
  test.skip('TF-2 — the foreign reference is reported with its documented fields, not copied', () => {});
  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9; re-checked 2026-12-16 on develop efbd39c, still 422 VALIDATION): no
  // adminRepairTemplateFiles; ops("repair-file-references") is not a replacement, see the file header.
  test.skip('TF-2 — the dead reference is reported as a missing file', () => {});
  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9; re-checked 2026-12-16 on develop efbd39c, still 422 VALIDATION): no
  // adminRepairTemplateFiles; ops("repair-file-references") is not a replacement, see the file header.
  test.skip('TF-2 — omitting dryRun is a dry run and reports exactly what run 1 did', () => {});
  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9; re-checked 2026-12-16 on develop efbd39c, still 422 VALIDATION): no
  // adminRepairTemplateFiles; ops("repair-file-references") is not a replacement, see the file header.
  test.skip('TF-2 — the template text is byte-for-byte unchanged (independent read-back)', () => {});
});
