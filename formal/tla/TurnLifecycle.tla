---------------------------- MODULE TurnLifecycle ----------------------------
\* Models: src/App.jsx, src/session.js, src/engine.js
\*
\* Formal concurrency & lifecycle model of Pass The Pigs' React UI + session
\* reducer + game-over transition timers + storage reload hydration.
\*
\* Captures two real production races found at baseline f8329b9:
\*   1. Uncancelled 650ms game-over timer firing after Quit / NextGame ->
\*      forces view := "over" with session = null (blank screen) or hijacks
\*      an active next game (`CheckGen = FALSE` violates `NoStrandedView`).
\*   2. Stale-closure rapid double-Bank on winning turn ->
\*      records the same completed game twice in session.games and gameWins
\*      (`AtomicOverGuard = FALSE` violates `NoDuplicateGameRecord`).
\*
\* With monotonic generation token `gen` + timer cancellation (`CheckGen = TRUE`)
\* and atomic terminal-status guard (`AtomicOverGuard = TRUE`), all invariants hold.

EXTENDS Naturals, FiniteSets

CONSTANTS
  MaxGen,           \* Bound on monotonic lifecycle generation token
  MaxGames,         \* Bound on games per session
  CheckGen,         \* TRUE in fixed model; FALSE omits generation guard & timer cancel
  AtomicOverGuard   \* TRUE in fixed model; FALSE allows rapid double-Bank re-recording

VARIABLES
  view,                   \* "home" | "setup" | "game" | "over" | "summary"
  hasSession,             \* BOOLEAN
  gameStatus,             \* "none" | "playing" | "suddenDeath" | "over"
  gen,                    \* 0..MaxGen (monotonic lifecycle generation)
  pendingOverTimers,      \* subset of 0..MaxGen (in-flight 650ms over-transition timers)
  completedGames,         \* 0..MaxGames (actual games finished in this session)
  recordedGames,          \* 0..(MaxGames + 2) (entries appended to session.games)
  sessionSaved,           \* BOOLEAN (idempotency guard for archiving session to history)
  historyWritesForSession \* 0..2 (archive writes performed for current session)

vars == <<view, hasSession, gameStatus, gen, pendingOverTimers,
          completedGames, recordedGames, sessionSaved, historyWritesForSession>>

Views == {"home", "setup", "game", "over", "summary"}
GameStatuses == {"none", "playing", "suddenDeath", "over"}

TypeOK ==
  /\ view \in Views
  /\ hasSession \in BOOLEAN
  /\ gameStatus \in GameStatuses
  /\ gen \in 0..MaxGen
  /\ pendingOverTimers \subseteq (0..MaxGen)
  /\ completedGames \in 0..MaxGames
  /\ recordedGames \in 0..(MaxGames + 2)
  /\ sessionSaved \in BOOLEAN
  /\ historyWritesForSession \in 0..2

Init ==
  /\ view = "home"
  /\ hasSession = FALSE
  /\ gameStatus = "none"
  /\ gen = 0
  /\ pendingOverTimers = {}
  /\ completedGames = 0
  /\ recordedGames = 0
  /\ sessionSaved = FALSE
  /\ historyWritesForSession = 0

OpenSetup ==
  /\ view = "home"
  /\ view' = "setup"
  /\ UNCHANGED <<hasSession, gameStatus, gen, pendingOverTimers,
                 completedGames, recordedGames, sessionSaved, historyWritesForSession>>

BackHomeFromSetup ==
  /\ view = "setup"
  /\ view' = "home"
  /\ UNCHANGED <<hasSession, gameStatus, gen, pendingOverTimers,
                 completedGames, recordedGames, sessionSaved, historyWritesForSession>>

StartSession ==
  /\ view \in {"setup", "summary"}
  /\ gen < MaxGen
  /\ view' = "game"
  /\ hasSession' = TRUE
  /\ gameStatus' = "playing"
  /\ gen' = gen + 1
  /\ pendingOverTimers' = IF CheckGen THEN {} ELSE pendingOverTimers
  /\ completedGames' = 0
  /\ recordedGames' = 0
  /\ sessionSaved' = FALSE
  /\ historyWritesForSession' = 0

EnterSuddenDeath ==
  /\ view = "game"
  /\ hasSession
  /\ gameStatus = "playing"
  /\ gameStatus' = "suddenDeath"
  /\ UNCHANGED <<view, hasSession, gen, pendingOverTimers,
                 completedGames, recordedGames, sessionSaved, historyWritesForSession>>

BankWinsGame ==
  /\ view = "game"
  /\ hasSession
  /\ gameStatus \in {"playing", "suddenDeath"}
  /\ completedGames < MaxGames
  /\ gameStatus' = "over"
  /\ completedGames' = completedGames + 1
  /\ recordedGames' = recordedGames + 1
  /\ pendingOverTimers' = pendingOverTimers \cup {gen}
  /\ UNCHANGED <<view, hasSession, gen, sessionSaved, historyWritesForSession>>

