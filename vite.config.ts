import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function chesscomPreviewProxyPlugin(): Plugin {
  return {
    name: 'chesscom-preview-proxy',
    configurePreviewServer(server) {
      server.middlewares.use('/api/chesscom', (req, res) => {
        const handlerUrl = pathToFileURL(
          path.resolve(server.config.root, 'api/chesscom.js')
        ).href;
        import(/* @vite-ignore */ handlerUrl)
          .then(({ default: handler }) => handler(req, res))
          .catch((err) => {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                error: err instanceof Error ? err.message : 'Erreur proxy Chess.com',
              })
            );
          });
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const isStandalone = mode === 'vercel' || process.env.VITE_STANDALONE === 'true';
  return {
    plugins: [react(), chesscomPreviewProxyPlugin()],
    define: {
      'import.meta.env.VITE_STANDALONE': JSON.stringify(isStandalone ? 'true' : 'false'),
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'lucide-react',
        'recharts',
        'react-chessboard',
        'chess.js',
        '@google/genai',
      ],
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://localhost:3001',
          changeOrigin: true,
        },
      },
    },
  };
});
