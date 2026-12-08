import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const stockfishPkgPath = require.resolve('stockfish/package.json');
const stockfishBinDir = path.join(path.dirname(stockfishPkgPath), 'bin');
const outDir = path.resolve(process.cwd(), 'public', 'stockfish');

fs.mkdirSync(outDir, { recursive: true });

for (const filename of ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm']) {
  const src = path.join(stockfishBinDir, filename);
  const dst = path.join(outDir, filename);
  if (!fs.existsSync(src)) {
    throw new Error(`Fichier Stockfish manquant: ${src}`);
  }
  const srcStat = fs.statSync(src);
  if (fs.existsSync(dst)) {
    const dstStat = fs.statSync(dst);
    if (dstStat.size === srcStat.size) {
      continue;
    }
  }
  fs.copyFileSync(src, dst);
  console.log(`[copy-stockfish] Copié ${filename} -> public/stockfish/${filename}`);
}
