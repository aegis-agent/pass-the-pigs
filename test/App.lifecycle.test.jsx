import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import React from "react";
import App, { Stepper, SetupScreen } from "../src/App.jsx";
import InstallPrompt, { exportGameState } from "../src/InstallPrompt.jsx";
import { K } from "../src/storage.js";
import { newGame, reduceGame } from "../src/engine.js";
import { baseRules } from "../src/presets.js";

function seedActiveSession(currentGame, extra = {}) {
  const roster = [
    { id: "p1", name: "Alice", avatar: "🦊", color: "#4F8FD6", gamesPlayed: 0, gamesWon: 0 },
    { id: "p2", name: "Bob", avatar: "🐸", color: "#2FA85A", gamesPlayed: 0, gamesWon: 0 },
  ];
  const session = {
    id: "sess-1",
    date: 1700000000000,
    ruleset: currentGame.ruleset,
    playerIds: ["p1", "p2"],
    order: ["p1", "p2"],
    gameWins: {},
    gamesPlayed: 0,
    games: [],
    currentGame,
    ...extra,
  };
  localStorage.setItem(K.ROSTER, JSON.stringify(roster));
  localStorage.setItem(K.ACTIVE, JSON.stringify(session));
  return { roster, session };
}

describe("App lifecycle, timers, generation guards & crash fixes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("completes a game without ReferenceError, ignores rapid double-Bank, and transitions to OverScreen at 650ms", async () => {
    const g = newGame(["p1", "p2"], baseRules({ type: "targetScore", target: 20 }));
    seedActiveSession(g);

    render(<App />);
    await act(async () => { await Promise.resolve(); });

    expect(screen.getByText(/Alice/)).toBeInTheDocument();

    // Tap Double Razorback (+20), then rapid double-click Bank in the same tick!
    fireEvent.click(screen.getByText("Double Razorback").closest("button"));
    const bankBtn = screen.getByRole("button", { name: /Bank 20 points/ });
    fireEvent.click(bankBtn);
    fireEvent.click(bankBtn); // rapid second click before 650ms transition

    // Still in game view before 650ms
    expect(screen.queryByText(/Alice wins!/)).not.toBeInTheDocument();

    // Advance past 650ms transition timer
    await act(async () => { vi.advanceTimersByTime(700); });

    // OverScreen rendered with EXACTLY 1 win recorded (no double-count, no ReferenceError!)
    expect(screen.getByText(/Alice wins!/)).toBeInTheDocument();
    const persisted = JSON.parse(localStorage.getItem(K.ACTIVE));
    expect(persisted.games).toHaveLength(1);
    expect(persisted.gamesPlayed).toBe(1);
    expect(persisted.gameWins.p1).toBe(1);

    // Finish session -> SummaryScreen + history saved idempotently
    fireEvent.click(screen.getByRole("button", { name: /Finish session/ }));
    expect(screen.getByText(/Session complete/)).toBeInTheDocument();
    const history = JSON.parse(localStorage.getItem(K.HISTORY));
    expect(history).toHaveLength(1);
  });

  it("cancels pending 650ms game-over timer when user quits mid-transition (no blank/hijacked screen)", async () => {
    const g = newGame(["p1", "p2"], baseRules({ type: "targetScore", target: 20 }));
    seedActiveSession(g);

    render(<App />);
    await act(async () => { await Promise.resolve(); });

    // Win game -> schedules 650ms game-over timer
    fireEvent.click(screen.getByText("Double Razorback").closest("button"));
    fireEvent.click(screen.getByRole("button", { name: /Bank 20 points/ }));

    // Quit BEFORE 650ms fires
    await act(async () => { vi.advanceTimersByTime(200); });
    fireEvent.click(screen.getByRole("button", { name: "Quit game" }));
    fireEvent.click(screen.getByRole("button", { name: /Quit to menu/ }));

    // Now on Home screen; advance timers well past 650ms
    expect(screen.getByText(/Tap the pigs/)).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(5000); });

    // Must STILL be on Home screen — never hijacked to OverScreen or blank!
    expect(screen.getByText(/Tap the pigs/)).toBeInTheDocument();
    expect(screen.queryByText(/wins!/)).not.toBeInTheDocument();
  });

  it("auto-resumes an in-progress suddenDeath game across reload and resolves it cleanly", async () => {
    let g = newGame(["p1", "p2"], baseRules({ type: "rounds", rounds: 1 }, { suddenDeath: true, piggyback: "wipeTotal" }));
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    expect(g.status).toBe("suddenDeath");
    seedActiveSession(g);

    render(<App />);
    await act(async () => { await Promise.resolve(); });

    // Should boot directly into GameScreen showing Sudden Death banner!
    expect(screen.getByText(/Sudden Death · Round 1/)).toBeInTheDocument();

    // Alice busts with Pig Out (0 pts), Bob banks Snouter (10 pts) -> Bob wins!
    fireEvent.click(screen.getByRole("button", { name: /Pig Out/ }));
    expect(screen.getByText(/Sudden Death · Round 1/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Snouter").closest("button"));
    fireEvent.click(screen.getByRole("button", { name: /Bank 10 points/ }));

    await act(async () => { vi.advanceTimersByTime(700); });
    expect(screen.getByText(/Bob wins!/)).toBeInTheDocument();
  });

  it("recovers cleanly from corrupted localStorage on boot without crashing", async () => {
    localStorage.setItem(K.ROSTER, '{"not": "an array"}');
    localStorage.setItem(K.HISTORY, "<<<invalid json");
    localStorage.setItem(K.ACTIVE, JSON.stringify({ currentGame: { ruleset: {}, status: "playing" } }));

    render(<App />);
    await act(async () => { await Promise.resolve(); });

    // Renders Home screen cleanly and purges corrupted active save
    expect(screen.getByText(/Pass The Pigs/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /New game/ })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(K.ACTIVE))).toBeNull();
  });

  it("Stepper respects max prop and optional chips (fixes max ReferenceError & firstN crash)", () => {
    const onChange = vi.fn();
    render(<Stepper value={3} onChange={onChange} step={1} min={1} max={3} />);
    fireEvent.click(screen.getByRole("button", { name: "+" }));
    expect(onChange).toHaveBeenCalledWith(3);
    fireEvent.click(screen.getByRole("button", { name: "–" }));
    expect(onChange).toHaveBeenCalledWith(2);
  });

  it("SetupScreen renders firstN custom mode cleanly without crashing", () => {
    const roster = [
      { id: "p1", name: "Alice", avatar: "🦊", color: "#4F8FD6", gamesPlayed: 0, gamesWon: 0 },
      { id: "p2", name: "Bob", avatar: "🐸", color: "#2FA85A", gamesPlayed: 0, gamesWon: 0 },
      { id: "p3", name: "Cara", avatar: "🐻", color: "#F4B740", gamesPlayed: 0, gamesWon: 0 },
    ];
    render(
      <SetupScreen
        roster={roster}
        saveRoster={vi.fn()}
        onBack={vi.fn()}
        onStart={vi.fn()}
        onManage={vi.fn()}
      />
    );
    fireEvent.click(screen.getByText(/Customize rules/));
    fireEvent.click(screen.getByRole("button", { name: "First N safe" }));
    expect(screen.getByText("Safe slots")).toBeInTheDocument();
  });

  it("InstallPrompt exportGameState executes cleanly and unmounts without timer errors", () => {
    localStorage.setItem(K.ROSTER, JSON.stringify([{ id: "1", name: "Alice" }]));
    const createObjUrl = vi.fn(() => "blob:test");
    const revokeObjUrl = vi.fn();
    globalThis.URL.createObjectURL = createObjUrl;
    globalThis.URL.revokeObjectURL = revokeObjUrl;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    expect(() => exportGameState()).not.toThrow();
    expect(createObjUrl).toHaveBeenCalledTimes(1);
    expect(revokeObjUrl).toHaveBeenCalledWith("blob:test");
    clickSpy.mockRestore();

    const { unmount } = render(<InstallPrompt gameJustFinished={true} />);
    unmount();
    vi.advanceTimersByTime(60000);
  });

  it("Finding 5: reloading on OverScreen exposes Resume results on HomeScreen and archives cleanly once", async () => {
    let g = newGame(["p1", "p2"], baseRules({ type: "targetScore", target: 20 }));
    g = reduceGame(g, { type: "ADD", key: "dbl_razorback" });
    g = reduceGame(g, { type: "BANK" });
    expect(g.status).toBe("over");
    seedActiveSession(g, {
      gamesPlayed: 1,
      gameWins: { p1: 1 },
      games: [{ n: 1, scores: g.scores, roundScores: g.roundScores, winnerId: "p1", loserId: null, eliminated: [] }],
      archived: false,
    });

    render(<App />);
    await act(async () => { await Promise.resolve(); });

    // HomeScreen offers Resume game 1 results
    const resumeBtn = screen.getByRole("button", { name: /Resume game 1 results/ });
    expect(resumeBtn).toBeInTheDocument();
    fireEvent.click(resumeBtn);

    // Enters OverScreen -> Finish session archives cleanly ONCE & clears K.ACTIVE
    expect(screen.getByText(/Alice wins!/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Finish session/ }));
    expect(screen.getByText(/Session complete/)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(K.HISTORY))).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(K.ACTIVE))).toBeNull();
  });

  it("Finding 4: SummaryScreen renders sanitized crafted roundScores without crashing", async () => {
    let g = newGame(["p1", "p2"], baseRules({ type: "targetScore", target: 20 }));
    g = reduceGame(g, { type: "ADD", key: "dbl_razorback" });
    g = reduceGame(g, { type: "BANK" });
    seedActiveSession(g, {
      gamesPlayed: 1,
      gameWins: { p1: 1 },
      games: [
        {
          n: 1,
          scores: { p1: 20, p2: 0 },
          roundScores: [
            { round: { bad: 1 }, scores: { p1: { boom: true }, p2: 50 } },
            { round: 1, scores: { p1: { boom: true }, p2: 50 } },
          ],
          winnerId: "p1",
          loserId: null,
          eliminated: [],
        },
      ],
    });

    render(<App />);
    await act(async () => { await Promise.resolve(); });

    fireEvent.click(screen.getByRole("button", { name: /Resume game 1 results/ }));
    fireEvent.click(screen.getByRole("button", { name: /Finish session/ }));
    expect(screen.getByText(/Session complete/)).toBeInTheDocument();
    expect(screen.getByText("G1R1")).toBeInTheDocument();
  });

  it("Finding 10: SetupScreen drops deleted roster players from picked and clamps firstN winCount", () => {
    const onStart = vi.fn();
    const roster4 = [
      { id: "p1", name: "Alice", avatar: "🦊", color: "#4F8FD6", gamesPlayed: 0, gamesWon: 0 },
      { id: "p2", name: "Bob", avatar: "🐸", color: "#2FA85A", gamesPlayed: 0, gamesWon: 0 },
      { id: "p3", name: "Cara", avatar: "🐻", color: "#F4B740", gamesPlayed: 0, gamesWon: 0 },
      { id: "p4", name: "Dan", avatar: "🐯", color: "#8C6BD9", gamesPlayed: 0, gamesWon: 0 },
    ];
    const { rerender } = render(
      <SetupScreen roster={roster4} saveRoster={vi.fn()} onBack={vi.fn()} onStart={onStart} onManage={vi.fn()} />
    );

    // Pick all 4 players, select First N safe -> winCount becomes 3
    fireEvent.click(screen.getByRole("button", { name: /Alice/ }));
    fireEvent.click(screen.getByRole("button", { name: /Bob/ }));
    fireEvent.click(screen.getByRole("button", { name: /Cara/ }));
    fireEvent.click(screen.getByRole("button", { name: /Dan/ }));
    fireEvent.click(screen.getByText(/Customize rules/));
    fireEvent.click(screen.getByRole("button", { name: "First N safe" }));

    // Unpick 2 players -> winCount MUST clamp to 1 on start!
    fireEvent.click(screen.getByRole("button", { name: /Cara/ }));
    fireEvent.click(screen.getByRole("button", { name: /Dan/ }));
    fireEvent.click(screen.getByRole("button", { name: /Start game/ }));
    expect(onStart).toHaveBeenCalledWith(
      ["p1", "p2"],
      expect.objectContaining({
        winCondition: expect.objectContaining({ winMode: "firstN", winCount: 1 }),
      })
    );

    // Delete Bob from roster prop -> picked automatically shrinks to 1 and Start disables!
    rerender(
      <SetupScreen roster={[roster4[0]]} saveRoster={vi.fn()} onBack={vi.fn()} onStart={onStart} onManage={vi.fn()} />
    );
    expect(screen.getByRole("button", { name: /Pick at least 2 players/ })).toBeDisabled();
  });

  it("Finding 11: HomeScreen detects iOS navigator.standalone for the import banner", async () => {
    const origStandalone = Object.getOwnPropertyDescriptor(window.navigator, "standalone");
    Object.defineProperty(window.navigator, "standalone", { value: true, configurable: true });
    try {
      render(<App />);
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByText(/Installed app detected/)).toBeInTheDocument();
    } finally {
      if (origStandalone) {
        Object.defineProperty(window.navigator, "standalone", origStandalone);
      } else {
        delete window.navigator.standalone;
      }
    }
  });
});
