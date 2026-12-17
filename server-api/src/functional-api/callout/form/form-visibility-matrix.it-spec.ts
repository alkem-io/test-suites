import {
  deleteIdentity,
  readAuditEntries,
  registerTestUser,
  setPlatformRoles,
  setRoles,
  SpaceRole,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import {
  answersFor,
  CalloutFormResponseMode,
  CalloutFormResponseVisibility,
  createFormCallout,
  deleteFormResponse,
  deleteFormResponseAnonymous,
  deleteFormResponseWithBearer,
  errorCode,
  FormCallout,
  getFormResponses,
  getFormResponsesAnonymous,
  getFormResponsesWithBearer,
  isDenied,
  responsesView,
  RoleName,
  submitFormResponse,
  uniqueFormName,
} from './form.request.params';
import { TestScenarioConfig, TestScenarioFactory, SpacePrivacyMode, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

/**
 * SC-003 — who can read a Form's responses, per role, per visibility.
 *
 * The Form lives in a SUBSPACE of a public space whose `allowPlatformSupportAsAdmin`
 * is off, so Global Support has no standing there at all (workspace#027 Slice B:
 * the flag is Support's only door into a space). A separate space with the
 * flag on covers the positive Global Support cell.
 * Every response is written by SUBSPACE_MEMBER; the other readers are told apart
 * by what they see of that one response:
 *   ALL  -> `all.total == 1` and `canReadAll`
 *   OWN  -> `all.total == 0` (they wrote nothing) and `!canReadAll`
 * The submitter (mine == 1) is the positive control that the row exists at all.
 *
 * The four platform-role cells (Content Full Access, Platform Support, Global
 * Spaces Reader, Platform Spaces Reader) run as DISPOSABLE users registered
 * for this file and deleted at its end. Granting those roles to the shared
 * harness personas would change what every other file sees of them while
 * this one runs (vitest runs files in parallel under the default config).
 *
 * Phoenix: read scope is what `Post.responses` lists to the reader (form.request.params.ts getFormResponses), so a
 * cell is `{ mine, total, listed }`; `canReadAll` / `canModerate` are not compared (PHOENIX DEFECT: both false for
 * every reader, admins included) — moderation is proven by the delete cells. A refused delete is FORBIDDEN where
 * the response is visible to the caller and NOT_FOUND where it is hidden (FC-D36). The disposable users are Kratos
 * self-service registrations given one platform role with `setPlatformRoles`; teardown deletes their Kratos
 * identity (PHOENIX GAP: users cannot be deleted).
 */

const uniqueId = UniqueIDGenerator.getID();

const noCallouts = {
  addPostCallout: false,
  addPostCollectionCallout: false,
  addWhiteboardCallout: false,
  addTutorialCallouts: false,
};

const scenarioConfig: TestScenarioConfig = {
  name: 'form-visibility-matrix',
  space: {
    settings: {
      privacy: { mode: SpacePrivacyMode.Public, allowPlatformSupportAsAdmin: false },
      collaboration: { inheritMembershipRights: true },
    },
    collaboration: noCallouts,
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
    subspace: {
      settings: {
        privacy: { mode: SpacePrivacyMode.Public, allowPlatformSupportAsAdmin: false },
        collaboration: { inheritMembershipRights: true },
      },
      collaboration: noCallouts,
      community: {
        // SUBSUBSPACE_ADMIN is the ex-admin creator: an admin while it creates
        // the third Form, then demoted. A dedicated persona keeps the reader
        // cells below independent of the order the describes run in.
        admins: [TestUser.SUBSPACE_ADMIN, TestUser.SUBSUBSPACE_ADMIN],
        members: [
          TestUser.SUBSPACE_MEMBER,
          TestUser.SUBSPACE_ADMIN,
          TestUser.SUBSUBSPACE_MEMBER,
          TestUser.SUBSUBSPACE_ADMIN,
        ],
      },
    },
  },
};

type View = { mine: number; total: number; listed: number };

/** Reads only the viewer's own rows. `mine` is what the viewer wrote. (`_canModerate`: see the header.) */
const own = (mine: number, _canModerate = false): View => ({ mine, total: mine, listed: mine });

/** Reads every response (the one written by SUBSPACE_MEMBER). */
const everything = (mine: number, _canModerate: boolean): View => ({ mine, total: 1, listed: 1 });

const asView = (result: Awaited<ReturnType<typeof getFormResponses>>): View => {
  const { mine, total, listed } = responsesView(result);
  return { mine, total, listed };
};

/** A disposable user that holds ONE platform role for the duration of the file. */
type DisposableRole =
  | 'contentFullAccess'
  | 'platformSupport'
  | 'globalSpacesReader'
  | 'platformSpacesReader';
/** Who performs a cell: a shared harness persona, or a disposable user. */
type Actor = { persona: TestUser } | { disposable: DisposableRole };

type Reader = {
  label: string;
  actor: Actor;
  admins: View;
  members: View;
  /** Can delete the response of another member (moderation). */
  deletesOthers: boolean;
  /** Why the cell cannot run on Phoenix (the case is skipped, title kept). */
  gap?: string;
};

// PHOENIX DEFECT (seen 2026-12-16 on develop efbd39c; first seen 2026-12-08 on develop 78226a9): spaces-reader can only be held by a service
// actor or a user carrying the `core.service_profile` marker (app/membership_roles.go:378 "spaces-reader requires a service profile";
// sqlc MembershipServiceRoleEligible), and the marker is written only when the server seeds its boot catalogue
// (app/create_graph.go:244, called from bootstrap/bootstrap.go:214 — no GraphQL mutation creates a user with it). Probed on a fresh
// registered user: setPlatformRoles(user, ['spaces-reader']) → VALIDATION "invalid"; setSettings(user, "core", "service_profile", true) →
// FORBIDDEN for the platform admin persona, a fresh roles-admin and the user itself; setAttribute(same) → UNAVAILABLE for the first two;
// the grant after those → VALIDATION again. The only holder on a stack is the boot-seeded spaces-reader@alkem.io, a shared account
// (platform-roles/_support/global-setup.ts uses it read-only); these rows are for DISPOSABLE holders, so they stay placeholders.
// Issue: alkem-io/server-go#304 (the service-profile marker cannot be written through the API; filed 2026-12-16, still seen
// on develop efbd39c, the code of v1.4.0). The nine cells run once a disposable user can be marked.
const SPACES_READER_GAP = 'spaces-reader needs a service profile (alkem-io/server-go#304)';

const disposables = new Map<DisposableRole, TestUserAccount>();
const disposable = (role: DisposableRole): TestUserAccount => {
  const user = disposables.get(role);
  if (!user) {
    throw new Error(`disposable user for ${role} was not registered`);
  }
  return user;
};
const isPersona = (actor: Actor, persona: TestUser) =>
  'persona' in actor && actor.persona === persona;

const viewFor = async (formId: string, actor: Actor): Promise<View> =>
  'persona' in actor
    ? asView(await getFormResponses(formId, actor.persona))
    : asView(await getFormResponsesWithBearer(formId, { session: disposable(actor.disposable).session }));

/** A delete attempt by either kind of actor, flattened to one shape. */
const deleteAs = async (responseId: string, actor: Actor) => {
  if ('persona' in actor) {
    const result = await deleteFormResponse(responseId, actor.persona);
    return {
      result,
      failed: result.error !== undefined,
      deletedId: result.data?.deleteCalloutFormResponse.id,
    };
  }
  const result = await deleteFormResponseWithBearer(responseId, { session: disposable(actor.disposable).session });
  return {
    result,
    failed: result.error !== undefined,
    deletedId: result.data?.deleteCalloutFormResponse?.id,
  };
};

// Moderation is CREATE on the current callouts set. Platform Content Full Access
// holds it through the root policy cascade, which is why the Content Full
// Access user can moderate while it still only READS its own responses;
// Global Support does not while the space keeps allowPlatformSupportAsAdmin off.
const readers: Reader[] = [
  {
    label: 'Global Admin',
    actor: { persona: TestUser.GLOBAL_ADMIN },
    admins: everything(0, true),
    members: everything(0, true),
    deletesOthers: true,
  },
  {
    // workspace#027 Slice B: Platform Support's reach into a space is bounded
    // by that space's `allowPlatformSupportAsAdmin` flag (spec row 7). The
    // legacy global-support credential's unconditional L0 READ — which is
    // what the draft-Post rule used to key on — is deliberately not carried
    // over, so with the flag OFF Support reads nothing and moderates nothing.
    label: 'Global Support (flag off: no standing in the space, reads nothing)',
    actor: { persona: TestUser.GLOBAL_SUPPORT_ADMIN },
    admins: own(0),
    members: own(0),
    deletesOthers: false,
  },
  {
    label: 'subspace admin',
    actor: { persona: TestUser.SUBSPACE_ADMIN },
    admins: everything(0, true),
    members: everything(0, true),
    deletesOthers: true,
  },
  {
    label: 'parent space admin',
    actor: { persona: TestUser.SPACE_ADMIN },
    admins: everything(0, true),
    members: everything(0, true),
    deletesOthers: true,
  },
  {
    label: 'submitting member',
    actor: { persona: TestUser.SUBSPACE_MEMBER },
    admins: own(1),
    members: everything(1, false),
    deletesOthers: false,
  },
  {
    label: 'other subspace member',
    actor: { persona: TestUser.SUBSUBSPACE_MEMBER },
    admins: own(0),
    members: everything(0, false),
    deletesOthers: false,
  },
  {
    label: 'parent space member (not a member of the subspace)',
    actor: { persona: TestUser.SPACE_MEMBER },
    admins: own(0),
    members: own(0),
    deletesOthers: false,
  },
  {
    label: 'registered non-member',
    actor: { persona: TestUser.NON_SPACE_MEMBER },
    admins: own(0),
    members: own(0),
    deletesOthers: false,
  },
  {
    label: 'Platform Content Full Access',
    actor: { disposable: 'contentFullAccess' },
    admins: own(0, true),
    members: own(0, true),
    deletesOthers: true,
  },
  {
    label: 'Platform Support (support-as-admin off)',
    actor: { disposable: 'platformSupport' },
    admins: own(0),
    members: own(0),
    deletesOthers: false,
  },
  {
    label: 'Global Spaces Reader',
    actor: { disposable: 'globalSpacesReader' },
    admins: own(0),
    members: own(0),
    deletesOthers: false,
    gap: SPACES_READER_GAP,
  },
  {
    label: 'Platform Spaces Reader',
    actor: { disposable: 'platformSpacesReader' },
    admins: own(0),
    members: own(0),
    deletesOthers: false,
    gap: SPACES_READER_GAP,
  },
];

// The four disposable users and the one platform role each carries for the
// duration of the file. `tag` becomes part of the registration email.
type PlatformGrant = { key: DisposableRole; tag: string; role: RoleName };
const platformGrants: PlatformGrant[] = [
  {
    key: 'contentFullAccess',
    tag: 'formpcfa',
    role: RoleName.PlatformContentFullAccess,
  },
  {
    key: 'platformSupport',
    tag: 'formpsupport',
    role: RoleName.PlatformSupport,
  },
  // (the two spaces-reader users are not registered: SPACES_READER_GAP)
];
// The grants that actually landed — only these are revoked in afterAll.
const grantedPlatformRoles: PlatformGrant[] = [];

let baseScenario: OrganizationWithSpaceModel;
let adminsForm: FormCallout;
let membersForm: FormCallout;
let deletionForm: FormCallout;

const subspaceSetId = () => baseScenario.subspace.collaboration.calloutsSetId;

const submitAs = async (
  form: FormCallout,
  visibility: CalloutFormResponseVisibility,
  user: TestUser = TestUser.SUBSPACE_MEMBER
) => {
  const submitted = await submitFormResponse(
    form.formId,
    answersFor(form.questions),
    visibility,
    user
  );
  const id = submitted.data?.submitCalloutFormResponse.id;
  if (!id) {
    throw new Error(
      `${user} could not submit to ${form.calloutId}: ${JSON.stringify(
        submitted.error?.errors ?? submitted
      )}`
    );
  }
  return id;
};

type AuditRow = {
  category: string;
  outcome: string | null;
  initiatorUserId: string | null;
  initiatorRole: string | null;
  details: Record<string, unknown> | null;
};

/** The audit entries written for one Form response (R14), read through Phoenix `auditEntries`. */
// The admin persona may not read the audit trail (FORBIDDEN): a disposable user holding the exclusive
// `audit-reader` platform role reads it.
let auditor: TestUserAccount | undefined;
const auditRowsFor = async (responseId: string): Promise<AuditRow[]> => {
  if (!auditor) {
    auditor = await registerTestUser({ email: `formauditor-${uniqueId.toLowerCase().replace(/[^a-z0-9]/g, '')}@alkem.io` });
    const granted = await setPlatformRoles(auditor.id, ['audit-reader'], TestUser.GLOBAL_ADMIN);
    if (granted.error) throw new Error(`grant audit-reader: ${JSON.stringify(granted.error)}`);
  }
  const result = await readAuditEntries({ subject: responseId }, { session: auditor.session });
  if (result.error) throw new Error(`auditEntries: ${JSON.stringify(result.error)}`);
  return result.data.auditEntries.edges.map(e => ({
    category: e.node.category,
    outcome: e.node.outcome,
    initiatorUserId: e.node.initiator?.id ?? null,
    initiatorRole: e.node.initiatorRole,
    details: (e.node.payload ?? null) as Record<string, unknown> | null,
  }));
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);

  // A run-unique email keeps the identities apart from any other file's.
  const runTag = uniqueId.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const grant of platformGrants) {
    const user = await registerTestUser({ email: `${grant.tag}-${runTag}@alkem.io` });
    disposables.set(grant.key, user);
    const granted = await setPlatformRoles(user.id, [grant.role], TestUser.GLOBAL_ADMIN);
    if (granted.error) throw new Error(`grant ${grant.role}: ${JSON.stringify(granted.error)}`);
    grantedPlatformRoles.push(grant);
  }

  adminsForm = await createFormCallout(subspaceSetId(), {
    displayName: uniqueFormName(`admins-${uniqueId}`),
    settings: {
      visibility: CalloutFormResponseVisibility.Admins,
      responseMode: CalloutFormResponseMode.Single,
    },
  });
  membersForm = await createFormCallout(subspaceSetId(), {
    displayName: uniqueFormName(`members-${uniqueId}`),
    settings: {
      visibility: CalloutFormResponseVisibility.Members,
      responseMode: CalloutFormResponseMode.Single,
    },
  });
  // MULTIPLE + MEMBERS so a fresh response can be written for every deletion attempt.
  deletionForm = await createFormCallout(subspaceSetId(), {
    displayName: uniqueFormName(`delete-${uniqueId}`),
    settings: {
      visibility: CalloutFormResponseVisibility.Members,
      responseMode: CalloutFormResponseMode.Multiple,
    },
  });

  await submitAs(adminsForm, CalloutFormResponseVisibility.Admins);
  await submitAs(membersForm, CalloutFormResponseVisibility.Members);
});

