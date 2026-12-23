# jeoparty

Self-hostable Jackbox-meets-Jeopardy built with Astro SSR + WebSockets + MariaDB.

## Env

```bash
DATABASE_URL=mysql://user:pass@localhost:3306/jeoparty
JWT_SECRET=changeme
PORT=3000
```

## Run

```bash
npm install
npm run dev
npm run build
npm run start
```

Receipts is served by `npm run start` (after `npm run build`), not by `npm run dev`.

To try Receipts without setting anything up, run `npm run playtest`. It uses its own SQLite
database under `data/`, makes a show full of players and stories (or brings back the last one), has
bots play everyone else, and prints the link for your seat.

## Deploy (Docker)

Secrets live in `.env` next to `docker-compose.yml`; see `.env.example`. The app is published on
`100.100.39.151:3001`.

Upgrading an install that used the old `docker-compose.yml`:

1. `cp .env.example .env`. Keep the two database passwords as they are (MariaDB ignores new ones for
   existing data), set `JWT_SECRET`, and copy over anything you had edited in the old compose file
   (`PUBLIC_ORIGIN`, `DISABLE_REGISTRATION`).
2. If you had edited `docker-compose.yml`, run `git checkout -- docker-compose.yml`.
3. `git pull`, then `./deploy.sh latest` (deploys the newest git tag).

Run it from the same folder as before: Docker names the database volume after the folder.

`deploy.sh` asks before interrupting a game, backs up the database and Receipts data to `backups/`,
and prints rollback steps if the new version does not come up.

## Receipts mode

A second game mode, started from the dashboard by a logged-in host: friends join a link, submit
stories about their semester, and then play a game show guessing who did what. Set one up days ahead:
the lobby shows who is done, and the show stays on the Receipts page, played or not, until its host
deletes it. It runs under
`/receipts` and keeps its stories and photos in `data/receipts` (the `receipts_data` volume under
Docker), not in the database.

## Core routes

- `/` host auth
- `/dashboard` board list and game launch
- `/boards/new`, `/boards/[id]` board editor
- `/game/[id]` host controls
- `/game/[id]/play` mobile player app
