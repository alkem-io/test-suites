/**
 * Move L1 to L2 — rooms and communication: messages and events stay, former members lose the rooms (JRN-46, JRN-53).
 *
 * Legacy `moveSpaceL1ToSpaceL2`; on Phoenix one `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH). Here: a subspace moves under a subspace of another top-level space and becomes a sub-subspace.
 * The cases are in move.suites.ts (`describeMoveRooms`), the fixture in move.support.ts.
 */
import { describeMoveRooms } from './move.suites';

describeMoveRooms('Move L1 to L2 - rooms and communication', 'L1-to-L2');