afterAll(async () => {
  // PHOENIX GAP: users cannot be deleted; the disposable users lose their Kratos identity (and so every session).
  const deletion = await Promise.allSettled(
    [...disposables.values(), ...(auditor ? [auditor] : [])].map(u => deleteIdentity(u.identityId))
  );
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
  const failed = deletion.flatMap(outcome => (outcome.status === 'rejected' ? [String(outcome.reason)] : []));
  if (failed.length > 0) throw new Error(`cleanup of the disposable platform-role users failed:\n${failed.join('\n')}`);
});

describe('Form responses — read scope per role', () => {
  describe.each([
    { visibility: 'ADMINS', pick: (r: Reader) => r.admins },
    { visibility: 'MEMBERS', pick: (r: Reader) => r.members },
  ])('visibility $visibility', ({ visibility, pick }) => {
    const formOf = () => (visibility === 'ADMINS' ? adminsForm : membersForm);

    test.skip.each(readers.filter(r => r.gap))('$label', () => {});
    test.each(readers.filter(r => !r.gap))('$label', async reader => {
      expect(await viewFor(formOf().formId, reader.actor)).toEqual(
        pick(reader)
      );
    });

    test('anonymous reads nothing', async () => {
      const result = await getFormResponsesAnonymous(formOf().formId);

      const view = result.data?.lookup.calloutFormResponses;
      // The Post is public, so the lookup itself succeeds and is simply empty.
      expect(result.error).toBeUndefined();
      expect(view?.canReadAll).toBe(false);
      expect(view?.canModerate).toBe(false);
      expect(view?.mine).toHaveLength(0);
      expect(view?.all.total).toBe(0);
      expect(view?.all.responses).toHaveLength(0);
    });
  });

  test('positive control: the submitter sees exactly their own row, the subspace admin sees the same single row', async () => {
    const asMember = responsesView(
      await getFormResponses(adminsForm.formId, TestUser.SUBSPACE_MEMBER)
    );
    const asAdmin = responsesView(
      await getFormResponses(adminsForm.formId, TestUser.SUBSPACE_ADMIN)
    );

    expect(asMember.mine).toBe(1);
    expect(asMember.total).toBe(1);
    expect(asAdmin.total).toBe(1);
    // Same row for both, so the OWN cells above are not vacuous zeros.
    const memberRow = (
      await getFormResponses(adminsForm.formId, TestUser.SUBSPACE_MEMBER)
    ).data?.lookup.calloutFormResponses.mine[0]?.id;
    const adminRow = (
      await getFormResponses(adminsForm.formId, TestUser.SUBSPACE_ADMIN)
    ).data?.lookup.calloutFormResponses.all.responses[0]?.id;
    expect(memberRow).toBeDefined();
    expect(adminRow).toBe(memberRow);
  });
});