RapidDoubleBank ==
  /\ view = "game"
  /\ hasSession
  /\ gameStatus = "over"
  /\ IF AtomicOverGuard
     THEN UNCHANGED vars
     ELSE /\ recordedGames < MaxGames + 2
          /\ recordedGames' = recordedGames + 1
          /\ pendingOverTimers' = pendingOverTimers \cup {gen}
          /\ UNCHANGED <<view, hasSession, gameStatus, gen,
                         completedGames, sessionSaved, historyWritesForSession>>

FireOverTimer(t) ==
  /\ t \in pendingOverTimers
  /\ pendingOverTimers' = pendingOverTimers \ {t}
  /\ IF CheckGen
     THEN IF t = gen /\ view = "game" /\ hasSession /\ gameStatus = "over" /\ recordedGames >= 1
          THEN view' = "over"
          ELSE UNCHANGED view
     ELSE view' = "over"
  /\ UNCHANGED <<hasSession, gameStatus, gen, completedGames,
                 recordedGames, sessionSaved, historyWritesForSession>>

NextGame ==
  /\ view = "over"
  /\ hasSession
  /\ completedGames < MaxGames
  /\ gen < MaxGen
  /\ view' = "game"
  /\ gameStatus' = "playing"
  /\ gen' = gen + 1
  /\ pendingOverTimers' = IF CheckGen THEN {} ELSE pendingOverTimers
  /\ UNCHANGED <<hasSession, completedGames, recordedGames,
                 sessionSaved, historyWritesForSession>>

FinishSession ==
  /\ view = "over"
  /\ hasSession
  /\ view' = "summary"
  /\ IF ~sessionSaved /\ recordedGames > 0
     THEN /\ sessionSaved' = TRUE
          /\ historyWritesForSession' = historyWritesForSession + 1
     ELSE UNCHANGED <<sessionSaved, historyWritesForSession>>
  /\ UNCHANGED <<hasSession, gameStatus, gen, pendingOverTimers,
                 completedGames, recordedGames>>

QuitToHome ==
  /\ view = "game"
  /\ hasSession
  /\ gen < MaxGen
  /\ view' = "home"
  /\ hasSession' = FALSE
  /\ gameStatus' = "none"
  /\ gen' = gen + 1
  /\ pendingOverTimers' = IF CheckGen THEN {} ELSE pendingOverTimers
  /\ completedGames' = 0
  /\ recordedGames' = 0
  /\ sessionSaved' = FALSE
  /\ historyWritesForSession' = 0

ExitSummaryToHome ==
  /\ view = "summary"
  /\ hasSession
  /\ gen < MaxGen
  /\ view' = "home"
  /\ hasSession' = FALSE
  /\ gameStatus' = "none"
  /\ gen' = gen + 1
  /\ pendingOverTimers' = IF CheckGen THEN {} ELSE pendingOverTimers
  /\ completedGames' = 0
  /\ recordedGames' = 0
  /\ sessionSaved' = FALSE
  /\ historyWritesForSession' = 0

ReloadHydrate ==
  /\ gen < MaxGen
  /\ gen' = gen + 1
  /\ pendingOverTimers' = {}
  /\ view' = IF hasSession /\ gameStatus \in {"playing", "suddenDeath"} THEN "game" ELSE "home"
  /\ UNCHANGED <<hasSession, gameStatus, completedGames, recordedGames,
                 sessionSaved, historyWritesForSession>>

ResumeFromHome ==
  /\ view = "home"
  /\ hasSession
  /\ view' = IF gameStatus \in {"playing", "suddenDeath"}
             THEN "game"
             ELSE IF recordedGames > 0 THEN "summary" ELSE "home"
  /\ UNCHANGED <<hasSession, gameStatus, gen, pendingOverTimers,
                 completedGames, recordedGames, sessionSaved, historyWritesForSession>>

Next ==
  \/ OpenSetup
  \/ BackHomeFromSetup
  \/ StartSession
  \/ EnterSuddenDeath
  \/ BankWinsGame
  \/ RapidDoubleBank
  \/ (\E t \in pendingOverTimers : FireOverTimer(t))
  \/ NextGame
  \/ FinishSession
  \/ QuitToHome
  \/ ExitSummaryToHome
  \/ ReloadHydrate
  \/ ResumeFromHome

Spec == Init /\ [][Next]_vars

\* -------------------- SAFETY INVARIANTS --------------------

\* No user can ever be stranded on a view whose required session/game state is missing.
NoStrandedView ==
  /\ (view = "game") => (hasSession /\ gameStatus \in {"playing", "suddenDeath", "over"})
  /\ (view = "over") => (hasSession /\ gameStatus = "over" /\ recordedGames >= 1)
  /\ (view = "summary") => hasSession

\* Each completed game is recorded in session.games & gameWins at most once (and exactly once).
NoDuplicateGameRecord ==
  hasSession => (recordedGames = completedGames)

\* Finishing/archiving a session is strictly idempotent.
IdempotentSessionArchive ==
  historyWritesForSession <= 1

\* Session presence and gameStatus are always in lockstep.
ActiveSessionHasValidGame ==
  hasSession <=> (gameStatus /= "none")

=============================================================================
