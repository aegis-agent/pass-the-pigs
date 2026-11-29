import { reduceGame, newGame, uid, sanitizePlayerName } from "./engine.js";
import { sanitizeRoster, sanitizeHistory, sanitizeSession } from "./storage.js";

/* ================================================================== *
 *  PURE APP & SESSION LIFECYCLE REDUCER
 *  Owns views, modals, active session, roster/history updates,
 *  and monotonic generation tokens (`gen`) to eliminate timer races,
 *  stale closures, double-bank recording, and stranded blank screens.
 * ================================================================== */

export const SWATCHES = Object.freeze([
  "#F2667F", "#4F8FD6", "#2FA85A", "#F4B740",
  "#8C6BD9", "#E0623B", "#3FA6A0", "#D94E9B",
]);

export const AVATARS = Object.freeze([
  "🐷", "🐭", "🦊", "🐰", "🐻", "🐸", "🐯",
  "🐵", "🐱", "🐶", "🦁", "🐮", "🐨", "🐹",
]);

export const APP_VIEWS = Object.freeze([
  "home",
  "setup",
  "game",
  "over",
  "summary",
  "history",
]);

export const APP_VIEW_EVENTS = Object.freeze([
  "hydrate_empty",
  "hydrate_active",
  "open_setup",
  "open_history",
  "back_home",
  "start_session",
  "resume_live",
  "resume_summary",
  "timer_over",
  "next_game",
  "finish_session",
  "rematch",
  "quit",
]);

/**
 * Canonical app view transition table exported to Lean 4 for formal verification.
 * Every transition from a view + event yields a valid destination view (or stays put).
 */
export const APP_VIEW_TRANSITIONS = Object.freeze({
  home: Object.freeze({
    hydrate_empty: "home",
    hydrate_active: "game",
    open_setup: "setup",
    open_history: "history",
    back_home: "home",
    start_session: "game",
    resume_live: "game",
    resume_summary: "summary",
    timer_over: "home",
    next_game: "home",
    finish_session: "home",
    rematch: "home",
    quit: "home",
  }),
  setup: Object.freeze({
    hydrate_empty: "setup",
    hydrate_active: "setup",
    open_setup: "setup",
    open_history: "setup",
    back_home: "home",
    start_session: "game",
    resume_live: "setup",
    resume_summary: "setup",
    timer_over: "setup",
    next_game: "setup",
    finish_session: "setup",
    rematch: "setup",
    quit: "home",
  }),
  game: Object.freeze({
    hydrate_empty: "game",
    hydrate_active: "game",
    open_setup: "game",
    open_history: "game",
    back_home: "game",
    start_session: "game",
    resume_live: "game",
    resume_summary: "game",
    timer_over: "over",
    next_game: "game",
    finish_session: "game",
    rematch: "game",
    quit: "home",
  }),
  over: Object.freeze({
    hydrate_empty: "over",
    hydrate_active: "over",
    open_setup: "over",
    open_history: "over",
    back_home: "over",
    start_session: "over",
    resume_live: "over",
    resume_summary: "over",
    timer_over: "over",
    next_game: "game",
    finish_session: "summary",
    rematch: "over",
    quit: "home",
  }),
  summary: Object.freeze({
    hydrate_empty: "summary",
    hydrate_active: "summary",
    open_setup: "summary",
    open_history: "summary",
    back_home: "home",
    start_session: "game",
    resume_live: "summary",
    resume_summary: "summary",
    timer_over: "summary",
    next_game: "summary",
    finish_session: "summary",
    rematch: "game",
    quit: "home",
  }),
  history: Object.freeze({
    hydrate_empty: "history",
    hydrate_active: "history",
    open_setup: "history",
    open_history: "history",
    back_home: "home",
    start_session: "history",
    resume_live: "history",
    resume_summary: "history",
    timer_over: "history",
    next_game: "history",
    finish_session: "history",
    rematch: "history",
    quit: "home",
  }),
});

export function isLiveGameStatus(status) {
  return status === "playing" || status === "suddenDeath";
}

export function createPlayer(rawName, existingRoster = []) {
  const name = sanitizePlayerName(rawName);
  if (!name) return null;
  const used = new Set(existingRoster.map((p) => p.color));
  const color = SWATCHES.find((c) => !used.has(c)) || SWATCHES[existingRoster.length % SWATCHES.length];
  return {
    id: uid(),
    name,
    avatar: AVATARS[existingRoster.length % AVATARS.length],
    color,
    gamesPlayed: 0,
    gamesWon: 0,
  };
}

