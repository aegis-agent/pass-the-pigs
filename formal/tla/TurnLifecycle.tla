---------------------------- MODULE TurnLifecycle ----------------------------
\* Models: src/App.jsx, src/session.js, src/engine.js, src/storage.js
\*
\* Formal concurrency & lifecycle model of Pass The Pigs' React UI + session
\* reducer + game-over transition timers + storage reload/archival lifecycle.
\*
\* Captures four real production hazards (each falsified by a dedicated _Buggy cfg):
\*   1. Uncancelled 650ms game-over timer firing after Quit / NextGame ->
\*      forces view := "over" with session = null (blank screen) or hijacks
\*      an active next game (`CheckGen = FALSE` violates `NoStrandedView`).
\*   2. Stale-closure rapid double-Bank on winning turn ->
\*      records the same completed game twice in session.games and gameWins
\*      (`AtomicOverGuard = FALSE` violates `NoDuplicateGameRecord`).
\*   3. Reload resetting in-memory `sessionSaved` while leaving an archived
\*      session in `K.ACTIVE` -> second archive duplicates history & stats
\*      (`PersistArchiveGuard = FALSE` violates `IdempotentSessionArchive`).
\*   4. Reloading on `OverScreen` (or during the 650ms timer) then starting a
\*      new session without archiving the completed games -> silently drops
\*      completed games (`ArchiveBeforeOverwrite = FALSE` violates
\*      `NoLostCompletedSession`).
\*
\* With all four guards enabled (`TurnLifecycle_Fixed.cfg`), all invariants hold.

EXTENDS Naturals, FiniteSets

CONSTANTS
  MaxGen,                 \* Bound on monotonic lifecycle generation token
  MaxGames,               \* Bound on games per session
  CheckGen,               \* TRUE in fixed model; FALSE omits generation guard & timer cancel
  AtomicOverGuard,        \* TRUE in fixed model; FALSE allows rapid double-Bank re-recording
  PersistArchiveGuard,    \* TRUE in fixed model; FALSE loses archive idempotency across reload
  ArchiveBeforeOverwrite  \* TRUE in fixed model; FALSE drops unarchived completed games on overwrite

VARIABLES
  view,                   \* "home" | "setup" | "game" | "over" | "summary"
  hasSession,             \* BOOLEAN
  gameStatus,             \* "none" | "playing" | "suddenDeath" | "over"
  gen,                    \* 0..MaxGen (monotonic lifecycle generation)
  pendingOverTimers,      \* subset of 0..MaxGen (in-flight 650ms over-transition timers)
  completedGames,         \* 0..MaxGames (actual games finished in this session)
  recordedGames,          \* 0..(MaxGames + 2) (entries appended to session.games)
  sessionSaved,           \* BOOLEAN (in-memory flag, reset on HYDRATE)
  persistedArchived,      \* BOOLEAN (session.archived + history ID dedup across reload)
  historyWritesForSession,\* 0..2 (archive writes performed for current/last session)
  lostCompletedSession    \* BOOLEAN (TRUE if an unarchived session with games > 0 was dropped)

vars == <<view, hasSession, gameStatus, gen, pendingOverTimers,
          completedGames, recordedGames, sessionSaved, persistedArchived,
          historyWritesForSession, lostCompletedSession>>

Views == {"home", "setup", "game", "over", "summary"}
GameStatuses == {"none", "playing", "suddenDeath", "over"}

IncWrites(w) == IF w < 2 THEN w + 1 ELSE 2

TypeOK ==
  /\ view \in Views
  /\ hasSession \in BOOLEAN
  /\ gameStatus \in GameStatuses
  /\ gen \in 0..MaxGen
  /\ pendingOverTimers \subseteq (0..MaxGen)
  /\ completedGames \in 0..MaxGames
  /\ recordedGames \in 0..(MaxGames + 2)
  /\ sessionSaved \in BOOLEAN
  /\ persistedArchived \in BOOLEAN
  /\ historyWritesForSession \in 0..2
  /\ lostCompletedSession \in BOOLEAN

Init ==
  /\ view = "home"
  /\ hasSession = FALSE
  /\ gameStatus = "none"
  /\ gen = 0
  /\ pendingOverTimers = {}
  /\ completedGames = 0
  /\ recordedGames = 0
  /\ sessionSaved = FALSE
  /\ persistedArchived = FALSE
  /\ historyWritesForSession = 0
  /\ lostCompletedSession = FALSE

