import { adapt } from '../lib/vercel.mjs';
import { handleUnsubscribe } from '../lib/handlers.mjs';

export default adapt(handleUnsubscribe);
