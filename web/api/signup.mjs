import { adapt } from '../lib/vercel.mjs';
import { handleSignup } from '../lib/handlers.mjs';

export default adapt(handleSignup);
