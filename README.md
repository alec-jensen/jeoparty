# Jeoparty

A party quiz game about your own friends. Send one link, everyone secretly submits things
that happened to them, then play it out as a game show and guess who did what.

## Play

1. **Create a game** (pick *Who Did That?*) and send the invite link to your friends.
2. **Collect stories** over a few days. Each person adds up to 12, with optional photos.
   Nobody can read anyone else's in the app, the host included.
3. **Start the game** once everyone's ready. Open *Big screen* on a TV or share that tab on a
   call. Everyone plays on their phone. The TV is optional: phones show everything.

Each clue is a story. Everyone guesses who it was:

| | |
|---|---|
| Right guess | the tile's value, plus up to 50% for speed |
| 3+ right in a row | $100 bonus |
| Double down (2 per game) | 2× if right, lose the tile's value if wrong |
| Author | the tile's value × the share of guessers who got it wrong |
| Author's frame job | +25% if their cover vote matches the room's favourite wrong answer |
| Final Jeoparty | wager up to your score (or $1,000 if that's more) before seeing it |

At the end there's a podium, awards, and a recap of every story that was played with the
author revealed. **Play again** puts unplayed stories on the board first.

There is also **Classic trivia**: you write the board as text, host, judge answers, and your
friends buzz in.

## Run it

Needs Node 22 or newer.

```bash
npm install
```

```bash
npm run build
```

```bash
npm start
```

Then open http://localhost:3000.

### Sending the link to friends

`localhost` only works on your computer, so run it somewhere they can reach:

- **A server you own:** `docker compose up -d`, behind HTTPS. This is the best choice for
  collecting stories over several days. Set `HOST_PASSWORD` so only you can create games.
- **Your own computer, for trying it out:** `docker compose --profile tunnel up -d`, then
  `docker compose logs tunnel` prints a public `trycloudflare.com` link. The link changes
  whenever the tunnel restarts, so don't rely on it for a week of collecting.
- **Same Wi-Fi:** share `http://<your-computer's-IP>:3000`.

Settings are environment variables (or a `.env` file): see `.env.example`.

Games and photos live in `data/` (the `data` volume under Docker). Back that up if you care
about the stories. Games untouched for 120 days are deleted. The files are not encrypted, so
whoever runs the server could read them if they went looking.

## Develop

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run check
```

| Path | What's there |
|---|---|
| `src/server/engine.ts` | All game rules |
| `src/server/view.ts` | What each person is allowed to see |
| `src/server/app.ts` | HTTP, uploads, WebSockets |
| `src/client/` | Preact UI for phones and the big screen |

The server owns all state and sends each client a fresh snapshot after every change, so
refreshing or losing signal never loses your place.

## Coming from the old version

Version 2 is a rewrite. Accounts, MariaDB and team mode are gone. To bring old boards into
Classic mode, run `scripts/export-old-boards.mjs` (instructions are at the top of the file).
