import {
  reduceGame,
  newGame,
  uid,
  sanitizePlayerName,
  isSafeId,
  sanitizeRuleset,
  readOwnNum,
  setOwn,
} from "./engine.js";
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
  "resume_over",
  "resume_summary",
  "timer_over",
  "next_game",
  "finish_session",
  "rematch",
  "quit",
]);

const makeViewRow = (entries) => Object.freeze(Object.assign(Object.create(null), entries));

/**
 * Canonical app view transition table enforced LIVE by `reduceAppState` via
 * `transitionAppView` AND exported to Lean 4 for formal verification.
 * Every transition from a view + event yields a valid destination view (or stays put).
 */
export const APP_VIEW_TRANSITIONS = Object.freeze(
  Object.assign(Object.create(null), {
    home: makeViewRow({
      hydrate_empty: "home",
      hydrate_active: "game",
      open_setup: "setup",
      open_history: "history",
      back_home: "home",
      start_session: "game",
      resume_live: "game",
      resume_over: "over",
      resume_summary: "summary",
      timer_over: "home",
      next_game: "home",
      finish_session: "home",
      rematch: "home",
      quit: "home",
    }),
    setup: makeViewRow({
      hydrate_empty: "home",
      hydrate_active: "game",
      open_setup: "setup",
      open_history: "setup",
      back_home: "home",
      start_session: "game",
      resume_live: "setup",
      resume_over: "setup",
      resume_summary: "setup",
      timer_over: "setup",
      next_game: "setup",
      finish_session: "setup",
      rematch: "setup",
      quit: "home",
    }),
    game: makeViewRow({
      hydrate_empty: "home",
      hydrate_active: "game",
      open_setup: "game",
      open_history: "game",
      back_home: "game",
      start_session: "game",
      resume_live: "game",
      resume_over: "game",
      resume_summary: "game",
      timer_over: "over",
      next_game: "game",
      finish_session: "game",
      rematch: "game",
      quit: "home",
    }),
    over: makeViewRow({
      hydrate_empty: "home",
      hydrate_active: "game",
      open_setup: "over",
      open_history: "over",
      back_home: "over",
      start_session: "over",
      resume_live: "over",
      resume_over: "over",
      resume_summary: "over",
      timer_over: "over",
      next_game: "game",
      finish_session: "summary",
      rematch: "over",
      quit: "home",
    }),
    summary: makeViewRow({
      hydrate_empty: "home",
      hydrate_active: "game",
      open_setup: "summary",
      open_history: "summary",
      back_home: "home",
      start_session: "game",
      resume_live: "summary",
      resume_over: "summary",
      resume_summary: "summary",
      timer_over: "summary",
      next_game: "summary",
      finish_session: "summary",
      rematch: "game",
      quit: "home",
    }),
    history: makeViewRow({
      hydrate_empty: "home",
      hydrate_active: "game",
      open_setup: "history",
      open_history: "history",
      back_home: "home",
      start_session: "history",
      resume_live: "history",
      resume_over: "history",
      resume_summary: "history",
      timer_over: "history",
      next_game: "history",
      finish_session: "history",
      rematch: "history",
      quit: "home",
    }),
  })
);

