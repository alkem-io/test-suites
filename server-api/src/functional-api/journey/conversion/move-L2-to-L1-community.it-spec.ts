/**
 * Move L2 to L1 — community roles cleared: every role on the space, and below it, is removed (JRN-45).
 *
 * Legacy `moveSpaceL2ToSpaceL1`; on Phoenix one `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH). Here: a sub-subspace moves under a subspace of another top-level space and stays a sub-subspace.
 * The cases are in move.suites.ts (`describeMoveCommunity`), the fixture in move.support.ts.
 */
import { describeMoveCommunity } from './move.suites';

describeMoveCommunity('Move L2 to L1 - community roles cleared', 'L2-to-L1');
