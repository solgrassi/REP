# REP

REP is a mobile-first, installable workout tracker built as a local-first Progressive Web App. It is designed to record strength training and make training data available on the device, including when the network is unavailable.

The project is being developed as a portfolio application with an emphasis on clear boundaries between the user interface, domain logic, and persistence.

## Project status

The current branch contains the initial application scaffold:

- A responsive Vue landing screen.
- Persistent light and dark themes that follow the operating system until the user selects a preference.
- TypeScript domain models with UUIDs and audit and synchronization metadata.
- Pure functions for training volume, estimated one-rep max, exercise progress, and personal records.
- A `WorkoutRepository` contract and an IndexedDB implementation with versioned object stores and query indexes.
- Routine templates supporting standalone single-day routines and ordered routine groups, with consecutive ordering, multi-block plain-text import, in-memory search, and soft deletion.
- Today's workout session logging from any routine with per-set loads/reps, bulk set actions, and atomic persistence.
- Resumable session drafts persisted through the repository, a fifteen-day session history, and optional per-set drop-set markers excluded from base strength metrics.
- Scoped sports analytics covering weekly consistency, routine/group weekly volume, exercise and routine frequency, skipped planned exercises, per-exercise progression, Epley/Brzycki 1RM estimates, and personal records.
- Input validation helpers and versioned JSON backup parsing and import/export functions.
- Automated unit test suite using Node's built-in test runner (`npm test`).
- Vite PWA configuration for an installable shell and static asset caching.

Backup controls in the UI and optional encrypted storage are not implemented yet. Persistent browser storage is available as an explicit repository request; the browser may decline that request.

## Technology

- Vue 3 and TypeScript
- Vite
- IndexedDB for local persistence
- `vite-plugin-pwa` for the web app manifest and service worker
- CSS without a component framework

## Getting started

Requirements: Node.js and npm.

```sh
npm install
npm run dev
```

Vite prints a local development URL after the server starts. To create and preview a production build:

```sh
npm run build
npm run preview
```

Run the TypeScript check separately with:

```sh
npm run typecheck
npm test
```

The PWA can be installed from a compatible browser when served from `localhost` or a secure HTTPS origin. Its service worker precaches the application shell and configured static assets for offline loading after the first successful visit.

## Deployment

The public app is available at [solgrassi.github.io/REP](https://solgrassi.github.io/REP/). GitHub Pages deployment is configured through `.github/workflows/deploy.yml`. The workflow builds the app for the repository path (`/REP/`) and publishes it when changes reach the `main` branch. GitHub Pages serves the public site over HTTPS without a server process running on a personal computer. GitHub Free Pages hosting requires a public repository.

## Data and privacy

Workout data is stored in the browser's IndexedDB database named `rep-workouts`. There is no server, account, or remote database in this phase. Data belongs to the browser profile and device where it was created. Use the JSON backup functions to move or restore data; importing a backup replaces the contents of the local workout stores.

The repository requests persistent storage through the Storage API when asked, but support and approval depend on the browser. A successful request does not replace keeping a separate backup.

The app uses framework text interpolation rather than inserting user-provided HTML. The HTML entry point defines a Content Security Policy, and input helpers normalize text and validate numeric values. Optional PBKDF2 and AES-GCM encryption is a future capability and is not currently enabled; local data is not encrypted by this scaffold.

## Architecture

The UI and application services should depend on the `WorkoutRepository` interface rather than directly accessing IndexedDB. `IndexedDbWorkoutRepository` is the current implementation. This boundary is intended to allow a future API-backed or hybrid repository without coupling domain rules to a particular persistence technology.

### Source layout

```text
src/
  domain/       Entity types and pure training statistics
  security/     Input normalization and value validation
  storage/      Repository contract, IndexedDB, and JSON backups
  services/     Application use cases for routines, sessions, and statistics
  components/   Reusable interface components
  views/        Application screens
```

The main domain entities are routine groups, routines, exercises, routine exercises, workout sessions, session exercises, and set entries. Each includes a client-generated UUID and `createdAt`, `updatedAt`, `deletedAt`, and `syncStatus` metadata. Routines can belong to a group or remain standalone, with consecutive `orderNumber` values scoped per group or standalone list. Set entries also store the exercise ID and session start time to support indexed history and progress queries. Resumable drafts use a separate local auxiliary store and are excluded from completed-session analytics and backups.

The IndexedDB schema is versioned. Add future schema changes through an `onupgradeneeded` migration and increment `DATABASE_VERSION`; do not change an already released schema in place.

## Backups

The backup module exports all synchronized workout stores to a JSON object with the format identifier `rep-backup` and version `4`. It accepts version `1`, `2`, and `3` backups by upgrading legacy routines and training days into standalone routines or routine groups. Import validates the structure, identifiers, timestamps, text lengths, numeric ranges, and relationships before writing data. Files larger than 20 MB are rejected. The current implementation provides programmatic functions; a user-facing download and file-selection flow remains to be added.

## License

This project is distributed under the MIT License. See [LICENSE](LICENSE).
