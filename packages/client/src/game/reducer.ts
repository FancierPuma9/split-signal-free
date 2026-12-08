import type {
  AccountStats,
  AccountUser,
  BillingConfig,
  CommsState,
  MatchView,
  PlayerRole,
  PuzzleAsset,
  RoomView,
  ServerMessage,
} from '@split-signal/shared';
import type { ConnectionStatus } from '../net/socket';

export interface Notice {
  id: number;
  text: string;
}

/** What happened to your results from the match that just finished. */
export type ResultsSave =
  | { status: 'saved' }
  /** expiresAt is a performance.now() time. */
  | { status: 'unsaved'; claimToken: string; expiresAt: number };

export interface AccountState {
  /** Null when this server has no Google sign-in. */
  googleClientId: string | null;
  /** Name-only sign-in (development servers). */
  devLogin: boolean;
  /** Pro puzzles are locked for free hosts on this server. */
  paywall: boolean;
  /** Paddle checkout settings, when payments are set up. */
  billing: BillingConfig | null;
  user: AccountUser | null;
  stats: AccountStats | null;
  results: ResultsSave | null;
  /** A sign-in would create a new account: ask for the age confirmation. */
  needsAge: boolean;
  /** The server said checkout can open, with these (received at `at`). */
  checkout: { priceId: string; customData: { userId: string }; at: number } | null;
  /** A billing portal link just arrived. */
  portal: { url: string; at: number } | null;
}

/** Whether this server has any way to sign in. */
export const canSignIn = (account: AccountState) =>
  account.googleClientId !== null || account.devLogin;

export interface GameState {
  connection: ConnectionStatus;
  /** The room we're in, once the server confirms it. */
  session: { code: string; playerId: string } | null;
  room: RoomView | null;
  match: { view: MatchView; receivedAt: number } | null;
  /** This player's puzzle view for the current round. */
  puzzleView: { round: number; value: unknown } | null;
  /** This player's role, by round (from the puzzle's role()). */
  role: { round: number; value: PlayerRole | null } | null;
  /** The puzzle's end-of-round view, shown under the scoreboard. */
  reveal: { round: number; value: unknown } | null;
  /** Signals received this round (including echoes of our own), oldest first. */
  signals: Array<{ from: string; signal: string; at: number }>;
  /** Clips delivered to us this round, oldest first. */
  clips: Array<{
    id: number;
    from: string;
    mime: string;
    data: string;
    params: unknown;
    at: number;
  }>;
  /** Engine-managed comms state for this round (who is live, budgets, clips in flight). */
  comms: CommsState & { receivedAt: number };
  /** Files the puzzle sent for this round (e.g. audio built for this player), by id. */
  assets: { round: number; files: Record<string, PuzzleAsset> };
  account: AccountState;
  notice: Notice | null;
}

const MAX_SIGNALS = 20;
const MAX_CLIPS = 8;
const NO_COMMS = { receivedAt: 0 };
const NO_ASSETS = { round: -1, files: {} };
const NOT_IN_ROOM = {
  session: null,
  room: null,
  match: null,
  puzzleView: null,
  role: null,
  reveal: null,
};

export const initialGameState: GameState = {
  connection: 'closed',
  session: null,
  room: null,
  match: null,
  puzzleView: null,
  role: null,
  reveal: null,
  signals: [],
  clips: [],
  comms: NO_COMMS,
  assets: NO_ASSETS,
  account: {
    googleClientId: null,
    devLogin: false,
    paywall: false,
    billing: null,
    user: null,
    stats: null,
    results: null,
    needsAge: false,
    checkout: null,
    portal: null,
  },
  notice: null,
};

export type GameEvent =
  | { type: 'server'; message: ServerMessage; at: number }
  | { type: 'connection'; status: ConnectionStatus }
  | { type: 'notice'; text: string; at: number }
  | { type: 'dismissNotice'; id: number }
  /** Local account bookkeeping, e.g. clearing a handled checkout or the age prompt. */
  | { type: 'account'; patch: Partial<Pick<AccountState, 'needsAge' | 'checkout' | 'portal'>> };

export function gameReducer(state: GameState, event: GameEvent): GameState {
  switch (event.type) {
    case 'connection':
      return { ...state, connection: event.status };
    case 'notice':
      return { ...state, notice: { id: event.at, text: event.text } };
    case 'dismissNotice':
      return state.notice?.id === event.id ? { ...state, notice: null } : state;
    case 'account':
      return { ...state, account: { ...state.account, ...event.patch } };
    case 'server':
      return onServerMessage(state, event.message, event.at);
  }
}

