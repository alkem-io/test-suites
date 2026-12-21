/**
 * API/integration parity suite — direct-join (combined) flow.
 *
 * Workspace feature `017-combined-subspace-application` round 2 (US4 /
 * FR-022..FR-029 / SC-015). Exercises the same public/private ancestry matrix
 * as the application suite across a Root -> Sub -> SubSub hierarchy, but the
 * SubSub uses the `OPEN` membership policy: a non-member directly JOINS the
 * SubSub (no application, no approval step).
 *
 * RULE SINCE server-go v1.5.0 (server-go#333; awaiting product sign-off, see
 * below): the join grants the SubSub and every missing ancestor in one action
 * only when the joiner may join each of those ancestors on their own — each is
 * public, has `allowSubspaceAdminsToInviteMembers` on, AND has open membership
 * itself. An ancestor that takes applications or invitations refuses the whole
 * join with VALIDATION ("joining requires membership on the parent", server-go
 * docs/actors-and-membership.md) and nothing is granted. The join is both the
 * entry point and the grant point, so this is evaluated once, at join time.
 *
 * This narrows feature 017 US4 AS-2/3 (FR-023, SC-015), where a public chain
 * with the setting on was enough and the ancestors' own membership policy was
 * not looked at: a stranger could become a member of spaces that take
 * applications by joining something beneath them. The lead reviewed the change
 * on 2026-12-21 and judged the new rule the secure one; product has not yet
 * signed off on dropping the one-click join of 017.
 *
 * The ancestor gate is actor-relative (ADR 0001 §7-8): ancestors the joiner
 * already belongs to are skipped rather than gated, so the requirement is that
 * every ancestor the joiner would be *newly granted into* is public. For a
 * stranger that is the whole chain; for a partial member it is only the missing
 * part — see the reachability cells at the bottom of this file.
 */
