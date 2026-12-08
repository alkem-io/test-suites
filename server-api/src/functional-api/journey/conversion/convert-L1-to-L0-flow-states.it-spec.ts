/**
 * Convert L1 to L0 - flow-state carry-over detail: the phases, the current phase and each phase's sidebar survive a promotion (JRN-36; server#6418).
 *
 * On Phoenix every conversion is `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH); a promotion names the
 * platform as the new parent. The cases are in convert.suites.ts (`describePromotionFlowStates`), the fixture in move.support.ts.
 */
import { describePromotionFlowStates } from './convert.suites';

describePromotionFlowStates('Convert L1 to L0 - flow-state carry-over detail');
