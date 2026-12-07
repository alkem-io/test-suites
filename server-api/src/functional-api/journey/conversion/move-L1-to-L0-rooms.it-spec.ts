/**
 * Move L1 to L0 — rooms and communication: messages and events stay, former members lose the rooms (JRN-46, JRN-53).
 *
 * Legacy `moveSpaceL1ToSpaceL0`; on Phoenix one `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH). Here: a subspace (with its sub-subspace) moves under another top-level space.
 * The cases are in move.suites.ts (`describeMoveRooms`), the fixture in move.support.ts.
 */
import { describeMoveRooms } from './move.suites';

describeMoveRooms('Move L1 to L0 - rooms and communication', 'L1-to-L0');