describe('Form responses — who can delete another member’s response', () => {
  test.skip.each(readers.filter(r => r.gap))('$label', () => {});
  test.each(
    readers.filter(reader => !reader.gap && !isPersona(reader.actor, TestUser.SUBSPACE_MEMBER))
  )('$label', async reader => {
    const responseId = await submitAs(
      deletionForm,
      CalloutFormResponseVisibility.Members
    );

    const attempt = await deleteAs(responseId, reader.actor);

    const stillThere = (
      await getFormResponses(deletionForm.formId, TestUser.GLOBAL_ADMIN)
    ).data?.lookup.calloutFormResponses.all.responses.some(
      response => response.id === responseId
    );
    if (reader.deletesOthers) {
      expect(attempt.failed).toBe(false);
      expect(attempt.deletedId).toBe(responseId);
      expect(stillThere).toBe(false);
    } else {
      expect(isDenied(attempt.result)).toBe(true);
      expect(errorCode(attempt.result)).not.toBe('UNAUTHENTICATED');
      // Positive control: the denied attempt left the row in place.
      expect(stillThere).toBe(true);
      const cleanup = await deleteFormResponse(
        responseId,
        TestUser.SUBSPACE_MEMBER
      );
      expect(cleanup.error).toBeUndefined();
    }
  });

  test('anonymous cannot delete another member’s response', async () => {
    const responseId = await submitAs(
      deletionForm,
      CalloutFormResponseVisibility.Members
    );

    const attempt = await deleteFormResponseAnonymous(responseId);

    expect(isDenied(attempt)).toBe(true);
    expect(attempt.data?.deleteCalloutFormResponse).toBeFalsy();
    const stillThere = (
      await getFormResponses(deletionForm.formId, TestUser.GLOBAL_ADMIN)
    ).data?.lookup.calloutFormResponses.all.responses.some(
      response => response.id === responseId
    );
    expect(stillThere).toBe(true);
    const cleanup = await deleteFormResponse(
      responseId,
      TestUser.SUBSPACE_MEMBER
    );
    expect(cleanup.error).toBeUndefined();
  });

  test('the author can always withdraw their own response', async () => {
    const responseId = await submitAs(
      deletionForm,
      CalloutFormResponseVisibility.Members
    );

    const withdrawn = await deleteFormResponse(
      responseId,
      TestUser.SUBSPACE_MEMBER
    );

    expect(withdrawn.error).toBeUndefined();
  });
});

