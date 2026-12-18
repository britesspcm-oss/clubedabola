import { Redis } from '@upstash/redis';
import store from '../../lib/store.js';
import adapt from '../../lib/netlify.js';
import handler from '../../api/rpc.js';

store.useRedis(Redis);
export default adapt(handler);
export const config = { path: '/api/rpc' };
