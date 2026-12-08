/**
 * Move L1 to L2 — authorization: only the Platform Resource Admin may move; access follows the new parents (JRN-44, JRN-49, JRN-50, JRN-51).
 *
 * Legacy `moveSpaceL1ToSpaceL2`; on Phoenix one `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH). Here: a subspace moves under a subspace of another top-level space and becomes a sub-subspace.
 * The cases are in move.suites.ts (`describeMoveAuthorization`), the fixture in move.support.ts.
 */
import { describeMoveAuthorization } from './move.suites';

describeMoveAuthorization('Move L1 to L2 - authorization', 'L1-to-L2');
