/**
 * Convert L1 to L0 - applications and invitations: pending invitations and applications are dropped by a promotion (JRN-37; server#5069, #6035).
 *
 * On Phoenix every conversion is `moveSpace(id, parent, …)` (FC-SPACE-MOVE-ANY-DEPTH); a promotion names the
 * platform as the new parent. The cases are in convert.suites.ts (`describePromotionRequests`), the fixture in move.support.ts.
 */
import { describePromotionRequests } from './convert.suites';

describePromotionRequests('Convert L1 to L0 - applications and invitations');
