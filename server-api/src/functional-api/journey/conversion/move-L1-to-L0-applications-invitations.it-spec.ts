/**
 * Move L1 to L0 — pre-existing applications and invitations: pending invitations and applications are dropped; new ones work (JRN-45).
 *
 * Legacy `moveSpaceL1ToSpaceL0`; on Phoenix one `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH). Here: a subspace (with its sub-subspace) moves under another top-level space.
 * The cases are in move.suites.ts (`describeMoveRequests`), the fixture in move.support.ts.
 */
import { describeMoveRequests } from './move.suites';

describeMoveRequests('Move L1 to L0 - pre-existing applications and invitations', 'L1-to-L0');
