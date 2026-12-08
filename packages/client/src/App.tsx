import type { PuzzleOption } from '@split-signal/shared';
import { useState } from 'react';
import { AccountMenu } from './account/AccountMenu';
import { AgeGate } from './account/AgeGate';
import { UpgradeSheet } from './account/UpgradeSheet';
import { useGame } from './game/useGame';
import { useWakeLock } from './game/useWakeLock';
import { Home } from './screens/Home';
import { Lobby } from './screens/Lobby';
import { Match } from './screens/Match';
import { SoundPrompt } from './screens/SoundPrompt';
import { VoiceStatus } from './screens/VoiceStatus';

export function App() {
  const { state, voice, recording, micLevel, actions } = useGame();
  const { session, room, match } = state;
  const inRoom = session && room;
  // Voice runs in the lobby too, so keep the screen on for as long as you're in a room.
  useWakeLock(Boolean(inRoom));
  const nameOf = (id: string) => room?.players.find((p) => p.id === id)?.name ?? 'someone';
  // The sheet is open (with the pack a locked puzzle needs, when opened from one).
  const [upgrading, setUpgrading] = useState<{ wanted?: PuzzleOption['pack'] } | null>(null);
  const openUpgrade = (wanted?: PuzzleOption['pack']) => {
    actions.track('upgrade.opened');
    setUpgrading(wanted ? { wanted } : {});
  };

  return (
    <div className="app">
      <header className="topbar">
        <h1>Split Signal</h1>
        {room && <span className="badge">Room {room.code}</span>}
        {inRoom && (
          <VoiceStatus
            voice={voice}
            nameOf={nameOf}
            onMute={actions.setMuted}
            onEnableMic={actions.enableMic}
          />
        )}
        <span className="topbar-end">
          <AccountMenu account={state.account} actions={actions} onUpgrade={() => openUpgrade()} />
          <span className={`conn conn-${state.connection}`}>{state.connection}</span>
        </span>
      </header>

      <main className="main">
        {inRoom && <SoundPrompt />}
        {!inRoom && (
          <Home actions={actions} account={state.account} connected={state.connection === 'open'} />
        )}
        {inRoom && room.status === 'lobby' && (
          <Lobby
            room={room}
            meId={session.playerId}
            actions={actions}
            paywall={state.account.paywall}
            onUpgrade={openUpgrade}
          />
        )}
        {inRoom && room.status !== 'lobby' && match && (
          <Match
            match={match}
            puzzleView={state.puzzleView}
            role={state.role}
            assets={state.assets}
            micLevel={micLevel}
            reveal={state.reveal}
            account={state.account}
            signals={state.signals}
            clips={state.clips}
            comms={state.comms}
            recording={recording}
            meId={session.playerId}
            isHost={room.hostId === session.playerId}
            actions={actions}
          />
        )}
      </main>

      {state.account.needsAge && (
        <AgeGate onConfirm={actions.confirmAge} onCancel={actions.cancelAge} />
      )}
      {upgrading && (
        <UpgradeSheet
          account={state.account}
          actions={actions}
          wanted={upgrading.wanted}
          onClose={() => setUpgrading(null)}
        />
      )}

      {state.notice && (
        <div className="notice" role="status">
          {state.notice.text}
        </div>
      )}
    </div>
  );
}
