import {
  DEFAULT_SIGNAL_COOLDOWN_MS,
  allowedSignals,
  clipRule,
  describeComms,
  findRule,
  type MatchView,
  type PlayerRole,
  type RoundSummary,
  type TeamRoundResult,
} from '@split-signal/shared';
import { useCallback, useMemo, useState } from 'react';
import { ResultsSave } from '../account/ResultsSave';
import type { AccountState, GameState } from '../game/reducer';
import type { GameActions } from '../game/useGame';
import { PuzzleHost } from '../puzzle/PuzzleHost';
import { formatTime, useCountdown } from '../puzzle/useCountdown';
import { ClipAutoPlayer, ClipBar } from './ClipBar';
import { CommsBanner } from './CommsBanner';
import { SignalBar } from './SignalBar';

interface MatchProps {
  match: NonNullable<GameState['match']>;
  puzzleView: GameState['puzzleView'];
  role: GameState['role'];
  assets: GameState['assets'];
  /** Your mic loudness in dBFS, for voice with reportLevel (null while the mic is off). */
  micLevel: number | null;
  reveal: GameState['reveal'];
  account: AccountState;
  signals: GameState['signals'];
  clips: GameState['clips'];
  comms: GameState['comms'];
  recording: boolean;
  meId: string;
  isHost: boolean;
  actions: GameActions;
}