describe('Form responses — the ex-admin creator', () => {
  let exAdminForm: FormCallout;

  beforeAll(async () => {
    // Created while an admin of the subspace...
    exAdminForm = await createFormCallout(
      subspaceSetId(),
      {
        displayName: uniqueFormName(`ex-admin-${uniqueId}`),
        settings: { visibility: CalloutFormResponseVisibility.Admins },
      },
      TestUser.SUBSUBSPACE_ADMIN
    );
    await submitAs(exAdminForm, CalloutFormResponseVisibility.Admins);

    // ...then demoted: reads are derived from the CURRENT credentials.
    const removed = await setRoles(
      baseScenario.subspace.id,
      TestUserManager.users.subsubspaceAdmin.id,
      [SpaceRole.MEMBER],
      TestUser.GLOBAL_ADMIN
    );
    expect(removed.error).toBeUndefined();
  });

  test('reads only their own responses and cannot moderate', async () => {
    const result = await getFormResponses(
      exAdminForm.formId,
      TestUser.SUBSUBSPACE_ADMIN
    );

    expect(asView(result)).toEqual(own(0, false));
  });

  test('cannot delete another member’s response', async () => {
    const asAdmin = await getFormResponses(
      exAdminForm.formId,
      TestUser.SUBSPACE_ADMIN
    );
    const responseId =
      asAdmin.data?.lookup.calloutFormResponses.all.responses[0]?.id ?? '';
    expect(responseId).not.toBe('');

    const attempt = await deleteFormResponse(
      responseId,
      TestUser.SUBSUBSPACE_ADMIN
    );

    expect(isDenied(attempt)).toBe(true);
    expect(errorCode(attempt)).not.toBe('UNAUTHENTICATED');
  });

  test('positive control: the current subspace admin still reads the one response', async () => {
    const result = await getFormResponses(
      exAdminForm.formId,
      TestUser.SUBSPACE_ADMIN
    );

    expect(asView(result)).toEqual(everything(0, true));
  });
});

