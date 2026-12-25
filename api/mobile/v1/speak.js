import handler from '../../../services/speak.js';
import { withMobileAccess } from '../../../lib/mobile/access.js';
export default withMobileAccess(handler);
