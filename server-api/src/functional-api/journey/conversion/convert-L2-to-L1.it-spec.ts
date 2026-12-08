/**
 * Convert L2 to L1: a sub-subspace moves up inside its own top-level space and keeps its community (JRN-40).
 *
 * On Phoenix every conversion is `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH); a promotion names the
 * platform as the new parent. The cases are in convert.suites.ts (`describeSubSubspaceUp`), the fixture in move.support.ts.
 */
import { describeSubSubspaceUp } from './convert.suites';

describeSubSubspaceUp('Convert L2 to L1');
