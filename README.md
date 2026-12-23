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
bots play everyone else, and prints the link for your seat. `npm run playtest:dev` does the same with
live reload: Receipts screens update as you edit, and the server restarts itself. Don't play a real
game on that one: anything touching those files, even a virus scan, can restart it mid-show.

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

A running show pauses by itself while nobody is connected, including across a server restart, and
carries on when somebody is back. Join links and QR codes use `PUBLIC_ORIGIN` when it is set, and
otherwise the address the page was opened on, so don't open the big screen on `localhost` without it.

The big screen (`/receipts/tv/<code>`) opens only for the account that made the show, so sign in on the
computer it runs on. From there the host can pause, move on, skip a story, skip to the next round or
end the show.

Players are aliens, defined in `receipts/shared/aliens.ts` and modelled in `receipts/client/alien-sculpt.ts`.
Phones show pictures of the same models: after changing either file, redraw them with
`node scripts/aliens.mjs` (see the top of that file).

Add `?stats` to the big screen's address to get `stageStats()` in the browser console, which says how
sharp a picture it has settled on for that computer.

## Core routes

- `/` host auth
- `/dashboard` board list and game launch
- `/boards/new`, `/boards/[id]` board editor
- `/game/[id]` host controls
- `/game/[id]/play` mobile player app
