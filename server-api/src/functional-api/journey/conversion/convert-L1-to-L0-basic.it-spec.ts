/**
 * Convert L1 to L0: a subspace is promoted to a top-level space: who may, what it keeps, what changes (JRN-35 … JRN-39, JRN-44; FC-D28).
 *
 * On Phoenix every conversion is `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH); a promotion names the
 * platform as the new parent. The cases are in convert.suites.ts (`describePromotion`), the fixture in move.support.ts.
 */
import { describePromotion } from './convert.suites';

describePromotion('Convert L1 to L0');
