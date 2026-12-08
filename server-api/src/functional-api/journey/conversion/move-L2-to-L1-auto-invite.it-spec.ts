/**
 * Move L2 to L1 — auto-invite: former members who are in the target top-level space are invited back (JRN-45, JRN-52).
 *
 * Legacy `moveSpaceL2ToSpaceL1`; on Phoenix one `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH). Here: a sub-subspace moves under a subspace of another top-level space and stays a sub-subspace.
 * The cases are in move.suites.ts (`describeMoveAutoInvite`), the fixture in move.support.ts.
 */
import { describeMoveAutoInvite } from './move.suites';

describeMoveAutoInvite('Move L2 to L1 - auto-invite', 'L2-to-L1');
