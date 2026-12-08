/**
 * Move L1 to L0 — basic: where the space lands and what it keeps (JRN-15, JRN-46, JRN-47, JRN-48).
 *
 * Legacy `moveSpaceL1ToSpaceL0`; on Phoenix one `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH). Here: a subspace (with its sub-subspace) moves under another top-level space.
 * The cases are in move.suites.ts (`describeMoveBasics`), the fixture in move.support.ts.
 */
import { describeMoveBasics } from './move.suites';

describeMoveBasics('Move L1 to L0 - basic', 'L1-to-L0');
