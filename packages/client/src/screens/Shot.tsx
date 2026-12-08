import { loadPuzzleClient, type PuzzleComponent } from '@split-signal/puzzles/client';
import {
  PuzzleSession,
  TICK_INTERVAL_MS,
  commsRules,
  describeComms,
  type AnyPuzzleServerModule,
  type PlayerInfo,
  type PuzzleAsset,
  type TeamRoster,
} from '@split-signal/shared';
import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

/**
 * /dev/shot: one puzzle running in this tab from its server module, shown as one player sees it,
 * with working actions. For screenshots of the public site and quick single-browser checks.
 *
 *   /dev/shot?puzzle=padlock&seat=1&players=3&teams=2&seed=abc&bare=1&width=1200
 *
 * Puzzles whose server module reads files (node:fs) can't run here; use the real game for those.
 */
const servers = import.meta.glob<{ default: AnyPuzzleServerModule }>([
  '../../../puzzles/*/server.ts',
  '!../../../puzzles/_template/*',
]);
const serverFor = (id: string) =>
  Object.entries(servers).find(([path]) => path.split('/').at(-2) === id)?.[1];

const NAMES = ['Ada', 'Bo', 'Cy', 'Dee', 'Eli', 'Fen', 'Gus', 'Hal', 'Ivy', 'Jo', 'Kit', 'Lu'];
const TEAM_NAMES = ['Red', 'Blue', 'Green', 'Gold'];
const TEAM_IDS = ['red', 'blue', 'green', 'gold'];

interface Setup {
  session: PuzzleSession;
  players: PlayerInfo[];
  teams: TeamRoster[];
  component: PuzzleComponent;
  totalMs: number;
  started: number;
}

interface Frame {
  /** Session time at the last refresh. */
  elapsed: number;
  /** performance.now() at the last refresh. */
  now: number;
  /** Assets delivered so far, per player. */
  assets: Record<string, Record<string, PuzzleAsset>>;
}

class Boundary extends Component<{ children: ReactNode }, { error: string | null }> {
  override state = { error: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { error: String(error) };
  }
  override render() {
    return this.state.error ? (
      <pre className="error-box">{this.state.error}</pre>
    ) : (
      this.props.children
    );
  }
}

export default function Shot() {
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const puzzleId = params.get('puzzle') ?? 'padlock';
  const bare = params.has('bare');
  const [seat, setSeat] = useState(Number(params.get('seat') ?? 0));
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState<Frame>({ elapsed: 0, now: 0, assets: {} });
  const assets = useRef<Record<string, Record<string, PuzzleAsset>>>({});

  /** Re-reads the session after a tick or an action: new assets, and the clock for the timer. */
  const refresh = useCallback(() => {
    if (!setup) return;
    for (const p of setup.players) {
      const have = assets.current[p.id] ?? {};
      try {
        const fresh = setup.session.newAssets(p.id, new Set(Object.keys(have)));
        if (Object.keys(fresh).length) assets.current[p.id] = { ...have, ...fresh };
      } catch {
        // Assets that need the server (files) just don't show.
      }
    }
    const now = performance.now();
    setFrame({ elapsed: now - setup.started, now, assets: { ...assets.current } });
  }, [setup]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const load = serverFor(puzzleId);
      if (!load) throw new Error(`No server module for "${puzzleId}"`);
      const module = (await load()).default;
      const { manifest } = module;
      const shared = manifest.instance === 'shared';
      const perTeam = Number(params.get('players') ?? manifest.playersPerTeam.min);
      const teamCount = Number(params.get('teams') ?? (shared ? manifest.teams.min : 1));
      const teams: TeamRoster[] = [];
      const players: PlayerInfo[] = [];
      for (let t = 0; t < teamCount; t++) {
        const ids: string[] = [];
        for (let s = 0; s < perTeam; s++) {
          const id = `p${players.length + 1}`;
          players.push({ id, name: NAMES[players.length] ?? id, seat: s });
          ids.push(id);
        }
        teams.push({ id: TEAM_IDS[t]!, name: TEAM_NAMES[t]!, playerIds: ids });
      }
      const started = performance.now();
      const session = new PuzzleSession(module, {
        seed: params.get('seed') ?? 'shot',
        teamId: shared ? 'shared' : teams[0]!.id,
        players: shared ? players : players.slice(0, perTeam),
        teams: shared ? teams : [teams[0]!],
        clock: () => performance.now() - started,
        // A stand-in for the engine's comms state: the first player holds alternating voice.
        comms: () => ({ activePlayerId: players[0]!.id }),
      });
      const component = await loadPuzzleClient(puzzleId);
      if (!cancelled) {
        setSetup({
          session,
          players: shared ? players : players.slice(0, perTeam),
          teams: shared ? teams : [teams[0]!],
          component,
          totalMs: manifest.timeLimitSeconds * 1000,
          started,
        });
      }
    })().catch((e: unknown) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [puzzleId, params]);

  useEffect(() => {
    if (!setup) return;
    const timer = setInterval(() => {
      setup.session.tick();
      refresh();
    }, TICK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [setup, refresh]);

  if (error) return <pre className="error-box">{error}</pre>;
  if (!setup) return <p className="muted">Loading {puzzleId}…</p>;

  const { session, players, teams, component: Puzzle } = setup;
  const me = players[Math.min(seat, players.length - 1)]!;
  const roster = teams.find((t) => t.playerIds.includes(me.id))!;
  const team = {
    id: roster.id,
    name: roster.name,
    players: players.filter((p) => roster.playerIds.includes(p.id)),
  };
  const rules = commsRules(session.module.manifest.comms);
  const signalRule = rules.find((r) => r.type === 'signals');
  const report = (outcome: { ok: boolean; reason?: string }) => {
    if (!outcome.ok) console.warn('rejected:', outcome.reason);
    refresh();
  };

  return (
    <div
      className={bare ? 'shot bare' : 'shot'}
      style={params.has('width') ? { maxWidth: `${Number(params.get('width'))}px` } : undefined}
    >
      {bare && (
        <header className="shot-head">
          <strong>{session.module.manifest.name}</strong>
          <span>
            {session.module.manifest.commsLabel ?? describeComms(session.module.manifest.comms)}
          </span>
        </header>
      )}
      {!bare && (
        <p className="small">
          <strong>{session.module.manifest.name}</strong> as{' '}
          {players.map((p, i) => (
            <button key={p.id} className={i === seat ? '' : 'secondary'} onClick={() => setSeat(i)}>
              {p.name} ({teams.find((t) => t.playerIds.includes(p.id))?.name})
            </button>
          ))}
        </p>
      )}
      <div className="match">
        <div className="match-body">
          <div className="puzzle">
            <Boundary>
              <Puzzle
                key={me.id}
                view={session.view(me.id)}
                send={(action) => report(session.apply(me.id, action) as { ok: boolean })}
                signals={{
                  allowed: signalRule?.type === 'signals' ? signalRule.signals : [],
                  send: (signal, to) =>
                    report(session.signal(me.id, signal, to) as { ok: boolean }),
                  incoming: [],
                }}
                {...(rules.some((r) => r.type === 'draw')
                  ? { draw: { fadeMs: 1000, send: () => {}, subscribe: () => () => {} } }
                  : {})}
                comms={{ receivedAt: frame.now }}
                assets={frame.assets[me.id] ?? {}}
                timer={{
                  remainingMs: Math.max(0, setup.totalMs - frame.elapsed),
                  totalMs: setup.totalMs,
                }}
                me={me}
                team={team}
              />
            </Boundary>
          </div>
        </div>
      </div>
    </div>
  );
}
