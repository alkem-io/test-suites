/**
 * Convert L1 to L0 - URL resolution: the URLs follow the promotion and the old ones stop answering (JRN-35).
 *
 * On Phoenix every conversion is `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH); a promotion names the
 * platform as the new parent. The cases are in convert.suites.ts (`describePromotionUrls`), the fixture in move.support.ts.
 */
import { describePromotionUrls } from './convert.suites';

describePromotionUrls('Convert L1 to L0 - URL resolution');
