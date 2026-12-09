// Local development / self-hosted production launcher.
// On Vercel, use api/index.ts instead — this file is never bundled there.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp } from './src/server-app.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function main() {
  const app = createApp();

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const host = process.env.STUDIO_LOCAL === '1' && !IS_PROD ? '127.0.0.1' : '0.0.0.0';
  app.listen(PORT, host, () => {
    const hasDist = fs.existsSync(path.resolve(__dirname, 'dist'));
    console.log(`Soraia server listening on http://${host}:${PORT} (${IS_PROD ? 'prod' : 'dev'}, dist=${hasDist})`);
  });
}

main();
