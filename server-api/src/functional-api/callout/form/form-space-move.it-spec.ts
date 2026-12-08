/**
 * R15 — moving a subspace carries its Forms and their responses to the new ancestors' admins
 * (callout knowledge CAL-50: "When a Subspace moves under another top-level Space, its Forms and responses move with
 * it"; CAL-47: access is checked on every request against the reader's current standing; spec 080 FR-020c/FR-020d).
 *
 * A Form with two admins-only responses lives in a subspace of space A. The subspace moves under space B. Because an
 * ancestor's admins read under "admins only" and the reader's standing is evaluated live, the move must hand the
 * responses to B's admin and take them away from A's. A move to another top-level space removes every role on the
 * moved space (journey knowledge JRN-45, journey/conversion/move-L1-to-L0-community.it-spec.ts), so the former
 * subspace admin is a plain reader afterwards and the submitter keeps only their own rows.
 *
 * Every space is public, so no cell fails on reading the Form itself: the cells differ only by the Form's
 * visibility rule. B's admin holds nothing in A, so the before-move cell is a true negative, and every after-move
 * refusal has its before-move positive in the first case.
 *
 * Legacy pinned alkem-io/server#6592 here (the move left the stored parent credentials pointing at A, so A's admin
 * kept reading and B's admin read nothing); the four cells that describe the fixed behaviour were skipped there.
 * Phoenix has one move, `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH), by a Platform Resource Admin, and
 * all the cells run. Read scope is compared on the listing (mine / total / listed); `can.readAllResponses` /
 * `can.moderateResponses` are left out (PHOENIX DEFECT, see getFormResponses in form.request.params.ts) —
 * moderation is proven by deleting.
 *
 * The cases share one world and run in order: the first is the state before the move, the second is the move.
 */
import { moveSpace, PlatformRole, readPost, TestUser, TestUserManager, type GraphqlActor } from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';
import { newSpace, placementOf, seat, type SpaceRef } from '../../journey/conversion/move.support';
import {
  answersFor,
  CalloutFormResponseMode,
  CalloutFormResponseVisibility,
  createFormCallout,
  deleteFormResponse,
  errorCode,
  type FormCallout,
  getFormResponses,
  responsesView,
  submitFormResponse,
  uniqueFormName,
} from './form.request.params';

const ADMIN = TestUser.GLOBAL_ADMIN;
const ADMINS = CalloutFormResponseVisibility.Admins;

// Two responses by the same member: one for each moderation cell.
const RESPONSES = 2;
const everything = (mine: number) => ({ mine, total: RESPONSES, listed: RESPONSES });
const own = (mine: number) => ({ mine, total: mine, listed: mine });

let spaceA: SpaceRef;
let spaceB: SpaceRef;
let subspace: SpaceRef;
let adminOfA: Person;
let adminOfB: Person;
let subspaceAdmin: Person;
let submitter: Person;
let resourceAdmin: Person;
let form: FormCallout;
const responseIds: string[] = [];

const viewAs = async (actor: GraphqlActor) => {
  const { mine, total, listed } = responsesView(await getFormResponses(form.formId, actor));
  return { mine, total, listed };
};

const idsSeenByPlatformAdmin = async () =>
  (await getFormResponses(form.formId, ADMIN)).data?.lookup.calloutFormResponses.all.responses.map(r => r.id) ?? [];

