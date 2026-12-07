/**
 * Move L1 to L2 — auto-invite: former members who are in the target top-level space are invited back (JRN-45, JRN-52).
 *
 * Legacy `moveSpaceL1ToSpaceL2`; on Phoenix one `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH). Here: a subspace moves under a subspace of another top-level space and becomes a sub-subspace.
 * The cases are in move.suites.ts (`describeMoveAutoInvite`), the fixture in move.support.ts.
 */
import { describeMoveAutoInvite } from './move.suites';

describeMoveAutoInvite('Move L1 to L2 - auto-invite', 'L1-to-L2');
