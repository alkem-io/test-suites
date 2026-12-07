/**
 * Move L2 to L1 — basic: where the space lands and what it keeps (JRN-15, JRN-46, JRN-47, JRN-48).
 *
 * Legacy `moveSpaceL2ToSpaceL1`; on Phoenix one `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH). Here: a sub-subspace moves under a subspace of another top-level space and stays a sub-subspace.
 * The cases are in move.suites.ts (`describeMoveBasics`), the fixture in move.support.ts.
 */
import { describeMoveBasics } from './move.suites';

describeMoveBasics('Move L2 to L1 - basic', 'L2-to-L1');