export function Match({
  match,
  puzzleView,
  role: roleState,
  assets,
  micLevel,
  reveal,
  account,
  signals,
  clips,
  comms: commsState,
  recording,
  meId,
  isHost,
  actions,
}: MatchProps) {
  const { view } = match;
  const [hearing, setHearing] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const running = !view.paused && view.phaseRemainingMs !== null;
  const remainingMs = useCountdown(view.phaseRemainingMs ?? 0, match.receivedAt, running);
  const myTeam = view.teams.find((t) => t.players.some((p) => p.id === meId));
  const role = roleState?.round === view.round ? roleState.value : null;
  const me = myTeam?.players.find((p) => p.id === meId);
  // A puzzle can take time off one team's clock (timePenaltyMs): that team sees the shorter one.
  const penaltyMs = view.phase === 'playing' ? (myTeam?.round.penaltyMs ?? 0) : 0;
  const myRemainingMs = Math.max(0, remainingMs - penaltyMs);
  const timeUp = view.phase === 'playing' && myTeam?.round.timeUp === true;
  const { comms } = view.puzzle.manifest;
  const allowed = useMemo(() => allowedSignals(comms), [comms]);
  const signalProps = useMemo(
    () => ({ allowed, send: actions.signal, incoming: signals }),
    [allowed, actions.signal, signals],
  );
  const clipSpec = clipRule(comms);
  const maxClipSeconds = clipSpec?.maxSeconds ?? null;
  const recordClip = useCallback(() => {
    if (maxClipSeconds !== null) void actions.recordClip(maxClipSeconds);
  }, [actions, maxClipSeconds]);
  const clipProps = useMemo(
    () =>
      maxClipSeconds === null
        ? undefined
        : {
            record: () => actions.recordClip(maxClipSeconds),
            stop: actions.stopClip,
            recording,
            incoming: clips,
          },
    [maxClipSeconds, actions, recording, clips],
  );
  const fadeMs = findRule(comms, 'draw')?.fadeMs ?? null;
  const drawProps = useMemo(
    () =>
      fadeMs === null
        ? undefined
        : { fadeMs, send: actions.draw, subscribe: actions.subscribeDraw },
    [fadeMs, actions],
  );
  // The shell's signal bar is for free-form signals. Clip rules put 'repeat' in the puzzle's own
  // UI, signals the puzzle consumes itself (relay: false) need the puzzle's targeting UI, and some
  // puzzles draw their own signal controls (buttons: 'puzzle').
  const signalsRule = findRule(comms, 'signals');
  const showSignalBar =
    allowed.length > 0 &&
    clipSpec?.type !== 'clips' &&
    signalsRule?.relay !== false &&
    signalsRule?.buttons !== 'puzzle';
  const roundAssets = assets.round === view.round ? assets.files : NO_ASSETS;
  const reportsLevel = findRule(comms, 'voice')?.reportLevel === true;

  return (
    <div className="match">
      <Hud
        view={view}
        remainingMs={myRemainingMs}
        penaltyMs={penaltyMs}
        myTeamId={myTeam?.id}
        onHelp={() => setShowHelp(true)}
      />

      <div className="match-body">
        {view.phase === 'intro' && (
          <Intro
            view={view}
            role={role}
            ready={{
              remainingMs,
              mine: view.ready.includes(meId),
              set: actions.setReady,
              waitingOn: view.teams
                .flatMap((t) => t.players)
                .filter((p) => !view.ready.includes(p.id))
                .map((p) => p.name),
            }}
          />
        )}
        {view.phase === 'countdown' && (
          <div className="countdown">{Math.max(1, Math.ceil(remainingMs / 1000))}</div>
        )}
        {view.phase === 'playing' && role && <RoleStrip role={role} />}
        {view.phase === 'playing' && view.puzzle.manifest.rules && (
          <RulesStrip
            key={view.puzzle.id}
            puzzleId={view.puzzle.id}
            rules={view.puzzle.manifest.rules}
          />
        )}
        {view.phase === 'playing' && myTeam && me && (
          <div className="puzzle">
            {puzzleView ? (
              <PuzzleHost
                key={view.round}
                puzzleId={view.puzzle.id}
                view={puzzleView.value}
                send={actions.act}
                signals={signalProps}
                {...(clipProps ? { clips: clipProps } : {})}
                {...(drawProps ? { draw: drawProps } : {})}
                comms={commsState}
                assets={roundAssets}
                {...(reportsLevel ? { micLevel } : {})}
                timer={{
                  remainingMs: myRemainingMs,
                  totalMs: Math.max(0, (view.phaseTotalMs ?? 0) - penaltyMs),
                }}
                me={me}
                team={{ id: myTeam.id, name: myTeam.name, players: myTeam.players }}
              />
            ) : (
              <p className="muted">Loading…</p>
            )}
            {myTeam.round.solved && (
              <div className="solved-banner">
                {view.puzzle.manifest.winCondition === 'compare' ? 'Done!' : 'Solved!'}{' '}
                {formatResult(
                  myTeam.round,
                  view.puzzle.manifest.winCondition,
                  view.puzzle.manifest.pointsUnit,
                )}
                {view.teams.some((t) => !t.round.solved) && ' · waiting for the other teams'}
              </div>
            )}
            {timeUp && !myTeam.round.solved && (
              <div className="solved-banner time-up">
                Time's up
                {myTeam.round.points !== undefined &&
                  ` · ${formatResult(myTeam.round, 'compare', view.puzzle.manifest.pointsUnit)}`}
                {view.teams.some((t) => !t.round.solved && !t.round.timeUp) &&
                  ' · waiting for the other teams'}
              </div>
            )}
          </div>
        )}
        {view.phase === 'playing' && myTeam && !myTeam.round.solved && !timeUp && (
          <CommsBanner
            spec={comms}
            comms={commsState}
            meId={meId}
            paused={Boolean(view.paused)}
            micLevel={reportsLevel ? micLevel : undefined}
          />
        )}
        {view.phase === 'playing' &&
          myTeam &&
          !myTeam.round.solved &&
          !timeUp &&
          (clipSpec?.type === 'delayed-clips' || clipSpec?.type === 'budget-clips') && (
            <>
              <ClipBar
                rule={clipSpec}
                comms={commsState}
                meId={meId}
                nameOf={(id) => playerName(view, id)}
                recording={recording}
                hearing={hearing}
                onRecord={recordClip}
                onStop={actions.stopClip}
              />
              <ClipAutoPlayer clips={clips} onHearing={setHearing} />
            </>
          )}
        {view.phase === 'playing' && myTeam && !myTeam.round.solved && !timeUp && showSignalBar && (
          <SignalBar
            allowed={allowed}
            cooldownMs={signalsRule?.cooldownMs ?? DEFAULT_SIGNAL_COOLDOWN_MS}
            incoming={signals}
            meId={meId}
            nameOf={(id) => playerName(view, id)}
            onSend={actions.signal}
          />
        )}
        {view.phase === 'scoreboard' && (
          <Scoreboard view={view} round={view.history.at(-1)} remainingMs={remainingMs} />
        )}
        {view.phase === 'scoreboard' && reveal?.round === view.round && myTeam && me && (
          <div className="puzzle reveal">
            <PuzzleHost
              key={`reveal-${view.round}`}
              puzzleId={view.puzzle.id}
              view={reveal.value}
              send={noop}
              signals={NO_SIGNALS}
              comms={commsState}
              assets={roundAssets}
              timer={{ remainingMs: 0, totalMs: view.puzzle.manifest.timeLimitSeconds * 1000 }}
              me={me}
              team={{ id: myTeam.id, name: myTeam.name, players: myTeam.players }}
            />
          </div>
        )}
        {view.phase === 'finished' && (
          <Results view={view} isHost={isHost} actions={actions} account={account} />
        )}
      </div>

      {showHelp && view.phase !== 'finished' && (
        <div className="overlay help-overlay" onClick={() => setShowHelp(false)}>
          <div onClick={(e) => e.stopPropagation()}>
            <Intro view={view} role={role} onClose={() => setShowHelp(false)} />
          </div>
        </div>
      )}

      {view.paused && view.phase !== 'finished' && (
        <div className="overlay">
          <div className="card overlay-card">
            <h3>Paused</h3>
            <p>
              Waiting for {view.paused.waitingFor.map((id) => playerName(view, id)).join(', ')} to
              reconnect…
            </p>
            <button className="danger" onClick={actions.surrender}>
              Surrender match
            </button>
            <p className="small muted">
              Surrendering ends the whole match with the current scores.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

function playerName(view: MatchView, id: string): string {
  for (const team of view.teams) {
    const player = team.players.find((p) => p.id === id);
    if (player) return player.name;
  }
  return 'someone';
}

/** Race rounds are decided on time alone, so moves are only shown for compare rounds. */
const noop = () => {};
const NO_SIGNALS = { allowed: [], send: noop, incoming: [] };
const NO_ASSETS = {};

/** The comms line for a manifest: its own label if it has one. */
function commsLine(manifest: MatchView['puzzle']['manifest']): string {
  return manifest.commsLabel ?? describeComms(manifest.comms);
}

function formatResult(
  result: TeamRoundResult,
  winCondition: 'race' | 'compare',
  pointsUnit = ' pts',
): string {
  const parts: string[] = [];
  if (result.points !== undefined) parts.push(`${result.points}${pointsUnit}`);
  if (winCondition === 'compare' && result.moves !== undefined) {
    parts.push(`${result.moves} ${result.moves === 1 ? 'move' : 'moves'}`);
  }
  if (result.elapsedMs !== undefined) parts.push(formatTime(result.elapsedMs));
  return parts.join(' · ');
}

function Hud({
  view,
  remainingMs,
  penaltyMs,
  myTeamId,
  onHelp,
}: {
  view: MatchView;
  remainingMs: number;
  /** Time the puzzle has taken off your team's clock; each new penalty flashes the timer. */
  penaltyMs: number;
  myTeamId: string | undefined;
  onHelp: () => void;
}) {
  return (
    <header className="hud">
      <div>
        <span className="muted small">
          Round {Math.min(view.round + 1, view.totalRounds)} of {view.totalRounds}
        </span>
        <h2>{view.phase === 'finished' ? 'Final results' : view.puzzle.manifest.name}</h2>
        {view.phase !== 'finished' && (
          <div className="hud-line">
            <span className="comms">{commsLine(view.puzzle.manifest)}</span>
            {view.phase !== 'intro' && (
              <button className="link small" onClick={onHelp}>
                How to play
              </button>
            )}
          </div>
        )}
      </div>
      <div className="hud-right">
        {view.phase === 'playing' && (
          <div className="timer-wrap">
            {/* Keyed by the penalty, so every new deduction replays the flash. */}
            <div key={penaltyMs} className={`timer${penaltyMs > 0 ? ' penalized' : ''}`}>
              {formatTime(remainingMs)}
            </div>
            {penaltyMs > 0 && (
              <span key={`p${penaltyMs}`} className="timer-penalty">
                −{Math.round(penaltyMs / 1000)}s
              </span>
            )}
          </div>
        )}
        <ul className="score-chips">
          {view.teams.map((team) => (
            <li
              key={team.id}
              className={`chip team-${team.id}${team.id === myTeamId ? ' mine' : ''}`}
              title={team.players.map((p) => p.name).join(', ')}
            >
              {team.name} <strong>{team.score}</strong>
              {view.phase === 'playing' && team.round.solved && ' ✓'}
            </li>
          ))}
        </ul>
      </div>
    </header>
  );
}

/** Your role, kept at the top of the screen while playing. */
function RoleStrip({ role }: { role: PlayerRole }) {
  return (
    <section className="role-strip" aria-label="Your role">
      <span className="role-name">
        You're the <strong>{role.name}</strong>
      </span>
      <span className="role-job">{role.job}</span>
    </section>
  );
}

interface IntroReady {
  remainingMs: number;
  mine: boolean;
  set: (ready: boolean) => void;
  /** Names of players who haven't pressed Ready yet. */
  waitingOn: string[];
}

/**
 * The round's rules: shown before it starts (with `ready`: a Ready button and the time left), and
 * again from "How to play" (with `onClose`).
 */
function Intro({
  view,
  role,
  ready,
  onClose,
}: {
  view: MatchView;
  role: PlayerRole | null;
  ready?: IntroReady;
  onClose?: () => void;
}) {
  const { manifest } = view.puzzle;
  return (
    <div className="card intro" role={onClose ? 'dialog' : undefined} aria-label="How to play">
      <span className="muted">
        Round {view.round + 1} of {view.totalRounds}
      </span>
      <h2>{manifest.name}</h2>
      {role && (
        <div className="role-card">
          <span className="role-label">Your role</span>
          <strong className="role-title">{role.name}</strong>
          <p>{role.job}</p>
        </div>
      )}
      {manifest.rules ? (
        <ol className="intro-rules">
          {manifest.rules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ol>
      ) : (
        <p>{manifest.description}</p>
      )}
      <ul className="intro-facts">
        <li>{commsLine(manifest)}</li>
        <li>
          {manifest.goal ??
            (manifest.winCondition === 'race'
              ? 'Race: the first team to finish wins'
              : 'Fewest moves wins (ties go to the faster team)')}
        </li>
        <li>Time limit: {formatTime(manifest.timeLimitSeconds * 1000)}</li>
      </ul>
      {ready && (
        <div className="intro-ready">
          <button
            className={ready.mine ? 'secondary' : undefined}
            onClick={() => ready.set(!ready.mine)}
            aria-pressed={ready.mine}
          >
            {ready.mine ? '✓ Ready (tap to undo)' : "I'm ready"}
          </button>
          <span className="small muted">
            Starts in {Math.max(0, Math.ceil(ready.remainingMs / 1000))}s
            {ready.waitingOn.length > 0
              ? ` · or as soon as ${ready.waitingOn.join(', ')} ${
                  ready.waitingOn.length === 1 ? 'is' : 'are'
                } ready`
              : ''}
          </span>
        </div>
      )}
      {onClose && (
        <button className="secondary" onClick={onClose}>
          Back to the game
        </button>
      )}
    </div>
  );
}

/** The puzzle's rules, kept on screen while playing. Folds away; remembered per puzzle. */
function RulesStrip({ puzzleId, rules }: { puzzleId: string; rules: string[] }) {
  const storageKey = `split-signal:rules-folded:${puzzleId}`;
  const [folded, setFolded] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === '1';
    } catch {
      return false;
    }
  });
  const toggle = () => {
    const next = !folded;
    setFolded(next);
    try {
      if (next) localStorage.setItem(storageKey, '1');
      else localStorage.removeItem(storageKey);
    } catch {
      // Storage can be blocked; folding still works for this round.
    }
  };
  return (
    <section className={`rules-strip${folded ? ' folded' : ''}`} aria-label="Rules">
      <div className="rules-head">
        <strong>Rules</strong>
        <button className="link small" onClick={toggle} aria-expanded={!folded}>
          {folded ? 'Show' : 'Hide'}
        </button>
      </div>
      {!folded && (
        <ol>
          {rules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Scoreboard({
  view,
  round,
  remainingMs,
}: {
  view: MatchView;
  round: RoundSummary | undefined;
  remainingMs: number;
}) {
  if (!round) return null;
  const teamName = (id: string | null) => view.teams.find((t) => t.id === id)?.name ?? '';
  const headline =
    round.outcome === 'won'
      ? `${teamName(round.winnerTeamId)} wins the round!`
      : round.outcome === 'tie'
        ? 'A tie: no point awarded'
        : 'Nobody solved it';
  const last = round.round + 1 >= view.totalRounds;

  return (
    <div className="card scoreboard">
      <span className="muted">
        {round.puzzleName} · round {round.round + 1}
      </span>
      <h2>{headline}</h2>
      <table>
        <thead>
          <tr>
            <th>Team</th>
            <th>This round</th>
            <th>Points</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          {view.teams.map((team) => {
            const result = round.results.find((r) => r.teamId === team.id);
            return (
              <tr key={team.id} className={team.id === round.winnerTeamId ? 'winner' : ''}>
                <td>
                  <span className={`dot team-${team.id}`} /> {team.name}
                </td>
                <td>
                  {result?.solved || result?.points !== undefined
                    ? formatResult(result, round.winCondition, view.puzzle.manifest.pointsUnit)
                    : 'Not solved'}
                </td>
                <td>+{round.points[team.id] ?? 0}</td>
                <td>{team.score}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="small muted">
        {last ? 'Final results' : 'Next round'} in {Math.ceil(remainingMs / 1000)}s
      </p>
    </div>
  );
}

function Results({
  view,
  isHost,
  actions,
  account,
}: {
  view: MatchView;
  isHost: boolean;
  actions: GameActions;
  account: AccountState;
}) {
  const standings = view.standings ?? [];
  const top = standings.filter((s) => s.rank === 1);
  const teamName = (id: string) => view.teams.find((t) => t.id === id)?.name ?? id;
  const headline =
    top.length === 1 && top[0]
      ? `${teamName(top[0].teamId)} wins!`
      : `It's a draw between ${top.map((s) => teamName(s.teamId)).join(' and ')}`;
  const surrendered = view.endedBy === 'surrender';

  return (
    <div className="card results">
      {surrendered && <span className="muted">The match was surrendered</span>}
      <h2>{headline}</h2>
      <ol className="standings">
        {standings.map((s) => (
          <li key={s.teamId}>
            <span className="rank">{s.rank}</span>
            <span className={`dot team-${s.teamId}`} /> {teamName(s.teamId)}
            <strong>{s.score}</strong>
          </li>
        ))}
      </ol>
      {view.history.length > 0 && (
        <ol className="recap">
          {view.history.map((r) => (
            <li key={r.round}>
              <span className="rank">{r.round + 1}</span>
              <span className="recap-name">
                {r.puzzleName}
                <small>
                  {r.winnerTeamId
                    ? `${teamName(r.winnerTeamId)} won`
                    : r.outcome === 'tie'
                      ? 'Tie'
                      : 'Nobody solved it'}
                </small>
              </span>
              {!surrendered && isHost && (
                <button className="link" onClick={() => actions.playAgain(r.puzzleId)}>
                  Play this again
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      <ResultsSave account={account} actions={actions} />
      <div className="results-actions">
        {!surrendered && isHost && (
          <>
            <button onClick={() => actions.playAgain()}>Play again</button>
            <button className="secondary" onClick={actions.backToLobby}>
              Back to lobby
            </button>
          </>
        )}
        {!surrendered && !isHost && <p className="muted">Waiting for the host…</p>}
        <button className="link" onClick={actions.leave}>
          Leave room
        </button>
      </div>
    </div>
  );
}