import { PhoenixErrorCode, type GraphqlActor } from '@alkemio/tests-lib';
import { joinRoleSet } from '@functional-api/roleset/roles-request.params';
import { getRoleSetMembersList } from '@functional-api/roleset/roleset.request.params';
import {
  ALL_PUBLIC_COMBO,
  assignMemberRoleOrFail,
  buildHierarchyScenarioConfig,
  cleanupScenarioSafely,
  comboLabel,
  expectCombinedAncestryGrant,
  HIERARCHY_TEST_TIMEOUT_MS,
  isJoinCombinedFlowRejection,
  isUserMemberOfRoleSet,
  PRIVACY_COMBOS,
  PrivacyCombo,
  freshPersona,
} from './hierarchy-parity.fixture';
import { CommunityMembershipPolicy, SpacePrivacyMode, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

let JOINER: GraphqlActor;
let joinerUserId = '';
const joinerId = () => joinerUserId;
beforeEach(async () => {
  ({ id: joinerUserId, actor: JOINER } = await freshPersona('joiner'));
});

const isMemberOf = (roleSetId: string): Promise<boolean> =>
  isUserMemberOfRoleSet(roleSetId, joinerId());

/**
 * Which ancestors have open membership themselves. Not given: each keeps its default — a top-level space takes
 * applications, a subspace is open. Given: set explicitly, open or applications.
 */
type OpenAncestors = { root?: boolean; sub?: boolean };
const policyFor = (open: boolean) => (open ? CommunityMembershipPolicy.Open : CommunityMembershipPolicy.Applications);

const buildOpenJoinScenario = async (
  name: string,
  combo: PrivacyCombo,
  settingEnabled: boolean,
  openAncestors: OpenAncestors = {}
): Promise<OrganizationWithSpaceModel> => {
  const scenarioConfig = buildHierarchyScenarioConfig(name, combo, {
    subsubspaceMembershipPolicy: CommunityMembershipPolicy.Open,
    settingEnabled,
  });
  const root = scenarioConfig.space!;
  const sub = root.subspace!;
  if (openAncestors.root !== undefined) root.settings!.membership!.policy = policyFor(openAncestors.root);
  if (openAncestors.sub !== undefined) sub.settings!.membership!.policy = policyFor(openAncestors.sub);
  return TestScenarioFactory.createBaseScenario(scenarioConfig);
};

/** Is the joiner a member — read as the platform admin; a failed read fails the test instead of reading as "no". */
const joinerIsMember = async (roleSetId: string): Promise<boolean> => {
  const res = await getRoleSetMembersList(roleSetId);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data!.lookup.roleSet.memberUsers.some(u => u.id === joinerId());
};

const expectMemberships = async (
  scenario: OrganizationWithSpaceModel,
  expected: { subsub: boolean; sub: boolean; root: boolean }
): Promise<void> => {
  expect({
    subsub: await joinerIsMember(scenario.subsubspace.community.roleSetId),
    sub: await joinerIsMember(scenario.subspace.community.roleSetId),
    root: await joinerIsMember(scenario.space.community.roleSetId),
  }).toEqual(expected);
};

const PUBLIC_ANCESTORS_PRIVATE_TARGET: PrivacyCombo = {
  spacePrivacy: SpacePrivacyMode.Public,
  subspacePrivacy: SpacePrivacyMode.Public,
  subsubspacePrivacy: SpacePrivacyMode.Private,
};
const NOTHING = { subsub: false, sub: false, root: false };
const EVERYTHING = { subsub: true, sub: true, root: true };

describe('Join hierarchy parity — direct-join combined flow (US4 / SC-015, narrowed by server-go#333)', () => {
  describe.each(PRIVACY_COMBOS)(
    'privacy combo: $spacePrivacy/$subspacePrivacy/$subsubspacePrivacy (setting enabled)',
    combo => {
      // Public chain + setting on: 017 granted the whole ancestry here; since v1.5.0 the ancestors' own
      // membership policy decides, and here the top-level space takes applications (its default).
      const publicChain = expectCombinedAncestryGrant(combo, true);

      test(
        `does not grant on direct join, ancestors not open — ${comboLabel(combo)}`,
        async () => {
          const scenario = await buildOpenJoinScenario(
            'join-hierarchy-parity',
            combo,
            true
          );

          try {
            const joinResult = await joinRoleSet(
              scenario.subsubspace.community.roleSetId,
              JOINER
            );
            const error = joinResult?.error?.errors?.[0];

            if (publicChain) {
              // The joiner sees the SubSub and may not join its ancestors: refused by name, not hidden.
              expect(error?.code, JSON.stringify(joinResult?.error)).toBe(PhoenixErrorCode.VALIDATION);
            } else {
              // US4 AS-4: a private ancestor the joiner would be granted into ->
              // the SubSub is not reachable for a non-parent-member at all.
              expect(
                isJoinCombinedFlowRejection(error),
                'the join is rejected by the combined flow'
              ).toBe(true);
            }
            expect(joinResult?.data?.joinSpace?.node?.id).toBeFalsy();
            await expectMemberships(scenario, NOTHING);
          } finally {
            await cleanupScenarioSafely(scenario);
          }
        },
        HIERARCHY_TEST_TIMEOUT_MS
      );
    }
  );

  /**
   * Decision table of the v1.5.0 rule on a fully public chain, joiner a member
   * of nothing: open membership on Root x on Sub x the setting. Only "all three"
   * grants. The first row is the positive control of every refusal in this file.
   */
  describe('open membership on the ancestors (server-go#333)', () => {
    test.each([
      { root: true, sub: true, setting: true, grants: true, refusal: undefined, combo: ALL_PUBLIC_COMBO },
      // The target's own privacy plays no part: a private SubSub under open public ancestors is joined the same way.
      { root: true, sub: true, setting: true, grants: true, refusal: undefined, combo: PUBLIC_ANCESTORS_PRIVATE_TARGET },
      { root: false, sub: true, setting: true, grants: false, refusal: PhoenixErrorCode.VALIDATION, combo: ALL_PUBLIC_COMBO },
      { root: true, sub: false, setting: true, grants: false, refusal: PhoenixErrorCode.VALIDATION, combo: ALL_PUBLIC_COMBO },
      { root: true, sub: true, setting: false, grants: false, refusal: undefined, combo: ALL_PUBLIC_COMBO },
    ])(
      'Root open=$root, Sub open=$sub, setting=$setting, SubSub $combo.subsubspacePrivacy -> grants the whole ancestry: $grants',
      async ({ root, sub, setting, grants, refusal, combo }) => {
        const scenario = await buildOpenJoinScenario(
          'join-hierarchy-parity-open-ancestors',
          combo,
          setting,
          { root, sub }
        );

        try {
          const joinResult = await joinRoleSet(
            scenario.subsubspace.community.roleSetId,
            JOINER
          );
          const error = joinResult?.error?.errors?.[0];

          if (grants) {
            expect(joinResult?.error, JSON.stringify(joinResult?.error)).toBeUndefined();
            expect(joinResult?.data?.joinSpace?.node?.id).toBeTruthy();
            await expectMemberships(scenario, EVERYTHING);
            return;
          }
          if (refusal) expect(error?.code, JSON.stringify(joinResult?.error)).toBe(refusal);
          else expect(isJoinCombinedFlowRejection(error), 'the join is rejected by the combined flow').toBe(true);
          expect(joinResult?.data?.joinSpace?.node?.id).toBeFalsy();
          await expectMemberships(scenario, NOTHING);
        } finally {
          await cleanupScenarioSafely(scenario);
        }
      },
      HIERARCHY_TEST_TIMEOUT_MS
    );
  });

  describe('setting-disabled guard (SC-012)', () => {
    test(
      'whole chain public but allowSubspaceAdminsToInviteMembers disabled -> combined direct-join unavailable',
      async () => {
        const scenario = await buildOpenJoinScenario(
          'join-hierarchy-parity-setting-off',
          ALL_PUBLIC_COMBO,
          false
        );

        try {
          const joinResult = await joinRoleSet(
            scenario.subsubspace.community.roleSetId,
            JOINER
          );

          expect(
            isJoinCombinedFlowRejection(joinResult?.error?.errors?.[0]),
            'the join is rejected by the combined flow'
          ).toBe(true);
          expect(joinResult?.data?.joinSpace?.node?.id).toBeFalsy();

          expect(
            await isMemberOf(scenario.subsubspace.community.roleSetId)
          ).toBe(false);
          expect(await isMemberOf(scenario.subspace.community.roleSetId)).toBe(
            false
          );
          expect(await isMemberOf(scenario.space.community.roleSetId)).toBe(
            false
          );
        } finally {
          await cleanupScenarioSafely(scenario);
        }
      },
      HIERARCHY_TEST_TIMEOUT_MS
    );
  });

  /**
   * SC-014 / FR-028 is a PRESERVATION criterion: the parent-member join is the
   * path that already worked before feature 017, and the new combined-flow code
   * must leave it untouched. This cell guards exactly that — the join is not
   * intercepted or rejected, and still grants the SubSub.
   *
   * It deliberately does NOT prove "no ancestor walk fired". A parent-member
   * already holds every ancestor, so the single-target and combined paths reach
   * an identical end state, and the server's parent-first rule makes
   * "member of Sub but not Root" unreachable — no API-level assertion can
   * separate them. That proof is a call-path assertion and lives server-side in
   * `role.set.service.spec.ts` ("a parent-member / non-eligible join grants ONLY
   * the target via assignActorToRole (no ancestor walk)"), which spies on
   * `getRoleSetAncestorChain` / `grantRoleCredential` and asserts neither ran.
   */
  describe('behaviour preservation — parent member (SC-014 / FR-028)', () => {
    test(
      'a parent-member joining the open SubSub still joins successfully — pre-017 behaviour preserved',
      async () => {
        const scenario = await buildOpenJoinScenario(
          'join-hierarchy-parity-parent-member',
          ALL_PUBLIC_COMBO,
          true
        );

        try {
          // Precondition: the joiner is a member of the immediate parent (Sub).
          // Root must be assigned FIRST — `assignActorToRole` hard-requires
          // membership of the immediate parent role-set, so Sub is unreachable
          // without Root (member(parent) is a PREREQUISITE for member(child),
          // not a consequence of it).
          await assignMemberRoleOrFail(
            joinerId(),
            scenario.space.community.roleSetId,
            'Root (L0)'
          );
          await assignMemberRoleOrFail(
            joinerId(),
            scenario.subspace.community.roleSetId,
            'Sub (L1)'
          );

          // The join must behave exactly as it did before feature 017: it is
          // NOT intercepted or rejected by the newly-added combined-flow
          // authorisation, and it still grants the SubSub.
          const joinResult = await joinRoleSet(
            scenario.subsubspace.community.roleSetId,
            JOINER
          );
          expect(joinResult?.error).toBeUndefined();

          expect(
            await isMemberOf(scenario.subsubspace.community.roleSetId)
          ).toBe(true);
          // Ancestors were already held going in; the flow adds nothing new.
          expect(await isMemberOf(scenario.subspace.community.roleSetId)).toBe(
            true
          );
          expect(await isMemberOf(scenario.space.community.roleSetId)).toBe(
            true
          );
        } finally {
          await cleanupScenarioSafely(scenario);
        }
      },
      HIERARCHY_TEST_TIMEOUT_MS
    );
  });

  describe('actor-relative reachability (ADR 0001 §7-8, join verb)', () => {
    const privateRootCombo: PrivacyCombo = {
      spacePrivacy: SpacePrivacyMode.Private,
      subspacePrivacy: SpacePrivacyMode.Public,
      subsubspacePrivacy: SpacePrivacyMode.Public,
    };

    test(
      'a member of the PRIVATE root can directly join the public open SubSub; the join grants the missing ancestry',
      async () => {
        const scenario = await buildOpenJoinScenario(
          'join-actor-reachability',
          privateRootCombo,
          true
        );

        try {
          // The joiner owns the PRIVATE root only; it imposes no requirement
          // (missing-only), and L1 is public + opted in.
          await assignMemberRoleOrFail(
            joinerId(),
            scenario.space.community.roleSetId,
            'PRIVATE Root (L0)'
          );
          expect(await isMemberOf(scenario.subspace.community.roleSetId)).toBe(
            false
          );

          const joinResult = await joinRoleSet(
            scenario.subsubspace.community.roleSetId,
            JOINER
          );
          expect(joinResult?.error).toBeUndefined();

          // The join grants the MISSING ancestry (L1 + L2); L0 already held.
          expect(
            await isMemberOf(scenario.subsubspace.community.roleSetId)
          ).toBe(true);
          expect(await isMemberOf(scenario.subspace.community.roleSetId)).toBe(
            true
          );
          expect(await isMemberOf(scenario.space.community.roleSetId)).toBe(
            true
          );
        } finally {
          await cleanupScenarioSafely(scenario);
        }
      },
      HIERARCHY_TEST_TIMEOUT_MS
    );

    test(
      'a stranger to the same PRIVATE-root hierarchy cannot directly join (generic negative cell)',
      async () => {
        const scenario = await buildOpenJoinScenario(
          'join-actor-reachability-stranger',
          privateRootCombo,
          true
        );

        try {
          const joinResult = await joinRoleSet(
            scenario.subsubspace.community.roleSetId,
            JOINER
          );
          expect(
            isJoinCombinedFlowRejection(joinResult?.error?.errors?.[0]),
            'the join is rejected by the combined flow'
          ).toBe(true);
          expect(joinResult?.data?.joinSpace?.node?.id).toBeFalsy();

          expect(
            await isMemberOf(scenario.subsubspace.community.roleSetId)
          ).toBe(false);
          expect(await isMemberOf(scenario.subspace.community.roleSetId)).toBe(
            false
          );
          expect(await isMemberOf(scenario.space.community.roleSetId)).toBe(
            false
          );
        } finally {
          await cleanupScenarioSafely(scenario);
        }
      },
      HIERARCHY_TEST_TIMEOUT_MS
    );
  });
});
