/**
 * Move L2 to L1 — pre-existing applications and invitations: pending invitations and applications are dropped; new ones work (JRN-45).
 *
 * Legacy `moveSpaceL2ToSpaceL1`; on Phoenix one `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH). Here: a sub-subspace moves under a subspace of another top-level space and stays a sub-subspace.
 * The cases are in move.suites.ts (`describeMoveRequests`), the fixture in move.support.ts.
 */
import { describeMoveRequests } from './move.suites';

describeMoveRequests('Move L2 to L1 - pre-existing applications and invitations', 'L2-to-L1');