function onServerMessage(state: GameState, message: ServerMessage, at: number): GameState {
  switch (message.type) {
    case 'room.joined':
      return { ...state, session: { code: message.code, playerId: message.playerId } };
    case 'room.state': {
      const inLobby = message.room.status === 'lobby';
      return {
        ...state,
        room: message.room,
        ...(inLobby
          ? {
              match: null,
              puzzleView: null,
              role: null,
              reveal: null,
              account: { ...state.account, results: null },
            }
          : {}),
      };
    }
    case 'room.closed':
      return { ...state, ...NOT_IN_ROOM, notice: { id: at, text: message.reason } };
    case 'room.rejoinFailed':
      // Failing to get back into the room on screen (say the server restarted) means it's gone.
      return {
        ...state,
        ...(state.session?.code === message.code ? NOT_IN_ROOM : {}),
        notice: { id: at, text: message.reason },
      };
    case 'match.state': {
      const stillPlaying =
        state.match?.view.round === message.match.round && message.match.phase === 'playing';
      const sameRound = stillPlaying && state.puzzleView?.round === message.match.round;
      const keepReveal =
        message.match.phase === 'scoreboard' && state.reveal?.round === message.match.round;
      return {
        ...state,
        match: { view: message.match, receivedAt: at },
        puzzleView: sameRound ? state.puzzleView : null,
        reveal: keepReveal ? state.reveal : null,
        signals: stillPlaying ? state.signals : [],
        clips: stillPlaying ? state.clips : [],
        comms: stillPlaying ? state.comms : NO_COMMS,
        // Assets can arrive just before the round's first match.state, so keep them by round.
        assets: state.assets.round === message.match.round ? state.assets : NO_ASSETS,
        // Results messages follow the final match.state; a new match clears them.
        account:
          message.match.phase === 'finished' || !state.account.results
            ? state.account
            : { ...state.account, results: null },
      };
    }
    case 'server.hello':
      return {
        ...state,
        account: {
          ...state.account,
          googleClientId: message.googleClientId,
          devLogin: message.devLogin ?? false,
          paywall: message.paywall ?? false,
          billing: message.billing ?? null,
        },
      };
    case 'auth.session':
      return { ...state, account: { ...state.account, user: message.user, needsAge: false } };
    case 'auth.needsAge':
      return { ...state, account: { ...state.account, needsAge: true } };
    case 'account.updated':
      return { ...state, account: { ...state.account, user: message.user } };
    case 'billing.checkout':
      return {
        ...state,
        account: {
          ...state.account,
          checkout: { priceId: message.priceId, customData: message.customData, at },
        },
      };
    case 'billing.portal':
      return { ...state, account: { ...state.account, portal: { url: message.url, at } } };
    case 'auth.signedOut':
      return {
        ...state,
        account: { ...state.account, user: null, stats: null, needsAge: false },
        ...(message.reason ? { notice: { id: at, text: message.reason } } : {}),
      };
    case 'results.saved':
      return { ...state, account: { ...state.account, results: { status: 'saved' } } };
    case 'results.unsaved':
      return {
        ...state,
        account: {
          ...state.account,
          results: {
            status: 'unsaved',
            claimToken: message.claimToken,
            expiresAt: at + message.expiresInMs,
          },
        },
      };
    case 'stats':
      return { ...state, account: { ...state.account, stats: message.stats } };
    case 'comms.state':
      return { ...state, comms: { ...message.state, receivedAt: at } };
    case 'comms.clip': {
      const { id, from, mime, data, params } = message;
      return {
        ...state,
        clips: [...state.clips.slice(-(MAX_CLIPS - 1)), { id, from, mime, data, params, at }],
      };
    }
    case 'comms.signal':
      return {
        ...state,
        signals: [
          ...state.signals.slice(-(MAX_SIGNALS - 1)),
          { from: message.from, signal: message.signal, at },
        ],
      };
    case 'match.view':
      return state.match
        ? { ...state, puzzleView: { round: state.match.view.round, value: message.view } }
        : state;
    case 'match.role':
      return { ...state, role: { round: message.round, value: message.role } };
    case 'match.reveal':
      return { ...state, reveal: { round: message.round, value: message.view } };
    case 'match.asset': {
      const { round, id, mime, data } = message;
      const files = state.assets.round === round ? state.assets.files : {};
      return { ...state, assets: { round, files: { ...files, [id]: { mime, data } } } };
    }
    case 'match.reject':
      return { ...state, notice: { id: at, text: message.reason } };
    // Voice messages go straight to the VoiceManager, draw batches to their subscribers.
    case 'comms.config':
    case 'comms.peers':
    case 'comms.rtc':
    case 'comms.draw':
    case 'comms.replay':
      return state;
    case 'error':
      return { ...state, notice: { id: at, text: message.message } };
  }
}