OpenSetup ==
  /\ view = "home"
  /\ view' = "setup"
  /\ UNCHANGED <<hasSession, gameStatus, gen, pendingOverTimers,
                 completedGames, recordedGames, sessionSaved, persistedArchived,
                 historyWritesForSession, lostCompletedSession>>

BackHomeFromSetup ==
  /\ view = "setup"
  /\ view' = "home"
  /\ UNCHANGED <<hasSession, gameStatus, gen, pendingOverTimers,
                 completedGames, recordedGames, sessionSaved, persistedArchived,
                 historyWritesForSession, lostCompletedSession>>

StartSession ==
  /\ view \in {"setup", "summary"}
  /\ gen < MaxGen
  /\ LET hadUnarchived ==
           hasSession /\ recordedGames > 0 /\ historyWritesForSession = 0
     IN
     /\ lostCompletedSession' =
          IF hadUnarchived /\ ~ArchiveBeforeOverwrite
          THEN TRUE
          ELSE lostCompletedSession
  /\ view' = "game"
  /\ hasSession' = TRUE
  /\ gameStatus' = "playing"
  /\ gen' = gen + 1
  /\ pendingOverTimers' = IF CheckGen THEN {} ELSE pendingOverTimers
  /\ completedGames' = 0
  /\ recordedGames' = 0
  /\ sessionSaved' = FALSE
  /\ persistedArchived' = FALSE
  /\ historyWritesForSession' = 0

EnterSuddenDeath ==
  /\ view = "game"
  /\ hasSession
  /\ gameStatus = "playing"
  /\ gameStatus' = "suddenDeath"
  /\ UNCHANGED <<view, hasSession, gen, pendingOverTimers,
                 completedGames, recordedGames, sessionSaved, persistedArchived,
                 historyWritesForSession, lostCompletedSession>>

BankWinsGame ==
  /\ view = "game"
  /\ hasSession
  /\ gameStatus \in {"playing", "suddenDeath"}
  /\ completedGames < MaxGames
  /\ gameStatus' = "over"
  /\ completedGames' = completedGames + 1
  /\ recordedGames' = recordedGames + 1
  /\ pendingOverTimers' = pendingOverTimers \cup {gen}
  /\ UNCHANGED <<view, hasSession, gen, sessionSaved, persistedArchived,
                 historyWritesForSession, lostCompletedSession>>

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
                         completedGames, sessionSaved, persistedArchived,
                         historyWritesForSession, lostCompletedSession>>

FireOverTimer(t) ==
  /\ t \in pendingOverTimers
  /\ pendingOverTimers' = pendingOverTimers \ {t}
  /\ IF CheckGen
     THEN IF t = gen /\ view = "game" /\ hasSession /\ gameStatus = "over" /\ recordedGames >= 1
          THEN view' = "over"
          ELSE UNCHANGED view
     ELSE view' = "over"
  /\ UNCHANGED <<hasSession, gameStatus, gen, completedGames,
                 recordedGames, sessionSaved, persistedArchived,
                 historyWritesForSession, lostCompletedSession>>

NextGame ==
  /\ view = "over"
  /\ hasSession
  /\ ~persistedArchived
  /\ completedGames < MaxGames
  /\ gen < MaxGen
  /\ view' = "game"
  /\ gameStatus' = "playing"
  /\ gen' = gen + 1
  /\ pendingOverTimers' = IF CheckGen THEN {} ELSE pendingOverTimers
  /\ UNCHANGED <<hasSession, completedGames, recordedGames,
                 sessionSaved, persistedArchived, historyWritesForSession,
                 lostCompletedSession>>

FinishSession ==
  /\ view = "over"
  /\ hasSession
  /\ view' = "summary"
  /\ IF recordedGames > 0 /\ ~sessionSaved /\ (~PersistArchiveGuard \/ ~persistedArchived)
     THEN /\ sessionSaved' = TRUE
          /\ persistedArchived' = IF PersistArchiveGuard THEN TRUE ELSE persistedArchived
          /\ historyWritesForSession' = IncWrites(historyWritesForSession)
     ELSE UNCHANGED <<sessionSaved, persistedArchived, historyWritesForSession>>
  /\ UNCHANGED <<hasSession, gameStatus, gen, pendingOverTimers,
                 completedGames, recordedGames, lostCompletedSession>>