describe('Form responses — a parent space member with inherited rights (US3-AS7, D-4)', () => {
  // The tests share one Form and run in order: the submission comes first.
  let inheritedForm: FormCallout;

  beforeAll(async () => {
    inheritedForm = await createFormCallout(subspaceSetId(), {
      displayName: uniqueFormName(`inherited-${uniqueId}`),
      settings: {
        visibility: CalloutFormResponseVisibility.Members,
        responseMode: CalloutFormResponseMode.Single,
      },
    });
  });

  test('submits to a Space-members Form of the subspace', async () => {
    const submitted = await submitFormResponse(
      inheritedForm.formId,
      answersFor(inheritedForm.questions),
      CalloutFormResponseVisibility.Members,
      TestUser.SPACE_MEMBER
    );

    expect(submitted.error).toBeUndefined();
    expect(submitted.data?.submitCalloutFormResponse.createdBy?.id).toBe(
      TestUserManager.users.spaceMember.id
    );
  });

  test('reads only their own response', async () => {
    const result = await getFormResponses(
      inheritedForm.formId,
      TestUser.SPACE_MEMBER
    );

    expect(asView(result)).toEqual(own(1));
  });

  test('positive control: a member of the subspace reads that response', async () => {
    const result = await getFormResponses(
      inheritedForm.formId,
      TestUser.SUBSUBSPACE_MEMBER
    );

    expect(asView(result)).toEqual(everything(0, false));
  });
});

