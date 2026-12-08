import { deleteIdentity, errorCode, registerTestUser, TestUser, UniqueIDGenerator, type GraphqlActor, type TestUserAccount } from '@alkemio/tests-lib';
import { TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { attachImage, detachImage, png, readImage, uploadImage } from './visual.request.params';

/**
 * The visual address rule (legacy VISUAL_URI_NOT_ALLOWED: `updateVisual` refused an address that was not this
 * platform's own stored file) on Phoenix.
 *
 * Phoenix has no image address to write: an image slot holds a stored FILE id (`attachFile(owner, file, slot)`), so
 * the rule is structural — anything that is not the id of a stored file (an outside URL, a non-URL, another scheme,
 * the storage path on another host, a path traversal, a query appended) is refused before it reaches the slot, and the
 * slot keeps its image. Each legacy case sends its address as the file to attach and checks the refusal and the slot.
 * "No picture" is `detachFile`. The owner is a disposable registered user (personas are never mutated).
 */

const OUTSIDE_HOST = 'https://host-you-control.example';

const nonOwner = TestUser.NON_SPACE_MEMBER;

let baseScenario: OrganizationWithSpaceModel;
let account: TestUserAccount;
let owner: GraphqlActor;
let ownerId = '';
let uploadedFileId = '';
let uploadedUri = '';
let spaceId = '';
let bannerFileId = '';

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario({ name: 'visual-uri-rule', space: {} });
  spaceId = baseScenario.space.id;

  account = await registerTestUser({ prefix: 'visualuri' });
  owner = { session: account.session };
  ownerId = account.id;

  const upload = await uploadImage(ownerId, 'avatar', png(200, 200), owner);
  expect(upload.error).toBeUndefined();
  uploadedFileId = upload.id!;
  uploadedUri = upload.url!;
  expect((await readImage(ownerId, 'avatar', owner))?.file_id).toBe(uploadedFileId);

  const banner = await uploadImage(spaceId, 'banner', png(1200, 120));
  expect(banner.error).toBeUndefined();
  bannerFileId = banner.id!;
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
  // PHOENIX GAP: users cannot be deleted; only the disposable owner's Kratos identity is removed.
  if (account) await deleteIdentity(account.identityId);
});

describe('updateVisual address rule — refused addresses on an avatar', () => {
  test.each<[string, (uploaded: string) => string]>([
    ['US1-AS1 — an outside host', () => `${OUTSIDE_HOST}/a.png`],
    ['US1-AS3 — a value that is not a URL', () => 'not a url'],
    ['US1-AS3 — a non-web scheme', () => 'ftp://host-you-control.example/a.png'],
    ['US1-AS1 — the storage path on another host', uploaded => `https://other.example${new URL(uploaded).pathname}`],
    [
      'US1-AS1 — the storage base continued with ../ to another platform route',
      uploaded =>
        `${uploaded.slice(0, uploaded.lastIndexOf('/') + 1)}` +
        `../../../../auth/oidc/logout?post_logout_redirect_uri=${OUTSIDE_HOST}/x.png`,
    ],
    ['US1-AS1 — the uploaded address with a query appended', uploaded => `${uploaded}?x=1`],
  ])('%s is refused and the avatar is unchanged', async (_label, toUri) => {
    const uri = toUri(uploadedUri);

    const res = await attachImage(ownerId, 'avatar', uri, owner, { alt: 'refused' });

    // Not a stored file id: refused at the argument (UUID) boundary, nothing written.
    expect(res.error, `an address was accepted as a file: ${uri}`).toBeDefined();
    expect(res.data).toBeUndefined();
    expect((await readImage(ownerId, 'avatar', owner))?.file_id).toBe(uploadedFileId);
  });
});

describe('updateVisual address rule — accepted addresses', () => {
  test('US2-AS2 — the uploaded storage address is accepted with a new alternative text', async () => {
    const altText = `avatar-alt-${UniqueIDGenerator.getID()}`;

    const res = await attachImage(ownerId, 'avatar', uploadedFileId, owner, { alt: altText });

    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    const stored = await readImage(ownerId, 'avatar', owner);
    expect(stored?.file_id).toBe(uploadedFileId);
    expect(stored?.alt).toBe(altText);
  });
});

describe('updateVisual address rule — no visual type is exempt', () => {
  test('US1-AS4 — a BANNER outside address is refused for an administrator', async () => {
    const res = await attachImage(spaceId, 'banner', `${OUTSIDE_HOST}/b.png`, TestUser.GLOBAL_ADMIN, { alt: 'banner' });

    expect(res.error).toBeDefined();
    expect(res.data).toBeUndefined();
    expect((await readImage(spaceId, 'banner'))?.file_id).toBe(bannerFileId);
  });

  test('US2-AS5 — the empty address is accepted as no picture', async () => {
    const res = await detachImage(spaceId, 'banner', bannerFileId, TestUser.GLOBAL_ADMIN);

    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect(await readImage(spaceId, 'banner')).toBeNull();
  });
});

describe('updateVisual address rule — rights are checked before the address', () => {
  test('US3-AS3 — a caller without UPDATE gets the existing permission error, not the new code', async () => {
    // A signed-in non-owner attaches the owner's own stored file to the owner's avatar: refused for rights.
    const res = await attachImage(ownerId, 'avatar', uploadedFileId, nonOwner, { alt: 'x' });

    expect(errorCode(res)).toBe('FORBIDDEN');
    expect((await readImage(ownerId, 'avatar', owner))?.file_id).toBe(uploadedFileId);
  });
});
