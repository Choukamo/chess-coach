import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { initDatabase } from './db/database.js';
import { apiRouter } from './routes/api.js';
import { getSharedStockfish } from './services/stockfish.js';

const PORT = Number(process.env.PORT) || 3001;

async function bootstrap() {
  await initDatabase();

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.use('/api', apiRouter);

  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, () => {
    console.log(`[chess-coach] Serveur API démarré sur http://localhost:${PORT}`);
  });

  const shutdown = () => {
    getSharedStockfish().dispose();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('[chess-coach] Échec du démarrage du serveur:', err);
  process.exit(1);
});
