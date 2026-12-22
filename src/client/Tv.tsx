// The big screen: read-only, safe to screen-share. It never learns a secret early.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { View } from '../shared/types.ts';
import { money, useCountdown, useRoom } from './lib.ts';
import { unlockAudio, useGameSounds, useTicks } from './sound.ts';
import { Avatar, Awards, Board, byId, Logo, Notice, Photo, Reactions, Reveal, Scoreboard, TimerBar, useSuspense } from './ui.tsx';

const TRACKS = 6;

/** Quiet background music on the board and in the lobby. */
function useMusic(view: View | null, on: boolean) {
  const player = useRef<HTMLAudioElement | null>(null);
  const wanted = on && !!view && !view.paused && (view.phase === 'lobby' || view.phase === 'board');
  useEffect(() => {
    if (!player.current) {
      if (!wanted) return;
      const el = new Audio();
      el.volume = 0.18;
      const next = () => { el.src = `/sounds/bg_music/${1 + Math.floor(Math.random() * TRACKS)}.mp3`; };
      next();
      el.onended = () => { next(); void el.play(); };
      player.current = el;
    }
    if (wanted) void player.current.play().catch(() => {});
    else player.current.pause();
  }, [wanted]);
  useEffect(() => () => player.current?.pause(), []);
}

function Stage({ view, skew, revealed }: { view: View; skew: number; revealed: boolean }) {
  const clue = view.clue;
  const picker = byId(view, view.pickerId);
  const timer = <TimerBar deadline={view.deadline} duration={view.duration} skew={skew} paused={view.paused} />;
  switch (view.phase) {
    case 'lobby': {
      const link = `${location.origin}/p/${view.code}`;
      return (
        <div class="tv-lobby">
          <img class="qr" src={`/qr.svg?text=${encodeURIComponent(link)}`} alt={`QR code for ${link}`} />
          <div>
            <div class="eyebrow">Scan or visit</div>
            <div class="tv-link">{link.replace(/^https?:\/\//, '')}</div>
            <div class="code">{view.code}</div>
            {view.mode === 'story' && <h2>{view.storyTotal} secrets collected 🤫</h2>}
            <div class="tv-roster">
              {view.players.map((p) => (
                <div key={p.id} class="pop">
                  <Avatar player={p} size={64} />
                  <b>{p.name}</b>
                </div>
              ))}
            </div>
          </div>
        </div>
      );
    }
    case 'board':
      return (
        <>
          <h2 class="center">
            {view.board && view.board.totalRounds > 1 && `Round ${view.board.round + 1} · `}
            {picker?.name} picks
          </h2>
          {view.board && <Board board={view.board} />}
        </>
      );
    case 'wager':
      return <div class="tv-hero"><h1>Daily Double!</h1><h2>{byId(view, clue?.wagerPlayerId)?.name} is wagering…</h2></div>;
    case 'final_wager':
      return <div class="tv-hero"><div class="eyebrow">Final Jeoparty</div><h1>{view.final?.category}</h1><h2>Place your bets</h2>{timer}</div>;
    case 'clue':
    case 'judging':
    case 'final_clue':
    case 'final_judging': {
      if (!clue) return null;
      const done = view.final?.doneIds ?? clue.answeredIds;
      return (
        <div class="tv-clue">
          <div class="eyebrow">{clue.category} · {money(clue.value)}{clue.special && view.mode === 'story' && ' · ⚡ DOUBLE TROUBLE'}</div>
          <p class="clue-text">{clue.text}</p>
          <Photo name={clue.photo} />
          {view.mode === 'story' && <h2>Who did this?</h2>}
          {clue.buzzWinnerId && <div class="buzz-banner">{byId(view, clue.buzzWinnerId)?.name}!</div>}
          {view.phase === 'final_judging' && <h2>Judging…</h2>}
          {timer}
          {view.mode === 'story' && (
            <div class="tv-ready">
              {view.players.map((p) => (
                <div key={p.id} class={done.includes(p.id) ? 'in' : ''}><Avatar player={p} size={48} /><span>{p.name}</span></div>
              ))}
            </div>
          )}
        </div>
      );
    }
    case 'reveal':
    case 'final_reveal':
      return <Reveal view={view} revealed={revealed} />;
    case 'round_break':
      return <div class="tv-hero"><h1>{view.board && view.board.round + 1 < view.board.totalRounds ? 'Round over!' : 'Final Jeoparty next'}</h1></div>;
    case 'over':
      return <Awards view={view} />;
  }
}

export function Tv({ code }: { code: string }) {
  const room = useRoom(code, null);
  const [sound, setSound] = useState(false);
  const { view } = room;
  const revealed = useSuspense(view?.result ?? null, sound);
  useGameSounds(view, sound);
  useMusic(view, sound);
  const left = useCountdown(view?.deadline ?? null, room.skew);
  useTicks(left, sound);

  if (room.gone) return <main class="page"><Notice title="Game not found"><a href="/">Home</a></Notice></main>;
  if (!view) return <main class="page"><Notice title="Connecting…" /></main>;
  const side = !['lobby', 'over'].includes(view.phase);

  return (
    <main class={side ? 'tv with-side' : 'tv'}>
      <header>
        <Logo small />
        <span class="grow" />
        {side && <span class="muted">Join: {location.host}/p/{view.code}</span>}
        <button onClick={() => { unlockAudio(); setSound(!sound); }}>{sound ? '🔊 Sound on' : '🔇 Turn on sound'}</button>
        <button onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())}>⛶</button>
      </header>
      <section class="stage"><Stage view={view} skew={room.skew} revealed={revealed} /></section>
      {side && <aside><Scoreboard view={view} hide={revealed ? null : view.result} limit={12} /></aside>}
      <Reactions reactions={room.reactions} />
    </main>
  );
}
