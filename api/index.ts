// Vercel serverless entry point: exposes the Express app (all /api/* routes
// unchanged) as a single Vercel Function. Static Vite output in dist/ is
// served by Vercel's CDN; see vercel.json for routing.
import { createApp } from '../src/server-app.ts';

const app = createApp();

// Explicit JSON 404 for unmatched API paths (also makes routing failures
// distinguishable from the SPA fallback in production).
app.use((req, res) => {
  res.status(404).json({ error: 'API route not found', path: req.originalUrl });
});

export default app;
