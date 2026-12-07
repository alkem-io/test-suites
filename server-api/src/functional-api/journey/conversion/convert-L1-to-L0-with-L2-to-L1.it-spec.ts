/**
 * Convert L1 to L0 with cascading L2 to L1: the sub-subspace of a promoted subspace becomes its subspace (JRN-35).
 *
 * On Phoenix every conversion is `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH); a promotion names the
 * platform as the new parent. The cases are in convert.suites.ts (`describePromotionCascade`), the fixture in move.support.ts.
 */
import { describePromotionCascade } from './convert.suites';

describePromotionCascade('Convert L1 to L0 with cascading L2 to L1');