beforeAll(async () => {
  const account = (await TestUserManager.user(ADMIN)).accountId;
  spaceA = await newSpace({ account }, 'PUBLIC');
  spaceB = await newSpace({ account }, 'PUBLIC');
  subspace = await newSpace({ parent: spaceA.id }, 'PUBLIC');
  [adminOfA, adminOfB, subspaceAdmin, submitter] = await Promise.all(
    ['form-move-a', 'form-move-b', 'form-move-sub', 'form-move-member'].map(prefix => plainUser(prefix))
  );
  resourceAdmin = await platformUser('form-move-ra', PlatformRole.RESOURCE_ADMIN);
  await seat(adminOfA, [spaceA], ['admin']);
  await seat(adminOfB, [spaceB], ['admin']);
  await seat(subspaceAdmin, [spaceA, subspace], ['admin']);
  await seat(submitter, [spaceA, subspace]);

  form = await createFormCallout(subspace.id, {
    displayName: uniqueFormName('move'),
    settings: { visibility: ADMINS, responseMode: CalloutFormResponseMode.Multiple },
  });
  for (let i = 0; i < RESPONSES; i++) {
    const submitted = await submitFormResponse(form.formId, answersFor(form.questions), ADMINS, submitter.actor);
    const id = submitted.data?.submitCalloutFormResponse.id;
    if (!id) throw new Error(`response ${i} was not stored: ${JSON.stringify(submitted.error)}`);
    responseIds.push(id);
  }
}, 300_000);

describe('Form responses — a subspace moved under another space (R15)', () => {
  test('before the move: A’s admin and the subspace admin read the responses, B’s admin cannot', async () => {
    expect(await viewAs(adminOfA.actor)).toEqual(everything(0));
    expect(await viewAs(subspaceAdmin.actor)).toEqual(everything(0));
    expect(await viewAs(submitter.actor)).toEqual(own(RESPONSES));
    expect(await viewAs(adminOfB.actor)).toEqual(own(0));
  });

  test('the move succeeds and keeps the Form on the moved subspace', async () => {
    const moved = await moveSpace(subspace.id, spaceB.id, resourceAdmin.actor);

    expect(moved.error, JSON.stringify(moved.error)).toBeUndefined();
    const post = (await readPost(form.formId, ADMIN)).data?.post;
    expect(post?.space?.id).toBe(subspace.id);
    // The responses themselves travelled: the platform admin still reads them.
    expect(await viewAs(ADMIN)).toEqual(everything(0));
    expect((await idsSeenByPlatformAdmin()).sort()).toEqual([...responseIds].sort());
  });

  // Legacy: "the ADMIN role's stored parent credentials point at B, not A" (alkem-io/server#6592). Phoenix stores no
  // parent credentials on a role; the ancestor an admin right is inherited from is the space's parent.
  test('after the move: the subspace’s stored parent is B, not A (alkem-io/server#6592)', async () => {
    const placement = await placementOf(subspace.id);

    expect(placement?.parent?.id).toBe(spaceB.id);
    expect((await placementOf(spaceA.id))?.subspaces?.map(s => s.id) ?? []).not.toContain(subspace.id);
  });

  test('after the move: B’s admin reads every response (alkem-io/server#6592)', async () => {
    expect(await viewAs(adminOfB.actor)).toEqual(everything(0));
  });

  test('after the move: A’s admin no longer reads them (alkem-io/server#6592)', async () => {
    expect(await viewAs(adminOfA.actor)).toEqual(own(0));
  });

  test('after the move: the former subspace admin, whose role the move cleared, reads nothing', async () => {
    expect(await viewAs(subspaceAdmin.actor)).toEqual(own(0));
  });

  test('after the move: the submitter still sees their own responses', async () => {
    expect(await viewAs(submitter.actor)).toEqual(own(RESPONSES));
  });

  test('after the move: A’s admin cannot delete a response (alkem-io/server#6592)', async () => {
    const attempt = await deleteFormResponse(responseIds[1], adminOfA.actor);

    // FORBIDDEN, or NOT_FOUND for a response hidden from the caller (FC-D36).
    expect(['FORBIDDEN', 'NOT_FOUND']).toContain(errorCode(attempt));
    expect(await idsSeenByPlatformAdmin()).toContain(responseIds[1]);
  });

  test('after the move: B’s admin deletes a response (moderation follows the new parent)', async () => {
    const deleted = await deleteFormResponse(responseIds[0], adminOfB.actor);

    expect(deleted.error, JSON.stringify(deleted.error)).toBeUndefined();
    expect(deleted.data?.deleteCalloutFormResponse.id).toBe(responseIds[0]);
    expect(await idsSeenByPlatformAdmin()).toEqual([responseIds[1]]);
  });
});
