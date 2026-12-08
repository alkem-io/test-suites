/**
 * Move L1 to L0 — auto-invite: former members who are in the target top-level space are invited back (JRN-45, JRN-52).
 *
 * Legacy `moveSpaceL1ToSpaceL0`; on Phoenix one `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH). Here: a subspace (with its sub-subspace) moves under another top-level space.
 * The cases are in move.suites.ts (`describeMoveAutoInvite`), the fixture in move.support.ts.
 */
import { describeMoveAutoInvite } from './move.suites';

describeMoveAutoInvite('Move L1 to L0 - auto-invite', 'L1-to-L0');
