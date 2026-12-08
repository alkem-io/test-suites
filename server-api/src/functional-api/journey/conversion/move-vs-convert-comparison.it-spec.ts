/**
 * Same-L0 vs Cross-L0 demotion comparison: inside one top-level space the admins stay (JRN-41); across top-level spaces everyone is removed (JRN-45).
 *
 * On Phoenix every conversion is `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH); a promotion names the
 * platform as the new parent. The cases are in convert.suites.ts (`describeDemotionComparison`), the fixture in move.support.ts.
 */
import { describeDemotionComparison } from './convert.suites';

describeDemotionComparison('Same-L0 vs Cross-L0 demotion comparison');