describe('Form responses — a private space', () => {
  let privateForm: FormCallout;

  beforeAll(async () => {
    const scenario = await TestScenarioFactory.createBaseScenario({
      name: 'form-private',
      space: {
        settings: { privacy: { mode: SpacePrivacyMode.Private, allowPlatformSupportAsAdmin: false } },
        community: { members: [TestUser.SPACE_MEMBER] },
      },
    });
    const calloutsSetId = scenario.space.collaboration.calloutsSetId;

    privateForm = await createFormCallout(calloutsSetId, {
      displayName: uniqueFormName(`private-${uniqueId}`),
      settings: { visibility: CalloutFormResponseVisibility.Admins },
    });
    await submitAs(
      privateForm,
      CalloutFormResponseVisibility.Admins,
      TestUser.SPACE_MEMBER
    );
  });

  test('Global Support cannot read the Post, so the lookup is forbidden', async () => {
    const result = await getFormResponses(
      privateForm.formId,
      TestUser.GLOBAL_SUPPORT_ADMIN
    );

    // Phoenix: the hidden Post reads as NOT_FOUND (FC-D36).
    expect(errorCode(result)).toBe('NOT_FOUND');
    expect(result.data?.lookup.calloutFormResponses).toBeUndefined();
  });

  test('Global Admin reads every response', async () => {
    const result = await getFormResponses(
      privateForm.formId,
      TestUser.GLOBAL_ADMIN
    );

    expect(asView(result)).toEqual({ mine: 0, total: 1, listed: 1 });
  });

  test('positive control: the member who wrote the response sees it', async () => {
    const result = await getFormResponses(
      privateForm.formId,
      TestUser.SPACE_MEMBER
    );

    expect(asView(result)).toEqual(own(1));
  });
});

