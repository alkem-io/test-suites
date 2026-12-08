/**
 * Move L1 to L2 — pre-existing applications and invitations: pending invitations and applications are dropped; new ones work (JRN-45).
 *
 * Legacy `moveSpaceL1ToSpaceL2`; on Phoenix one `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH). Here: a subspace moves under a subspace of another top-level space and becomes a sub-subspace.
 * The cases are in move.suites.ts (`describeMoveRequests`), the fixture in move.support.ts.
 */
import { describeMoveRequests } from './move.suites';

describeMoveRequests('Move L1 to L2 - pre-existing applications and invitations', 'L1-to-L2');
