import { uid, normalizeGameState, sanitizePlayerName } from "./engine.js";

/* Persistence adapter — single owner of ALL localStorage reads & writes.
   Async signatures on `store` are kept so this remains a drop-in replacement
   for the window.storage adapter or a future backend sync adapter. */

export const K = Object.freeze({
  ROSTER: "ptp:roster",
  HISTORY: "ptp:history",
  ACTIVE: "ptp:active",
});

const INSTALL_PROMPT_KEY = "ptp_install_prompt";
const INSTALL_COOLDOWN_DAYS = 30;
const ALLOWED_IMPORT_KEYS = new Set([K.ROSTER, K.HISTORY, K.ACTIVE]);

const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const nonNegInt = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

export function sanitizeRoster(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : uid();
    if (seen.has(id)) continue;
    const name = sanitizePlayerName(item.name);
    if (!name) continue;
    seen.add(id);
    out.push({
      id,
      name,
      avatar: typeof item.avatar === "string" && item.avatar.length > 0 ? item.avatar : "🐷",
      color: typeof item.color === "string" && /^#[0-9a-fA-F]{6}$/.test(item.color) ? item.color : "#F2667F",
      gamesPlayed: nonNegInt(item.gamesPlayed),
      gamesWon: nonNegInt(item.gamesWon),
    });
  }
  return out;
}

function sanitizeCompletedGame(raw, fallbackN, order) {
  if (!isPlainObject(raw) || !isPlainObject(raw.scores)) return null;
  const ids = order.length > 0 ? order : Object.keys(raw.scores);
  const scores = Object.fromEntries(ids.map((id) => [id, nonNegInt(raw.scores[id])]));
  const eliminated = Array.isArray(raw.eliminated)
    ? raw.eliminated.filter((id) => typeof id === "string")
    : [];
  const roundScores = Array.isArray(raw.roundScores)
    ? raw.roundScores.filter((e) => isPlainObject(e) && isPlainObject(e.scores))
    : [];
  return {
    n: Math.max(1, nonNegInt(raw.n) || fallbackN),
    scores,
    roundScores,
    suddenDeathScores: isPlainObject(raw.suddenDeathScores) ? raw.suddenDeathScores : undefined,
    winnerId: typeof raw.winnerId === "string" ? raw.winnerId : null,
    loserId: typeof raw.loserId === "string" ? raw.loserId : null,
    eliminated,
  };
}

export function sanitizeSession(raw) {
  if (!isPlainObject(raw)) return null;
  const currentGame = normalizeGameState(raw.currentGame);
  if (!currentGame) return null;

  const order = Array.isArray(raw.order) && raw.order.length >= 2
    ? raw.order.filter((id) => typeof id === "string" && id.length > 0)
    : [...currentGame.order];
  if (order.length < 2) return null;

  const playerIds = Array.isArray(raw.playerIds) && raw.playerIds.length >= 2
    ? raw.playerIds.filter((id) => typeof id === "string" && id.length > 0)
    : [...order];
  if (playerIds.length < 2) return null;

  const rawGameWins = isPlainObject(raw.gameWins) ? raw.gameWins : {};
  const gameWins = Object.fromEntries(
    Object.entries(rawGameWins)
      .filter(([k]) => typeof k === "string")
      .map(([k, v]) => [k, nonNegInt(v)])
  );

  const games = Array.isArray(raw.games)
    ? raw.games
        .map((g, idx) => sanitizeCompletedGame(g, idx + 1, playerIds))
        .filter(Boolean)
    : [];

  // Ensure an already-over currentGame has a corresponding record in games so OverScreen never crashes
  if (currentGame.status === "over" && games.length === 0) {
    games.push({
      n: currentGame.n,
      scores: currentGame.scores,
      roundScores: currentGame.roundScores || [],
      suddenDeathScores: currentGame.suddenDeathScores,
      winnerId: currentGame.tie ? null : currentGame.winnerId,
      loserId: currentGame.loserId,
      eliminated: currentGame.eliminated,
    });
  }

  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : uid(),
    date: typeof raw.date === "number" && Number.isFinite(raw.date) ? raw.date : Date.now(),
    ruleset: currentGame.ruleset,
    playerIds,
    order,
    gameWins,
    gamesPlayed: Math.max(games.length, nonNegInt(raw.gamesPlayed)),
    games,
    currentGame,
  };
}

export function sanitizeHistory(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    if (!Array.isArray(item.playerIds) || item.playerIds.length === 0) continue;
    if (!isPlainObject(item.ruleset) || !isPlainObject(item.ruleset.winCondition)) continue;
    const playerIds = item.playerIds.filter((id) => typeof id === "string");
    if (playerIds.length === 0) continue;
    const rawGameWins = isPlainObject(item.gameWins) ? item.gameWins : {};
    const gameWins = Object.fromEntries(
      playerIds.map((id) => [id, nonNegInt(rawGameWins[id])])
    );
    const players = Array.isArray(item.players)
      ? playerIds.map((_, i) => {
          const p = item.players[i];
          return {
            name: sanitizePlayerName(p?.name) || "?",
            avatar: typeof p?.avatar === "string" && p.avatar ? p.avatar : "🐷",
            color: typeof p?.color === "string" ? p.color : "#7A6B7E",
          };
        })
      : playerIds.map(() => ({ name: "?", avatar: "🐷", color: "#7A6B7E" }));
    const games = Array.isArray(item.games)
      ? item.games.map((g, idx) => sanitizeCompletedGame(g, idx + 1, playerIds)).filter(Boolean)
      : [];
    out.push({
      id: typeof item.id === "string" && item.id ? item.id : uid(),
      date: typeof item.date === "number" && Number.isFinite(item.date) ? item.date : Date.now(),
      ruleset: item.ruleset,
      playerIds,
      gameWins,
      games,
      players,
    });
  }
  return out.slice(0, 40);
}

