// Vercel serves static Vite files separately from this Express function.
import {createApp} from '../src/server-app.ts';
import {apiNotFound,platformErrors} from '../src/server/platform.ts';
const app=createApp();
app.use(apiNotFound);
app.use(platformErrors);
export default app;
