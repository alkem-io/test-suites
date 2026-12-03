import { execute, TestUser, type GraphqlActor } from '@alkemio/tests-lib';

/** The viewer's account: entitlements (limit, usage) and what it may create (`canCreate`). */
const MY_ENTITLEMENTS = `query MyEntitlements {
  viewer {
    id
    account {
      id
      entitlements { name limit usage }
      canCreate { kind allowed reason byEntitlement { name allowed reason remaining } }
      planAssignments { id plan { id name scope } }
    }
  }
}`;

export type MyEntitlements = {
  viewer: {
    id: string;
    account: {
      id: string;
      entitlements: { name: string; limit: number | null; usage: number | null }[] | null;
      canCreate: { kind: string; allowed: boolean; reason: string | null; byEntitlement: { name: string; allowed: boolean; reason: string | null; remaining: number | null }[] }[];
      planAssignments: { id: string; plan: { id: string; name: string; scope: string } }[];
    } | null;
  };
};

export const getMyEntitlementsQuery = (userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  execute<MyEntitlements, Record<string, never>>(MY_ENTITLEMENTS, {}, userRole);

/** Account entitlements whose use is below the limit (legacy `license.availableEntitlements`), sorted. */
export const availableEntitlements = (res: Awaited<ReturnType<typeof getMyEntitlementsQuery>>): string[] =>
  (res.data?.viewer.account?.entitlements ?? [])
    .filter(e => (e.limit ?? 0) > (e.usage ?? 0))
    .map(e => e.name)
    .sort();

/** The `canCreate` verdict of the viewer's account for one kind (space, pack, vc, homepage). */
export const canCreate = (res: Awaited<ReturnType<typeof getMyEntitlementsQuery>>, kind: string) =>
  res.data?.viewer.account?.canCreate.find(c => c.kind === kind);
