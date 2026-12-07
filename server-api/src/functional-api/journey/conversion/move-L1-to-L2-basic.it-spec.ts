/**
 * Move L1 to L2 — basic: where the space lands and what it keeps (JRN-15, JRN-46, JRN-47, JRN-48).
 *
 * Legacy `moveSpaceL1ToSpaceL2`; on Phoenix one `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH). Here: a subspace moves under a subspace of another top-level space and becomes a sub-subspace.
 * The cases are in move.suites.ts (`describeMoveBasics`), the fixture in move.support.ts.
 */
import { describeMoveBasics } from './move.suites';

describeMoveBasics('Move L1 to L2 - basic', 'L1-to-L2');
