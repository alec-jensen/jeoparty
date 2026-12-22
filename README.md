# Receipts

*The semester show.* A party game for 3 to 20 friends. Send one link, everyone secretly files
things that happened to them, then play it out as a game show and work out who did what.

(The repository is still called `jeoparty`. This is the game it grew into.)

## Play

1. **Start a show** and send the invite link to your friends.
2. **Collect stories** for as long as you like, with optional photos. A prompt deck helps
   people who think nothing happened to them. Nobody can read anyone else's in the app, the
   host included. Each person can star three they most want to air.
3. **Pick a length** (20, 40, 60 or 90 minutes). The lobby shows the running order, how many
   stories fit, and how many each writer gets. Everyone gets an equal share; the rest wait
   for a rematch.
4. **Start the show.** Open *Big screen* on a TV or share that tab on a call. Everyone plays
   on their phone. The TV is optional: phones show everything.

| Act | What happens |
|---|---|
| The Board | Pick a tile, accuse someone from a lineup of up to six. Faster is richer. |
| Speed Trial | Quick-fire stories, four suspects each. Answers are all revealed afterwards. |
| The Pin-Up | Four stories, four culprits. Pin each one on the right person. |
| The Verdict | Bet on the last story before you see it. |

A vote for story of the night follows, then the podium, trophies and every aired story with
its author unmasked. Short shows or few stories may leave out some acts.

| Scoring | |
|---|---|
| Right guess | the story's value, plus a speed bonus (up to 50% on the board, 100% in Speed Trial) |
| 3+ right in a row | 50 bonus |
| All in (3 per show, on the board) | 2× if right, lose the value if wrong |
| Author | the value × the share of guessers who got it wrong |
| Author's frame job | +25% if their cover vote matches the room's favourite wrong answer |
| Pin-Up | 200 per match, +200 for a clean sweep |
| The Verdict | win or lose your bet (up to your score, or 500 if that's more) |
| Story of the night | 500 to its author |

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
  collecting stories over several days. Set `HOST_PASSWORD` so only you can create shows.
- **Your own computer, for trying it out:** `docker compose --profile tunnel up -d`, then
  `docker compose logs tunnel` prints a public `trycloudflare.com` link. The link changes
  whenever the tunnel restarts, so don't rely on it for a week of collecting.
- **Same Wi-Fi:** share `http://<your-computer's-IP>:3000`.

Settings are environment variables (or a `.env` file): see `.env.example`.

Shows and photos live in `data/` (the `data` volume under Docker). Back that up if you care
about the stories. Shows untouched for 120 days are deleted. The files are not encrypted, so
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
| `src/server/planner.ts` | Which stories air, and in which act |
| `src/server/view.ts` | What each person is allowed to see |
| `src/server/app.ts` | HTTP, uploads, WebSockets |
| `src/client/` | Preact UI for phones and the big screen |
| `src/client/stage3d.ts` | The 3D set |

The server owns all state and sends each client a fresh snapshot after every change, so
refreshing or losing signal never loses your place.

## Coming from the old version

This is a rewrite. Accounts, MariaDB, team mode and the write-your-own trivia board are gone.

## Credits

3D is [three.js](https://threejs.org). Fonts are Anton, Space Grotesk and Space Mono. Sound
effects and in-game loops are synthesized in the browser.