export function transitionAppView(view, event) {
  if (typeof view !== "string" || !Object.hasOwn(APP_VIEW_TRANSITIONS, view)) {
    return "home";
  }
  const row = APP_VIEW_TRANSITIONS[view];
  if (typeof event !== "string" || !Object.hasOwn(row, event)) {
    return view;
  }
  return row[event];
}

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
  const gameWins = {};
  if (session.gameWins && typeof session.gameWins === "object") {
    for (const key of Object.keys(session.gameWins)) {
      const val = readOwnNum(session.gameWins, key, 0);
      if (val >= 0) setOwn(gameWins, key, Math.floor(val));
    }
  }
  if (!finishedGame.tie) {
    if (typeof finishedGame.winnerId === "string" && finishedGame.winnerId.length > 0) {
      setOwn(gameWins, finishedGame.winnerId, readOwnNum(gameWins, finishedGame.winnerId, 0) + 1);
    } else if (typeof finishedGame.loserId === "string" && finishedGame.loserId.length > 0) {
      const uniqueIds = [...new Set(Array.isArray(session.playerIds) ? session.playerIds : [])];
      uniqueIds.forEach((pid) => {
        if (pid !== finishedGame.loserId) {
          setOwn(gameWins, pid, readOwnNum(gameWins, pid, 0) + 1);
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
 * Guarantees NO user can ever be stranded on a blank or mismatched screen
 * when a view's backing session/game data is absent or in an incompatible phase.
 */
export function resolveSafeView(state) {
  const { view, session } = state;
  if (view === "game" && !session?.currentGame) return "home";
  if (view === "over") {
    if (!session?.currentGame || !Array.isArray(session.games) || session.games.length === 0) {
      return "home";
    }
    if (session.currentGame.status !== "over") {
      return isLiveGameStatus(session.currentGame.status) ? "game" : "home";
    }
  }
  if (view === "summary" && !session) return "home";
  return APP_VIEWS.includes(view) ? view : "home";
}

function lookupPlayer(roster, id) {
  return roster.find((p) => p.id === id) || { name: "?", avatar: "🐷", color: "#7A6B7E" };
}

function archiveSessionIntoState(state) {
  const { session, roster, history, sessionSaved } = state;
  if (!session || session.games.length === 0) {
    return { roster, history, session, sessionSaved };
  }
  const alreadyArchived =
    sessionSaved ||
    Boolean(session.archived) ||
    history.some((h) => h.id === session.id);
  if (alreadyArchived) {
    const marked = session.archived ? session : { ...session, archived: true };
    return { roster, history, session: marked, sessionSaved: true };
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
          gamesWon: (p.gamesWon || 0) + readOwnNum(wins, p.id, 0),
        }
      : p
  );
  return {
    roster: nextRoster,
    history: nextHistory,
    session: { ...session, archived: true },
    sessionSaved: true,
  };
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

const SET_VIEW_EVENT_MAP = Object.freeze(
  Object.assign(Object.create(null), {
    setup: "open_setup",
    history: "open_history",
    home: "back_home",
  })
);

export function reduceAppState(state, action) {
  if (!action || typeof action.type !== "string") return state;

  switch (action.type) {
    case "HYDRATE": {
      const roster = sanitizeRoster(action.roster);
      const history = sanitizeHistory(action.history);
      const hadRawActive = action.active != null;
      const rawSession = hadRawActive ? sanitizeSession(action.active) : null;
      const alreadyArchived = rawSession
        ? Boolean(rawSession.archived) || history.some((h) => h.id === rawSession.id)
        : false;
      const session = rawSession && alreadyArchived ? null : rawSession;
      const nextGen = state.gen + 1;
      const autoResume = Boolean(session && isLiveGameStatus(session.currentGame.status));
      const nextView = transitionAppView(
        state.view,
        autoResume ? "hydrate_active" : "hydrate_empty"
      );
      return {
        ...state,
        ready: true,
        roster,
        history,
        session,
        sessionSaved: false,
        view: resolveSafeView({ ...state, session, view: nextView }),
        gen: nextGen,
        pendingOverGen: null,
        pendingInstallPromptGen: null,
        healedCorruptActive: (hadRawActive && rawSession === null) || alreadyArchived,
      };
    }

    case "SET_VIEW": {
      if (typeof action.view !== "string" || !Object.hasOwn(SET_VIEW_EVENT_MAP, action.view)) {
        return state;
      }
      const nextView = transitionAppView(state.view, SET_VIEW_EVENT_MAP[action.view]);
      if (nextView === state.view) return state;
      const candidate = { ...state, view: nextView };
      return { ...candidate, view: resolveSafeView(candidate) };
    }

    case "SET_MODAL":
      return { ...state, modal: action.modal ?? null };

    case "SAVE_ROSTER":
      return { ...state, roster: sanitizeRoster(action.roster) };

    case "SET_HISTORY":
      return { ...state, history: sanitizeHistory(action.history) };

    case "START_SESSION": {
      const event = state.view === "summary" ? "rematch" : "start_session";
      const nextView = transitionAppView(state.view, event);
      if (state.view === "game" || nextView !== "game") return state;

      if (!Array.isArray(action.order) || action.order.length < 2) return state;
      if (!action.order.every((id) => isSafeId(id))) return state;
      const order = [...new Set(action.order)];
      if (order.length < 2) return state;

      const ruleset = sanitizeRuleset(action.ruleset, order.length);
      if (!ruleset) return state;

      // Preserve any unarchived completed games from a prior session before replacing it
      const archived = archiveSessionIntoState(state);
      const session = {
        id: uid(),
        date: action.now ?? Date.now(),
        ruleset,
        playerIds: order,
        order,
        gameWins: {},
        gamesPlayed: 0,
        games: [],
        currentGame: newGame(order, ruleset, 1),
        archived: false,
      };
      return {
        ...state,
        roster: archived.roster,
        history: archived.history,
        session,
        sessionSaved: false,
        view: nextView,
        modal: null,
        gen: state.gen + 1,
        pendingOverGen: null,
        pendingInstallPromptGen: null,
      };
    }

    case "RESUME_SESSION": {
      if (!state.session) return state;
      const status = state.session.currentGame?.status;
      if (isLiveGameStatus(status)) {
        const nextView = transitionAppView(state.view, "resume_live");
        if (state.view === "game" || nextView !== "game") return state;
        return { ...state, view: nextView };
      }
      if (status === "over" && state.session.games.length > 0 && !state.session.archived) {
        const nextView = transitionAppView(state.view, "resume_over");
        if (state.view === "over" || nextView !== "over") return state;
        return { ...state, view: nextView };
      }
      if (state.session.games.length > 0 && state.session.archived) {
        const nextView = transitionAppView(state.view, "resume_summary");
        if (state.view === "summary" || nextView !== "summary") return state;
        return { ...state, view: nextView };
      }
      return state;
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
      const nextView = transitionAppView(state.view, "timer_over");
      if (
        action.expectedGen !== state.gen ||
        state.pendingOverGen !== state.gen ||
        state.view === "over" ||
        nextView !== "over" ||
        state.session?.currentGame?.status !== "over" ||
        state.session.games.length === 0
      ) {
        return state; // Stale or invalid timer firing is ignored!
      }
      return {
        ...state,
        view: nextView,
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
      const nextView = transitionAppView(state.view, "next_game");
      if (!session || session.archived || state.view === "game" || nextView !== "game") {
        return state;
      }
      const start = session.games.length % session.order.length;
      const rotated = session.order.slice(start).concat(session.order.slice(0, start));
      return {
        ...state,
        session: {
          ...session,
          currentGame: newGame(rotated, session.ruleset, session.games.length + 1),
        },
        view: nextView,
        gen: state.gen + 1,
        pendingOverGen: null,
        pendingInstallPromptGen: null,
      };
    }

    case "FINISH_SESSION": {
      const nextView = transitionAppView(state.view, "finish_session");
      if (!state.session || state.view === "summary" || nextView !== "summary") {
        return state;
      }
      const archived = archiveSessionIntoState(state);
      return {
        ...state,
        roster: archived.roster,
        history: archived.history,
        session: archived.session,
        sessionSaved: archived.sessionSaved,
        view: nextView,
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
        view: transitionAppView(state.view, "quit"),
        modal: null,
        gen: state.gen + 1,
        pendingOverGen: null,
        pendingInstallPromptGen: null,
      };
    }

    case "EXIT_TO_HOME": {
      const nextView = transitionAppView(state.view, "back_home");
      if (nextView !== "home") return state;
      const archived = archiveSessionIntoState(state);
      return {
        ...state,
        roster: archived.roster,
        history: archived.history,
        session: null,
        sessionSaved: false,
        view: nextView,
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