export function recordCompletedGame(session, finishedGame) {
  const gameWins = { ...session.gameWins };
  if (!finishedGame.tie) {
    if (finishedGame.winnerId) {
      gameWins[finishedGame.winnerId] = (gameWins[finishedGame.winnerId] || 0) + 1;
    } else if (finishedGame.loserId) {
      session.playerIds.forEach((pid) => {
        if (pid !== finishedGame.loserId) {
          gameWins[pid] = (gameWins[pid] || 0) + 1;
        }
      });
    }
  }
  const summary = {
    n: finishedGame.n,
    scores: finishedGame.scores,
    roundScores: finishedGame.roundScores || [],
    suddenDeathScores: finishedGame.suddenDeathScores,
    winnerId: finishedGame.tie ? null : finishedGame.winnerId,
    loserId: finishedGame.loserId,
    eliminated: finishedGame.eliminated,
  };
  return {
    ...session,
    currentGame: finishedGame,
    gameWins,
    gamesPlayed: session.gamesPlayed + 1,
    games: [...session.games, summary],
  };
}

/**
 * Guarantees NO user can ever be stranded on a blank screen when a view's
 * backing session/game data is absent.
 */
export function resolveSafeView(state) {
  const { view, session } = state;
  if (view === "game" && !session?.currentGame) return "home";
  if (view === "over" && (!session?.currentGame || !Array.isArray(session.games) || session.games.length === 0)) {
    return "home";
  }
  if (view === "summary" && !session) return "home";
  return APP_VIEWS.includes(view) ? view : "home";
}

function lookupPlayer(roster, id) {
  return roster.find((p) => p.id === id) || { name: "?", avatar: "🐷", color: "#7A6B7E" };
}

function archiveSessionIntoState(state) {
  const { session, roster, history, sessionSaved } = state;
  if (!session || sessionSaved || session.games.length === 0) {
    return { roster, history, sessionSaved };
  }
  const record = {
    id: session.id,
    date: session.date,
    ruleset: session.ruleset,
    playerIds: session.playerIds,
    gameWins: session.gameWins,
    games: session.games,
    players: session.playerIds.map((id) => {
      const p = lookupPlayer(roster, id);
      return { name: p.name, avatar: p.avatar, color: p.color };
    }),
  };
  const nextHistory = [record, ...history].slice(0, 40);
  const wins = session.gameWins;
  const nextRoster = roster.map((p) =>
    session.playerIds.includes(p.id)
      ? {
          ...p,
          gamesPlayed: (p.gamesPlayed || 0) + session.games.length,
          gamesWon: (p.gamesWon || 0) + (wins[p.id] || 0),
        }
      : p
  );
  return { roster: nextRoster, history: nextHistory, sessionSaved: true };
}

export function createInitialAppState() {
  return {
    ready: false,
    view: "home",
    modal: null,
    roster: [],
    history: [],
    session: null,
    sessionSaved: false,
    gen: 0,
    pendingOverGen: null,
    pendingInstallPromptGen: null,
    gameJustFinished: false,
    healedCorruptActive: false,
  };
}