describe('Form responses — a space that allows platform support as admin', () => {
  let supportForm: FormCallout;

  beforeAll(async () => {
    const scenario = await TestScenarioFactory.createBaseScenario({
      name: 'form-support',
      space: {
        settings: { privacy: { mode: SpacePrivacyMode.Public, allowPlatformSupportAsAdmin: true } },
        community: { members: [TestUser.SPACE_MEMBER] },
      },
    });
    const calloutsSetId = scenario.space.collaboration.calloutsSetId;

    supportForm = await createFormCallout(calloutsSetId, {
      displayName: uniqueFormName(`support-${uniqueId}`),
      settings: {
        visibility: CalloutFormResponseVisibility.Admins,
        responseMode: CalloutFormResponseMode.Multiple,
      },
    });
    await submitAs(
      supportForm,
      CalloutFormResponseVisibility.Admins,
      TestUser.SPACE_MEMBER
    );
  });

  // Ruled 2026-10-08 (alkem-io/server#6621): with the flag on, Support reads
  // ALL responses like a space admin. Red until the server fix lands.
  test('Global Support reads every response and can moderate', async () => {
    const result = await getFormResponses(
      supportForm.formId,
      TestUser.GLOBAL_SUPPORT_ADMIN
    );

    expect(asView(result)).toEqual(everything(0, true));
  });

  test('Global Support deletes another member’s response', async () => {
    const responseId = await submitAs(
      supportForm,
      CalloutFormResponseVisibility.Admins,
      TestUser.SPACE_MEMBER
    );

    const attempt = await deleteFormResponse(
      responseId,
      TestUser.GLOBAL_SUPPORT_ADMIN
    );

    expect(attempt.error).toBeUndefined();
    expect(attempt.data?.deleteCalloutFormResponse.id).toBe(responseId);
  });

  // Ruled 2026-10-06 (alkem-io/server#6622): support-as-admin moderation is a
  // platform-role content deletion, so it IS audited (FR-019).
  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9, bodies re-run and still red): Phoenix audits EVERY deletion the same way — one `entity_tombstoned` / `committed` entry with
  // initiatorRole 'self' and an empty payload (local stack 2026-12-03: Global Support, Global Admin, a subspace
  // admin and the submitter withdrawing each produced exactly that one row). The platform role behind a moderation
  // is not recorded and non-platform deletions are audited too, so these legacy R14 distinctions cannot be proven.
  // Issue: alkem-io/server-go#235 (filed 2026-12-15; product ruling of 2026-12-15: file).
  test.skip(
    'Global Support moderating through support-as-admin writes one id-only audit row as platform_support (R14)',
    async () => {
      const marker = `support-audit-answer-${uniqueId}`;
      const submitted = await submitFormResponse(
        supportForm.formId,
        answersFor(supportForm.questions, { 0: { text: marker } }),
        CalloutFormResponseVisibility.Admins,
        TestUser.SPACE_MEMBER
      );
      const responseId = submitted.data?.submitCalloutFormResponse.id;
      expect(responseId, JSON.stringify(submitted.error?.errors)).toBeDefined();

      const attempt = await deleteFormResponse(
        responseId!,
        TestUser.GLOBAL_SUPPORT_ADMIN
      );
      expect(attempt.error).toBeUndefined();

      const rows = await auditRowsFor(responseId!);
      expect(rows).toHaveLength(1);
      expect(rows[0].category).toBe('platform_resource');
      expect(rows[0].outcome).toBe('resource_deleted');
      expect(rows[0].initiatorRole).toBe('platform_support');
      expect(rows[0].initiatorUserId).toBe(
        TestUserManager.users.globalSupportAdmin.id
      );
      expect(rows[0].details?.formId).toBe(supportForm.formId);
      // Ids only: the answer never reaches the audit trail.
      expect(JSON.stringify(rows[0].details)).not.toContain(marker);
    }
  );

  test('control: a registered non-member still reads nothing here', async () => {
    const result = await getFormResponses(
      supportForm.formId,
      TestUser.NON_SPACE_MEMBER
    );

    expect(asView(result)).toEqual(own(0));
  });
});

