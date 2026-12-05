# Échiquier Coach — Ton coach Chess.com personnalisé (Stockfish + Gemini)

Application web locale (interface sombre style Chess.com) pour analyser tes dernières parties **Chess.com**, repérer tes erreurs récurrentes grâce à **Stockfish**, recevoir des explications claires adaptées aux débutants via **Gemini** et rejouer tes propres gaffes sous forme d'exercices.

## Fonctionnalités principales

- **Mon Coach** : lance l'analyse de tes 5, 10 ou 20 dernières parties Chess.com (cadences 5 & 10 min présélectionnées) puis obtiens un bilan simple avec tes problèmes principaux et un plan concret pour progresser.
- **Revoir mes erreurs (revue guidée)** : l'échiquier s'ouvre directement sur tes vraies erreurs avec l'explication du Coach, un bouton **« Voir le meilleur coup »**, la navigation guidée **« Erreur suivante → »** et 4 questions toutes prêtes en 1 clic.
- **S'entraîner** : rejoue tes propres erreurs de partie comme des puzzles avec indices progressifs et suis ton évolution dans **Ma progression** (base **SQLite** locale `data/chess-coach.sqlite`).

## Prérequis

- **Node.js 20+** (recommandé : Node 22) et **npm**
- Une **clé API Gemini gratuite** (Google AI Studio)

> **Note Stockfish :** L'application embarque **Stockfish 19 WASM** via npm et fonctionne immédiatement après `npm install` sur Windows, macOS et Linux. Si un binaire `stockfish` natif est installé sur ta machine, l'application le détecte automatiquement.

## Installation et lancement

1. **Cloner le dépôt et installer les dépendances :**

```bash
git clone https://github.com/Choukamo/chess-coach.git
cd chess-coach
npm install
```

2. **Obtenir gratuitement une clé API Gemini :**
   - Rends-toi sur [Google AI Studio](https://aistudio.google.com/apikey).
   - Connecte-toi avec ton compte Google et clique sur **Create API key**.
   - Clique sur **Réglages** dans l'application pour coller ta clé (ou copie `.env.example` vers `.env`).

3. **Démarrer l'application :**

```bash
npm run dev
```

Puis ouvre **http://localhost:5173** dans ton navigateur.

> **Astuce WSL2 / Windows :** Si ton dossier est stocké dans `/mnt/c/...` sous WSL2, `npm run dev` peut mettre quelques secondes au premier chargement. Pour un chargement instantané à chaque ouverture, lance plutôt :
> ```bash
> npm run build && npm start
> ```
> puis ouvre **http://localhost:3001**.

## Scripts utiles

- `npm run dev` — Lance l'API Express (`3001`) et Vite (`5173`) en développement.
- `npm run build` — Compile le frontend et le serveur pour un démarrage instantané (`npm start` sur le port `3001`).
- `npm run typecheck` — Vérifie le typage TypeScript client et serveur.
- `npm test` — Exécute la suite de tests automatisés.