\* Models QUIT_GAME: archives any unarchived completed games before returning to home.
QuitToHome ==
  /\ view = "game"
  /\ hasSession
  /\ gen < MaxGen
  /\ LET willArchive ==
           recordedGames > 0 /\ ~sessionSaved /\ (~PersistArchiveGuard \/ ~persistedArchived)
     IN
     /\ historyWritesForSession' =
          IF willArchive THEN IncWrites(historyWritesForSession) ELSE historyWritesForSession
  /\ view' = "home"
  /\ hasSession' = FALSE
  /\ gameStatus' = "none"
  /\ gen' = gen + 1
  /\ pendingOverTimers' = IF CheckGen THEN {} ELSE pendingOverTimers
  /\ completedGames' = 0
  /\ recordedGames' = 0
  /\ sessionSaved' = FALSE
  /\ persistedArchived' = FALSE
  /\ UNCHANGED lostCompletedSession

\* Models EXIT_TO_HOME from SummaryScreen: archives if unarchived before clearing session.
ExitSummaryToHome ==
  /\ view = "summary"
  /\ hasSession
  /\ gen < MaxGen
  /\ LET hadUnarchived == recordedGames > 0 /\ historyWritesForSession = 0
     IN
     /\ IF hadUnarchived /\ ArchiveBeforeOverwrite
        THEN /\ historyWritesForSession' = IncWrites(historyWritesForSession)
             /\ UNCHANGED lostCompletedSession
        ELSE IF hadUnarchived /\ ~ArchiveBeforeOverwrite
             THEN /\ lostCompletedSession' = TRUE
                  /\ UNCHANGED historyWritesForSession
             ELSE UNCHANGED <<historyWritesForSession, lostCompletedSession>>
  /\ view' = "home"
  /\ hasSession' = FALSE
  /\ gameStatus' = "none"
  /\ gen' = gen + 1
  /\ pendingOverTimers' = IF CheckGen THEN {} ELSE pendingOverTimers
  /\ completedGames' = 0
  /\ recordedGames' = 0
  /\ sessionSaved' = FALSE
  /\ persistedArchived' = FALSE

\* Models browser reload + HYDRATE:
\*   - In-memory `sessionSaved` always resets to FALSE.
\*   - When PersistArchiveGuard = TRUE, already-archived sessions (`persistedArchived`)
\*     are cleared from K.ACTIVE on archive/hydrate so they never re-archive.
\*   - Live games auto-resume to "game"; unarchived finished games land on "home".
ReloadHydrate ==
  /\ gen < MaxGen
  /\ gen' = gen + 1
  /\ pendingOverTimers' = {}
  /\ sessionSaved' = FALSE
  /\ IF hasSession /\ PersistArchiveGuard /\ persistedArchived
     THEN /\ view' = "home"
          /\ hasSession' = FALSE
          /\ gameStatus' = "none"
          /\ completedGames' = 0
          /\ recordedGames' = 0
          /\ persistedArchived' = FALSE
          /\ UNCHANGED <<historyWritesForSession, lostCompletedSession>>
     ELSE /\ view' = IF hasSession /\ gameStatus \in {"playing", "suddenDeath"}
                     THEN "game"
                     ELSE "home"
          /\ UNCHANGED <<hasSession, gameStatus, completedGames, recordedGames,
                         persistedArchived, historyWritesForSession, lostCompletedSession>>

\* Models HomeScreen Resume button + RESUME_SESSION (exact UI & reducer guard):
\*   - Live game -> "game"
\*   - Unarchived finished game (gameStatus = "over" /\ recordedGames > 0) -> "over"
ResumeFromHome ==
  /\ view = "home"
  /\ hasSession
  /\ (gameStatus \in {"playing", "suddenDeath"}
      \/ (gameStatus = "over" /\ recordedGames > 0 /\ (~PersistArchiveGuard \/ ~persistedArchived)))
  /\ view' = IF gameStatus \in {"playing", "suddenDeath"} THEN "game" ELSE "over"
  /\ UNCHANGED <<hasSession, gameStatus, gen, pendingOverTimers,
                 completedGames, recordedGames, sessionSaved, persistedArchived,
                 historyWritesForSession, lostCompletedSession>>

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

\* Finishing/archiving a session is strictly idempotent (even across browser reloads).
IdempotentSessionArchive ==
  historyWritesForSession <= 1

\* Completed games in an active session are never silently dropped on overwrite/exit.
NoLostCompletedSession ==
  ~lostCompletedSession

\* Session presence and gameStatus are always in lockstep.
ActiveSessionHasValidGame ==
  hasSession <=> (gameStatus /= "none")

=============================================================================
