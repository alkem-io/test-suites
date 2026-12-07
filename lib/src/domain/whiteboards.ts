import { execute } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';

/**
 * Whiteboard reads the generated documents do not carry yet: a whiteboard `Document` with its rendered preview, and
 * the live offers on a document (its guest share). Hand-typed string documents, so adding them needed no codegen
 * run; fold them into `graphql/content.graphql` (`DocumentFields`) and `graphql/membership.graphql` at the next
 * codegen.
 */

/** What Phoenix serves of a whiteboard: a `Document` (legacy `lookup.whiteboard`). */
export type WhiteboardDocumentRead = {
  id: string;
  /** Moves when the collaboration service's save reaches core (legacy `Whiteboard.updatedDate`). */
  updatedAt: string;
  /** The stored checkpoint's version: 0 for a board never saved. */
  contentVersion: number;
  updatePolicy: string;
  /** The stored checkpoint (a bare Yjs v2 snapshot); null for a board never saved. */
  contentFile: { id: string; url: string; size: number } | null;
  /** The preview the collaboration service renders from the saved scene; null until the first one is published. */
  preview: { id: string; url: string; mime: string; size: number } | null;
  can: { privileges: string[]; read: boolean; edit: boolean; share: boolean };
};

const WHITEBOARD_DOCUMENT = `
  query WhiteboardDocument($id: UUID!) {
    node(id: $id) {
      id
      ... on Document {
        updatedAt
        contentVersion
        updatePolicy
        contentFile {
          id
          url
          size
        }
        preview {
          id
          url
          mime
          size
        }
        can {
          privileges
          read
          edit
          share
        }
      }
    }
  }
`;

/** A whiteboard's document as `actor` reads it; a board the actor may not read answers a null node or NOT_FOUND. */
export const readWhiteboard = (id: string, actor: GraphqlActor) =>
  execute<{ node: WhiteboardDocumentRead | null }, { id: string }>(WHITEBOARD_DOCUMENT, { id }, actor);

/** A live offer on a document, as `Document.offers` lists it (the token is returned only by `createOffer`). */
export type DocumentOfferRead = { id: string; roles: string[]; state: string | null };

const DOCUMENT_OFFERS = `
  query DocumentOffers($id: UUID!) {
    node(id: $id) {
      id
      ... on Document {
        offers {
          id
          roles
          state
        }
      }
    }
  }
`;

/**
 * A document's live offers as `actor` reads them. Only a holder of PUBLIC_SHARE on the document is told
 * (server `OfferService.List`); anyone else reads an empty list.
 */
export const readDocumentOffers = (id: string, actor: GraphqlActor) =>
  execute<{ node: { offers?: DocumentOfferRead[] } | null }, { id: string }>(DOCUMENT_OFFERS, { id }, actor);