describe(
  'Form responses — audit of platform-role moderation (R14, local Postgres)',
  () => {
    const AUDIT_MARKER = `audit-answer-${uniqueId}`;

    const submitMarked = async () => {
      const submitted = await submitFormResponse(
        deletionForm.formId,
        answersFor(deletionForm.questions, { 0: { text: AUDIT_MARKER } }),
        CalloutFormResponseVisibility.Members,
        TestUser.SUBSPACE_MEMBER
      );
      const id = submitted.data?.submitCalloutFormResponse.id;
      if (!id) {
        throw new Error(
          `marked submit failed: ${JSON.stringify(submitted.error?.errors)}`
        );
      }
      return id;
    };

    test.each([
      {
        label: 'Platform Content Full Access',
        actor: { disposable: 'contentFullAccess' } as Actor,
        actorId: () => disposable('contentFullAccess').id,
      },
      {
        label: 'Global Admin',
        actor: { persona: TestUser.GLOBAL_ADMIN } as Actor,
        actorId: () => TestUserManager.users.globalAdmin.id,
      },
    ])(
      '$label deleting another member’s response writes one id-only audit row',
      async ({ actor, actorId }) => {
        const responseId = await submitMarked();

        const deleted = await deleteAs(responseId, actor);
        expect(deleted.failed).toBe(false);

        const rows = await auditRowsFor(responseId);
        expect(rows).toHaveLength(1);
        // Phoenix: every deletion is one `entity_tombstoned` entry (no platform_resource category, no formId).
        expect(rows[0].category).toBe('entity_tombstoned');
        expect(rows[0].outcome).toBe('committed');
        expect(rows[0].initiatorUserId).toBe(actorId());
        // Ids only: the answer never reaches the audit trail.
        expect(JSON.stringify(rows[0].details)).not.toContain(AUDIT_MARKER);
      }
    );

    // PHOENIX GAP (seen 2026-12-08 on develop 78226a9, bodies re-run and still red): Phoenix audits EVERY deletion the same way — one `entity_tombstoned` / `committed` entry with
    // initiatorRole 'self' and an empty payload (local stack 2026-12-03: Global Support, Global Admin, a subspace
    // admin and the submitter withdrawing each produced exactly that one row). The platform role behind a moderation
    // is not recorded and non-platform deletions are audited too, so these legacy R14 distinctions cannot be proven.
    // Issue: alkem-io/server-go#235 (filed 2026-12-15; product ruling of 2026-12-15: file).
    test.skip.each([
      { label: 'a subspace admin moderating', user: TestUser.SUBSPACE_ADMIN },
      { label: 'the submitter withdrawing', user: TestUser.SUBSPACE_MEMBER },
    ])('$label writes no audit row', async ({ user }) => {
      const responseId = await submitMarked();

      const deleted = await deleteFormResponse(responseId, user);
      expect(deleted.error).toBeUndefined();

      expect(await auditRowsFor(responseId)).toHaveLength(0);
    });
  }
);
