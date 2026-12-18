import adapt from '../../lib/netlify.js';
import handler from '../../api/rpc.js';

export default adapt(handler);
export const config = { path: '/api/rpc' };
