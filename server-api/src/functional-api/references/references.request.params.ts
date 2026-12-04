 
import { execute, TestUser, type GraphqlActor } from '@alkemio/tests-lib';

/**
 * Legacy profile references on Phoenix: a reference is a `Link` with role `reference` on its owner (a space, a post,
 * a user), written with `upsertLink` (UPDATE on the owner; CREATE for a new link) and removed with `deleteLink`. A
 * reference that points at an uploaded file carries it as `Link.file` (legacy "upload file on reference").
 * Results keep the legacy field names (`createReferenceOnProfile.id`).
 */

const UPSERT_LINK = `mutation UpsertLink($owner: UUID!, $id: UUID, $role: String!, $uri: String!, $title: String, $description: String, $file: UUID, $sortOrder: Int) {
  upsertLink(owner: $owner, id: $id, role: $role, uri: $uri, title: $title, description: $description, file: $file, sortOrder: $sortOrder) {
    id
    entityType
  }
}`;

const DELETE_LINK = 'mutation DeleteLink($id: UUID!) { deleteLink(id: $id) { id entityType } }';

/** The links of a space, post or user (role, uri, title and the attached file). */
const OWNER_LINKS = `query OwnerLinks($id: UUID!) {
  node(id: $id) {
    id
    ... on Space { spaceLinks: links { id role uri title description sortOrder file { id url mime size } } }
    ... on Post { postLinks: links { id role uri title description sortOrder file { id url mime size } } }
    ... on User { userLinks: links { id role uri title description sortOrder file { id url mime size } } }
  }
}`;

export type OwnerLink = {
  id: string;
  role: string;
  uri: string;
  title: string | null;
  description: string | null;
  sortOrder: number;
  file: { id: string; url: string; mime: string; size: number } | null;
};

export const upsertLink = (
  args: { owner: string; id?: string; role?: string; uri: string; title?: string; description?: string; file?: string; sortOrder?: number },
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
) => execute<any, any>(UPSERT_LINK, { role: 'reference', ...args }, actor);

export const deleteLink = (id: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) => execute<any, any>(DELETE_LINK, { id }, actor);

/** The links of `owner` as `actor` reads them (empty when unreadable). */
export const readOwnerLinks = async (owner: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN): Promise<OwnerLink[]> => {
  const res = await execute<any, any>(OWNER_LINKS, { id: owner }, actor);
  // One alias per type: Post.links is non-null and Space.links nullable, so a shared `links` key does not validate.
  if ('error' in res && res.error) throw new Error(`read links of ${owner}: ${JSON.stringify(res.error)}`);
  const node = (res as any).data?.node;
  return (node?.spaceLinks ?? node?.postLinks ?? node?.userLinks ?? []) as OwnerLink[];
};

/** Legacy createReferenceOnProfile: a `reference` link on `profileID` (the owner id on Phoenix). */
export const createReferenceOnProfile = async (
  profileID: string,
  name?: string | 'Ref name new',
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  const title = name || 'Ref name new';
  const res = await upsertLink({ owner: profileID, uri: 'https://testref.io', title, description: 'Reference description' }, userRole);
  if ('error' in res && res.error) return { error: res.error, data: undefined };
  // upsertLink answers the owner node; the new link is the one with this title.
  const link = (await readOwnerLinks(profileID, userRole)).find(l => l.role === 'reference' && l.title === title);
  return { data: { createReferenceOnProfile: { id: link?.id ?? '', name: title, uri: link?.uri } }, error: undefined };
};

/** Legacy deleteReferenceOnProfile (by reference id). */
export const deleteReferenceOnProfile = async (referenceId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await deleteLink(referenceId, userRole);
  if ('error' in res && res.error) return { error: res.error, data: undefined };
  return { data: { deleteReference: { id: referenceId } }, error: undefined };
};
