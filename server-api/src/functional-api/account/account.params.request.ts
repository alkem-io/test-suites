 
import { execute, TestUser, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';
import { phoenixGap } from '@functional-api/roleset/roles-request.params';

/**
 * Accounts over Phoenix: an account is read through its host (`viewer.account`, `User.account`,
 * `Organization.account`) as an `AccountSummary` with its hosted resources (spaces, packs, agents, homepages).
 * There is no account lookup by id and no transfer mutation (PHOENIX GAP).
 */

const USER_ACCOUNT = `query UserAccount($id: UUID!) {
  node(id: $id) {
    id
    ... on User {
      account {
        id
        canAcceptTransfer
        hosted { spaces { id handle } packs { id handle } agents { id } homepages { id } }
        planAssignments { id plan { id name } }
      }
    }
  }
}`;

export type AccountMain = {
  id: string;
  canAcceptTransfer: boolean;
  hosted: { spaces: { id: string; handle: string }[]; packs: { id: string; handle: string }[]; agents: { id: string }[]; homepages: { id: string }[] };
  planAssignments: { id: string; plan: { id: string; name: string } }[];
};

/** The account hosted by user `userId`, as `userRole` sees it (`account` null when not readable). */
export const getUserAccount = async (userId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN): Promise<GraphqlResult<{ account: AccountMain | null }>> => {
  const res = await execute<{ node: { id: string; account?: AccountMain | null } | null }, { id: string }>(USER_ACCOUNT, { id: userId }, userRole);
  if (res.error) return { error: res.error };
  return { data: { account: res.data.node?.account ?? null } };
};

/** PHOENIX GAP: accounts are not addressable by id; read them through their host (`getUserAccount`). */
export const getAccountMainEntities = async (_accountId: string, _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  phoenixGap('accounts are not addressable by id (no account lookup); read AccountSummary through its host');

/** PHOENIX GAP: no transfer mutation (spaces / packs cannot move between accounts). */
export const transferSpaceToAccount = async (_spaceID: string, _targetAccountID: string, _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  phoenixGap('no transferSpaceToAccount mutation');
export const transferInnovationPackToAccount = async (_packID: string, _targetAccountID: string, _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  phoenixGap('no transferInnovationPackToAccount mutation');
