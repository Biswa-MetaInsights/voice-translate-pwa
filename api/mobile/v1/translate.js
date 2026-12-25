import handler from '../../../services/translate.js';
import { withMobileAccess } from '../../../lib/mobile/access.js';
export default withMobileAccess(handler);
