/**
 * The code a missing entity and a refused one both reach the caller with. Phoenix: NOT_FOUND (FC-D36 — a signed-in
 * viewer of a hidden target sees not-found instead of not-authorized; legacy answered FORBIDDEN_POLICY).
 */
export const NEUTRAL_ERROR_CODE = 'NOT_FOUND';

/** The one generic text that code carries, word for word (Phoenix ErrorPresenter: `domain.ErrNotFound`). */
export const NEUTRAL_ERROR_MESSAGE = 'not found';

/** Phoenix's fixed message per error code (internal/adapter/graphql/errors.go ErrorPresenter). */
export const GENERIC_MESSAGES: Record<string, string> = {
  NOT_FOUND: 'not found',
  FORBIDDEN: 'forbidden',
  CONFLICT: 'conflict',
  VALIDATION: 'invalid',
  UNAVAILABLE: 'unavailable',
  INTERNAL: 'internal error',
};
