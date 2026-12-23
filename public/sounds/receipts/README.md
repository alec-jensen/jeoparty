# Your own Receipts sounds

Put a file here named after a sound, for example `lobby.mp3`, and it replaces the built-in one.
`.mp3`, `.ogg`, `.wav` and `.m4a` work. Rebuild (or redeploy) after adding files.
Anything you don't add keeps the built-in sound. Music and most effects play on the big screen.

## Music (loops, big screen; `lobby` also plays on the Receipts homepage)

| File | When it plays | Built-in |
| --- | --- | --- |
| `round` | Normal rounds: the board, clues and answers | `bg_music` on the board, synth loop on clues |
| `lobby` | Receipts homepage, lobby, voting, final standings (and the board if there is no `round`) | Random track from `bg_music` |
| `think` | The matching round (and clues if there is no `round`) | Synth loop, 96 bpm |
| `speed` | Speed round clues | Fast synth loop, 156 bpm |
| `final` | Final wagers and the final clue | Slow tense synth loop with heartbeat |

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

## Phone effects

| File | When it plays | Length to aim for |
| --- | --- | --- |
| `tap` | Any button press | 0.05 s |
| `select` | Choosing an option, copying a link, starring | 0.15 s |
| `flip` | A clue or a new story prompt arrives | 0.15 s |
| `yourturn` | It is your pick | 0.5 s |
| `lock` | Locking in an answer (same file as above) | 0.2 s |
| `coins` | Going all in, betting, voting | 0.5 s |
| `correct` | You were right | 0.6 s |
| `wrong` | You were wrong (same file as above) | 0.8 s |
| `stamp` | A story is filed, or a result lands | 0.4 s |

## Parts of built-in sounds

`cymbal` and `heartbeat` are only used inside the built-in `reveal` and `final`; replacing those covers them.
