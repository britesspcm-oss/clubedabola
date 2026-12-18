import adapt from '../../lib/netlify.js';
import handler from '../../api/photo.js';

export default adapt(handler);
export const config = { path: '/api/photo' };
