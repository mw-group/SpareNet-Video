import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Runs the API inside this development server at /api/, with its data in ../.data/video.db.
 * The server code is loaded by Node itself, not bundled, so it stays exactly what production runs.
 */
function localApi(): Plugin {
  return {
    name: 'local-api',
    async configureServer(server) {
      const { devApi } = await import(/* @vite-ignore */ pathToFileURL(resolve(here, '..', 'server', 'dev.ts')).href);
      const api = await devApi();
      server.middlewares.use('/api', (req, res) => { void api(req, res, '/api' + (req.url ?? '/')); });
    },
  };
}

export default defineConfig({ plugins: [react(), tailwindcss(), localApi()] });