export const store = {
  async get(key) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : null;
    } catch {
      return null;
    }
  },
  async set(key, val) {
    const serialized = JSON.stringify(val);
    try {
      localStorage.setItem(key, serialized);
      return { ok: true };
    } catch (err) {
      // Retry once after pruning oldest history entries if quota exceeded
      if (key !== K.HISTORY) {
        try {
          const existing = localStorage.getItem(K.HISTORY);
          if (existing) {
            const parsed = JSON.parse(existing);
            if (Array.isArray(parsed) && parsed.length > 5) {
              localStorage.setItem(K.HISTORY, JSON.stringify(parsed.slice(0, 5)));
              localStorage.setItem(key, serialized);
              return { ok: true, prunedHistory: true };
            }
          }
        } catch {
          // fall through
        }
      }
      if (typeof console !== "undefined" && console.warn) {
        console.warn(`[storage] Failed to persist ${key}:`, err?.message || err);
      }
      return { ok: false, error: err?.name || "StorageError" };
    }
  },
};

/* ---------- Install prompt cooldown (owned by storage.js) ---------- */
export function getInstallPromptStatus(now = Date.now()) {
  try {
    const raw = localStorage.getItem(INSTALL_PROMPT_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!isPlainObject(data)) return null;
    if (data.never === true) return "never";
    if (typeof data.dismissedAt === "number" && Number.isFinite(data.dismissedAt)) {
      const age = now - data.dismissedAt;
      if (age >= 0 && age < INSTALL_COOLDOWN_DAYS * 24 * 60 * 60 * 1000) return "cooldown";
    }
    return null;
  } catch {
    return null;
  }
}

export function setInstallPromptStatus(never = false, now = Date.now()) {
  try {
    localStorage.setItem(
      INSTALL_PROMPT_KEY,
      JSON.stringify({ dismissedAt: now, never: Boolean(never) })
    );
    return true;
  } catch {
    return false;
  }
}

/* ---------- Cross-sandbox export / import (validated through storage.js) ---------- */
export function exportAllGameState() {
  const snapshot = {};
  for (const key of ALLOWED_IMPORT_KEYS) {
    try {
      const val = localStorage.getItem(key);
      if (val !== null) snapshot[key] = val;
    } catch {
      // ignore unreadable keys
    }
  }
  return snapshot;
}

export function importAllGameState(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (!isPlainObject(parsed)) {
    throw new Error("Save file must be a JSON object");
  }
  let imported = 0;
  for (const [key, rawVal] of Object.entries(parsed)) {
    if (!ALLOWED_IMPORT_KEYS.has(key)) continue;
    let val;
    try {
      val = typeof rawVal === "string" ? JSON.parse(rawVal) : rawVal;
    } catch {
      continue;
    }
    let sanitized;
    if (key === K.ROSTER) sanitized = sanitizeRoster(val);
    else if (key === K.HISTORY) sanitized = sanitizeHistory(val);
    else if (key === K.ACTIVE) sanitized = val === null ? null : sanitizeSession(val);
    else continue;
    localStorage.setItem(key, JSON.stringify(sanitized));
    imported++;
  }
  return { imported };
}

/* ---------- roster share codes (cross-device, URL-safe + legacy base64) ---------- */
export function encodeRoster(players) {
  const payload = JSON.stringify(
    players.map((p) => ({ n: sanitizePlayerName(p.name) || p.name, a: p.avatar, c: p.color }))
  );
  const bytes = new TextEncoder().encode(payload);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function decodeRoster(code) {
  if (typeof code !== "string") throw new Error("Invalid roster code");
  const trimmed = code.trim();
  if (!trimmed || !/^[A-Za-z0-9+/_-]+=*$/.test(trimmed)) {
    throw new Error("Malformed base64 roster code");
  }
  const normalized = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  const parsed = JSON.parse(new TextDecoder().decode(bytes));
  if (!Array.isArray(parsed)) throw new Error("Roster code payload must be an array");
  const result = [];
  for (const p of parsed) {
    if (!isPlainObject(p)) continue;
    const name = sanitizePlayerName(p.n);
    if (!name) continue;
    result.push({
      id: uid(),
      name,
      avatar: typeof p.a === "string" && p.a.length > 0 ? p.a : "🐷",
      color: typeof p.c === "string" && /^#[0-9a-fA-F]{6}$/.test(p.c) ? p.c : "#F2667F",
      gamesPlayed: 0,
      gamesWon: 0,
    });
  }
  if (result.length === 0) throw new Error("No valid players in roster code");
  return result;
}
