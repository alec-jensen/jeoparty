# Your own Receipts sounds

Receipts plays the recordings in this folder and nothing else: no sound is generated. Put a file here
named after a sound, for example `lobby.mp3`.
`.mp3`, `.ogg`, `.wav` and `.m4a` work. Rebuild (or redeploy) after adding files.
Anything without a file is silent. Music and most effects play on the big screen.

## Music (loops, big screen only)

| File | When it plays |
| --- | --- |
| `round` | Normal rounds: the board, clues and answers |
| `lobby` | Lobby and voting (and the board if there is no `round`) |
| `victory` | After the winners are announced (`lobby` plays there if this is missing) |
| `think` (no file yet) | The matching round (`round` plays there if this is missing) |
| `speed` | Speed round clues |
| `final` | Final wagers and the final clue |

Aim for 30 seconds or more with a clean start and end.

**Several tracks:** number them (`round-1.mp3` … `round-5.mp3`) and they play one after another. This works
for every music name, and numbered effects are picked at random.

Files ending `-full` are uncut originals and are never played.

## Big-screen effects

| File | When it plays | Length to aim for |
| --- | --- | --- |
| `join` | A player joins | 0.3 s |
| `lock` | Someone locks in an answer | 0.2 s |
| `act` | A new round is introduced | 1.5 s |
| `deal` | The board appears | 0.5 s |
| `print` | A story is printed on screen | 0.6 s |
| `airhorn` | A special (double) clue | 1.2 s |
| `whoosh` | Matching round and wagers begin | 0.5 s |
| `drumroll` | Suspense before an answer | 2.2 s |
| `reveal` | The answer is revealed | 1.5 s |
| `applause` | Someone got it right; voting; the end | 2.5 s |
| `wrong` | Nobody got it right | 0.8 s |
| `tick` | Each of the last 5 seconds of a clue | 0.4 s |
| `alarm` | A clue runs out of time | 1.5 s |
| `fanfare` | Final standings | 3 s |
| `doubledown` | "BUT, Riley decided to double down" | 1–2 s |
| `riser` | Builds up to the answer after a double down. It should peak 6.9 s in: that is lined up with the answer | 7 s + tail |
| `fooled` | Nobody guessed it (`wrong` plays if this is missing) | 1–2 s |
| `streak` | Someone has got three or more right in a row | 1 s |
| `perfect` (no file yet) | Someone matched a whole Pin-Up set | 1–2 s |
| `award` (no file yet) | The trophies at the end | 1 s |
| `firework-scream` | A firework going up | 1.6 s |
| `firework-single` and `firework-crackle` | It bursting: both at once | 1 s |

## Phone effects

| File | When it plays | Length to aim for |
| --- | --- | --- |
| `tap` | Any button press | 0.05 s |
| `select` | Choosing an option, copying a link, starring | 0.15 s |
| `flip` | A clue or a new story prompt arrives | 0.15 s |
| `yourturn` | It is your pick | 0.5 s |
| `lock` | Locking in an answer (same file as above) | 0.2 s |
| `coins` | Doubling down, betting, voting | 0.5 s |
| `correct` | You were right | 0.6 s |
| `wrong` | You were wrong (same file as above) | 0.8 s |
| `stamp` | A story is filed, or a result lands | 0.4 s |