export function reduceAppState(state, action) {
  if (!action || typeof action.type !== "string") return state;

  switch (action.type) {
    case "HYDRATE": {
      const roster = sanitizeRoster(action.roster);
      const history = sanitizeHistory(action.history);
      const hadRawActive = action.active != null;
      const session = hadRawActive ? sanitizeSession(action.active) : null;
      const nextGen = state.gen + 1;
      const autoResume = session && isLiveGameStatus(session.currentGame.status);
      return {
        ...state,
        ready: true,
        roster,
        history,
        session,
        sessionSaved: false,
        view: autoResume ? "game" : "home",
        gen: nextGen,
        pendingOverGen: null,
        pendingInstallPromptGen: null,
        healedCorruptActive: hadRawActive && session === null,
      };
    }

    case "SET_VIEW": {
      const candidate = { ...state, view: action.view };
      return { ...candidate, view: resolveSafeView(candidate) };
    }

    case "SET_MODAL":
      return { ...state, modal: action.modal ?? null };

    case "SAVE_ROSTER":
      return { ...state, roster: sanitizeRoster(action.roster) };

    case "SET_HISTORY":
      return { ...state, history: sanitizeHistory(action.history) };

    case "START_SESSION": {
      const order = Array.isArray(action.order) ? [...action.order] : [];
      if (order.length < 2 || !action.ruleset) return state;
      const session = {
        id: uid(),
        date: action.now ?? Date.now(),
        ruleset: action.ruleset,
        playerIds: order,
        order,
        gameWins: {},
        gamesPlayed: 0,
        games: [],
        currentGame: newGame(order, action.ruleset, 1),
      };
      return {
        ...state,
        session,
        sessionSaved: false,
        view: "game",
        modal: null,
        gen: state.gen + 1,
        pendingOverGen: null,
        pendingInstallPromptGen: null,
      };
    }

    case "RESUME_SESSION": {
      if (!state.session) return { ...state, view: "home" };
      const live = isLiveGameStatus(state.session.currentGame?.status);
      if (live) return { ...state, view: "game" };
      return { ...state, view: state.session.games.length > 0 ? "summary" : "home" };
    }

    case "DISPATCH_GAME": {
      const { session } = state;
      if (!session?.currentGame || session.currentGame.status === "over") {
        return state; // Atomic guard: terminal game never re-processes or double-records
      }
      const prevStatus = session.currentGame.status;
      const nextGame = reduceGame(session.currentGame, action.gameAction);
      if (nextGame === session.currentGame) return state;

      if (prevStatus !== "over" && nextGame.status === "over") {
        const updatedSession = recordCompletedGame(session, nextGame);
        const firstGameOfSession = session.gamesPlayed === 0;
        return {
          ...state,
          session: updatedSession,
          pendingOverGen: state.gen,
          pendingInstallPromptGen: firstGameOfSession ? state.gen : state.pendingInstallPromptGen,
        };
      }

      return {
        ...state,
        session: { ...session, currentGame: nextGame },
      };
    }

    case "COMPLETE_OVER_TRANSITION": {
      if (
        action.expectedGen !== state.gen ||
        state.pendingOverGen !== state.gen ||
        state.view !== "game" ||
        state.session?.currentGame?.status !== "over" ||
        state.session.games.length === 0
      ) {
        return state; // Stale or invalid timer firing is ignored!
      }
      return {
        ...state,
        view: "over",
        pendingOverGen: null,
      };
    }

    case "TRIGGER_INSTALL_PROMPT": {
      if (action.expectedGen !== state.gen || state.pendingInstallPromptGen !== state.gen) {
        return state;
      }
      return {
        ...state,
        gameJustFinished: true,
        pendingInstallPromptGen: null,
      };
    }

    case "NEXT_GAME": {
      const { session } = state;
      if (!session) return { ...state, view: "home", pendingOverGen: null };
      const start = session.games.length % session.order.length;
      const rotated = session.order.slice(start).concat(session.order.slice(0, start));
      return {
        ...state,
        session: {
          ...session,
          currentGame: newGame(rotated, session.ruleset, session.games.length + 1),
        },
        view: "game",
        gen: state.gen + 1,
        pendingOverGen: null,
        pendingInstallPromptGen: null,
      };
    }

    case "FINISH_SESSION": {
      if (!state.session) return { ...state, view: "home", pendingOverGen: null };
      const archived = archiveSessionIntoState(state);
      return {
        ...state,
        roster: archived.roster,
        history: archived.history,
        sessionSaved: archived.sessionSaved,
        view: "summary",
        pendingOverGen: null,
      };
    }

    case "QUIT_GAME": {
      const archived = archiveSessionIntoState(state);
      return {
        ...state,
        roster: archived.roster,
        history: archived.history,
        session: null,
        sessionSaved: false,
        view: "home",
        modal: null,
        gen: state.gen + 1,
        pendingOverGen: null,
        pendingInstallPromptGen: null,
      };
    }

    case "EXIT_TO_HOME": {
      return {
        ...state,
        session: null,
        sessionSaved: false,
        view: "home",
        modal: null,
        gen: state.gen + 1,
        pendingOverGen: null,
        pendingInstallPromptGen: null,
      };
    }

    default:
      return state;
  }
}
