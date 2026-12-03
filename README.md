# L'Échiquier Coach — Stockfish + Gemini pour Chess.com

Application web locale pour analyser tes dernières parties **Chess.com**, repérer tes erreurs récurrentes grâce à **Stockfish**, obtenir un coaching personnalisé via l'API **Gemini** et t'entraîner avec des **puzzles tirés de tes propres gaffes**.

## Fonctionnalités principales

- **Import direct Chess.com** : sélectionne tes 5, 10, 20 ou 30 dernières parties avec filtres centrés sur le **Blitz 5 min** et le **Rapide 10 min** (plus couleur, résultat et parties classées).
- **Analyse objective Stockfish** : évaluation coup par coup, courbe d'évaluation, précision par phase (ouverture / milieu / finale), détection des gaffes, gains manqués, erreurs en zeitnot et gaffes impulsives (coups joués trop vite).
- **Coaching IA Gemini** :
  - Bilan global multi-parties adapté automatiquement à ton Elo Chess.com.
  - Top des erreurs récurrentes avec liens directs vers l'échiquier (`Voir coup X →`).
  - Plan d'entraînement concret et conseils sur tes ouvertures et ta gestion du temps.
  - Chat contextuel sur n'importe quelle partie ou position affichée sur l'échiquier.
- **Mes Puzzles** : exercices interactifs générés automatiquement à partir de tes propres erreurs de partie, avec indices progressifs et suivi des réussites.
- **Historique & Progression** : base **SQLite** locale (`data/chess-coach.sqlite`) avec mise en cache des parties déjà analysées et courbes d'évolution dans le temps.

## Prérequis

- **Node.js 20+** (recommandé : Node 22) et **npm**
- Une **clé API Gemini gratuite** (Google AI Studio)

> **Note Stockfish :** L'application embarque **Stockfish 19 WASM** via npm et fonctionne immédiatement après `npm install` sur Windows, macOS et Linux. Si tu as également un binaire `stockfish` natif installé sur ta machine (ex. `brew install stockfish` sur macOS ou `sudo apt install stockfish` sur Linux), l'application le détecte automatiquement pour analyser encore plus vite.

## Installation et lancement

1. **Cloner le dépôt et installer les dépendances :**

```bash
git clone <url-du-depot>
cd chess-coach
npm install
```

2. **Obtenir gratuitement une clé API Gemini :**
   - Rends-toi sur [Google AI Studio](https://aistudio.google.com/apikey).
   - Connecte-toi avec ton compte Google et clique sur **Create API key**.
   - Tu peux ensuite soit :
     - la saisir directement dans l'application via le bouton **Réglages** (recommandé, sauvegardée localement dans SQLite),
     - soit créer un fichier `.env` à partir de `.env.example` :

```bash
cp .env.example .env
# Puis renseigne GEMINI_API_KEY=ta_cle_ici
```

3. **Démarrer l'application :**

```bash
npm run dev
```

Puis ouvre ton navigateur sur **http://localhost:5173**.

## Scripts utiles

- `npm run dev` — Lance le backend Express (port `3001`) et le frontend Vite (port `5173`).
- `npm run build` — Compile le frontend et le serveur pour la production (`npm start`).
- `npm run typecheck` — Vérifie le typage TypeScript client et serveur.
- `npm test` — Exécute la suite de tests automatisés.
