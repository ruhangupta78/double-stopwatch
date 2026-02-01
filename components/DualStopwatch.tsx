"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";

type Mode = "lockedIn" | "resting";

type PersistedState = {
  lockedInMs: number; // accumulated (committed)
  restingMs: number; // accumulated (committed)
  running: boolean;
  activeMode: Mode;
  lastStartEpochMs: number | null; // when the currently-running session began
};

const STORAGE_KEY = "dual-stopwatch:v2";

function clampNonNeg(n: unknown) {
  const x = typeof n === "number" ? n : Number(n);
  return Number.isFinite(x) && x >= 0 ? x : 0;
}

function formatTime(msTotal: number) {
  const ms = Math.floor(msTotal % 1000);
  const totalSeconds = Math.floor(msTotal / 1000);
  const s = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const m = totalMinutes % 60;
  const h = Math.floor(totalMinutes / 60);

  const pad2 = (x: number) => String(x).padStart(2, "0");
  const pad3 = (x: number) => String(x).padStart(3, "0");
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}.${pad3(ms)}`;
}

function loadState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        lockedInMs: 0,
        restingMs: 0,
        running: false,
        activeMode: "lockedIn",
        lastStartEpochMs: null,
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    return {
      lockedInMs: clampNonNeg(parsed.lockedInMs ?? 0),
      restingMs: clampNonNeg(parsed.restingMs ?? 0),
      running: Boolean(parsed.running ?? false),
      activeMode: parsed.activeMode === "resting" ? "resting" : "lockedIn",
      lastStartEpochMs:
        typeof parsed.lastStartEpochMs === "number" ? parsed.lastStartEpochMs : null,
    };
  } catch {
    return {
      lockedInMs: 0,
      restingMs: 0,
      running: false,
      activeMode: "lockedIn",
      lastStartEpochMs: null,
    };
  }
}

function saveState(s: PersistedState) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
}

function cn(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

function clampPct(p: number) {
  if (!Number.isFinite(p)) return 0;
  return Math.max(0, Math.min(100, p));
}

/**
 * Important anti-glitch design:
 * - We never update "accumulated" timers on every animation frame.
 * - We keep accumulated totals in state (committed).
 * - When running, we keep start time in a ref and derive displayed time from (now - startRef).
 * This avoids drift, re-render loops, and mode-switch edge cases.
 */
export default function DualStopwatch() {
  const [hydrated, setHydrated] = useState(false);

  // Committed totals (saved)
  const [lockedInMs, setLockedInMs] = useState(0);
  const [restingMs, setRestingMs] = useState(0);

  const [running, setRunning] = useState(false);
  const [activeMode, setActiveMode] = useState<Mode>("lockedIn");

  // Tick used only to refresh the display while running
  const [nowTick, setNowTick] = useState(0);

  // Refs to prevent UI glitches
  const startEpochRef = useRef<number | null>(null);
  const runningRef = useRef(false);
  const modeRef = useRef<Mode>("lockedIn");
  const totalsRef = useRef({ locked: 0, rest: 0 });

  // Keep refs in sync (no dependency loops)
  useEffect(() => {
    runningRef.current = running;
  }, [running]);
  useEffect(() => {
    modeRef.current = activeMode;
  }, [activeMode]);
  useEffect(() => {
    totalsRef.current = { locked: lockedInMs, rest: restingMs };
  }, [lockedInMs, restingMs]);

  // Hydrate
  useEffect(() => {
    const s = loadState();

    // Catch-up if it was running when tab closed
    if (s.running && typeof s.lastStartEpochMs === "number") {
      const now = Date.now();
      const delta = Math.max(0, now - s.lastStartEpochMs);
      if (s.activeMode === "lockedIn") s.lockedInMs += delta;
      else s.restingMs += delta;

      // We consider it still running, and set a fresh anchor from now
      s.lastStartEpochMs = now;
      saveState(s);

      startEpochRef.current = now;
    } else {
      startEpochRef.current = null;
    }

    setLockedInMs(s.lockedInMs);
    setRestingMs(s.restingMs);
    setRunning(s.running);
    setActiveMode(s.activeMode);

    // If it was running but had no valid anchor, ensure it's paused
    if (s.running && typeof s.lastStartEpochMs !== "number") {
      setRunning(false);
    }

    setHydrated(true);
  }, []);

  // Persist (stable, no glitches)
  useEffect(() => {
    if (!hydrated) return;

    const lastStartEpochMs = running ? startEpochRef.current : null;
    saveState({
      lockedInMs,
      restingMs,
      running,
      activeMode,
      lastStartEpochMs,
    });
  }, [hydrated, lockedInMs, restingMs, running, activeMode]);

  // Animation loop ONLY for display while running
  useEffect(() => {
    if (!hydrated) return;

    let rafId: number | null = null;
    let lastPaint = 0;

    const loop = () => {
      // If not running, no need to repaint continuously
      if (!runningRef.current) return;

      const now = performance.now();
      // Throttle repaints to ~60fps; you can lower to 30fps by using 33ms
      if (now - lastPaint >= 16) {
        lastPaint = now;
        setNowTick(Date.now());
      }

      rafId = requestAnimationFrame(loop);
    };

    if (running) {
      setNowTick(Date.now());
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [hydrated, running]);

  // Derived displayed totals (committed + current session elapsed)
  const { displayLocked, displayRest } = useMemo(() => {
    const baseLocked = lockedInMs;
    const baseRest = restingMs;

    if (!running || startEpochRef.current == null) {
      return { displayLocked: baseLocked, displayRest: baseRest };
    }

    const delta = Math.max(0, (nowTick || Date.now()) - startEpochRef.current);
    if (activeMode === "lockedIn") {
      return { displayLocked: baseLocked + delta, displayRest: baseRest };
    }
    return { displayLocked: baseLocked, displayRest: baseRest + delta };
  }, [lockedInMs, restingMs, running, activeMode, nowTick]);

  const totalMs = displayLocked + displayRest;

  const lockedPct = totalMs > 0 ? (displayLocked / totalMs) * 100 : 0;
  const restPct = totalMs > 0 ? (displayRest / totalMs) * 100 : 0;

  const statusLabel = running
    ? `Running • ${activeMode === "lockedIn" ? "Locked in" : "Resting"}`
    : "Paused";

  function commitElapsedAndClearAnchor() {
    if (!runningRef.current) return;

    const start = startEpochRef.current;
    if (start == null) return;

    const delta = Math.max(0, Date.now() - start);
    if (delta <= 0) {
      startEpochRef.current = null;
      return;
    }

    // Commit to the appropriate base timer using refs (prevents stale closures)
    const mode = modeRef.current;
    if (mode === "lockedIn") {
      setLockedInMs((prev) => prev + delta);
    } else {
      setRestingMs((prev) => prev + delta);
    }

    startEpochRef.current = null;
  }

  const onStartPause = () => {
    if (!hydrated) return;

    if (!running) {
      // Start running
      startEpochRef.current = Date.now();
      setRunning(true);
      return;
    }

    // Pause: commit elapsed, then stop
    commitElapsedAndClearAnchor();
    setRunning(false);
  };

  const onSwitchMode = (nextMode: Mode) => {
    if (!hydrated) return;
    if (nextMode === activeMode) return;

    if (running) {
      // Commit elapsed to the current mode, then switch & restart anchor immediately
      commitElapsedAndClearAnchor();
      setActiveMode(nextMode);
      startEpochRef.current = Date.now();
      setNowTick(Date.now());
      return;
    }

    setActiveMode(nextMode);
  };

  const onReset = () => {
    if (!hydrated) return;

    // Stop and clear everything deterministically (no leftover anchors)
    startEpochRef.current = null;
    setRunning(false);
    setActiveMode("lockedIn");
    setLockedInMs(0);
    setRestingMs(0);
    setNowTick(Date.now());
  };

  const onSwitch = () => onSwitchMode(activeMode === "lockedIn" ? "resting" : "lockedIn");

  const ariaMode = activeMode === "lockedIn" ? "Locked in" : "Resting";

  return (
    <div className="relative min-h-screen overflow-hidden bg-[radial-gradient(1200px_600px_at_50%_-10%,rgba(16,185,129,0.18),transparent_60%),radial-gradient(900px_500px_at_100%_10%,rgba(59,130,246,0.16),transparent_55%),radial-gradient(800px_500px_at_0%_20%,rgba(244,63,94,0.10),transparent_55%),linear-gradient(to_bottom,rgba(9,9,11,1),rgba(3,3,4,1))] text-zinc-50">
      {/* ambient blur blobs */}
      <div className="pointer-events-none absolute -top-32 left-1/2 h-[520px] w-[520px] -translate-x-1/2 rounded-full bg-emerald-500/10 blur-3xl" />
      <div className="pointer-events-none absolute -right-40 top-24 h-[520px] w-[520px] rounded-full bg-blue-500/10 blur-3xl" />
      <div className="pointer-events-none absolute -left-44 top-56 h-[480px] w-[480px] rounded-full bg-rose-500/10 blur-3xl" />

      <div className="mx-auto max-w-4xl px-4 py-10 sm:py-14">
        {/* Header */}
        <header className="mb-8 sm:mb-10">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
                Dual Stopwatch
              </h1>
              <p className="mt-2 text-sm text-zinc-300">
                Track focus vs rest with millisecond precision. Saves automatically.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <StatusPill running={running} label={statusLabel} />
              <div className="hidden sm:block">
                <ModeSegment
                  activeMode={activeMode}
                  onSelect={onSwitchMode}
                  disabled={!hydrated}
                />
              </div>
            </div>
          </div>

          {/* Mobile mode selector */}
          <div className="mt-4 sm:hidden">
            <ModeSegment activeMode={activeMode} onSelect={onSwitchMode} disabled={!hydrated} />
          </div>
        </header>

        {/* Main layout */}
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Left: Cards */}
          <div className="grid gap-4 lg:col-span-7">
            <TimerCard
              title="Locked in"
              subtitle="Deep work time"
              accent="emerald"
              active={activeMode === "lockedIn"}
              running={running}
              valueMs={displayLocked}
              pct={lockedPct}
              onSelect={() => onSwitchMode("lockedIn")}
            />

            <TimerCard
              title="Resting"
              subtitle="Recovery time"
              accent="blue"
              active={activeMode === "resting"}
              running={running}
              valueMs={displayRest}
              pct={restPct}
              onSelect={() => onSwitchMode("resting")}
            />
          </div>

          {/* Right: Controls + Summary */}
          <div className="lg:col-span-5">
            <Panel>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-xs uppercase tracking-wide text-zinc-300">
                    Active mode
                  </div>
                  <div className="mt-1 text-lg font-semibold text-white">
                    {ariaMode}
                  </div>
                  <div className="mt-1 text-sm text-zinc-300">
                    {running ? "Timing in real time" : "Ready when you are"}
                  </div>
                </div>

                <div
                  className={cn(
                    "h-10 w-10 rounded-2xl border border-white/10 bg-white/5 backdrop-blur",
                    running && (activeMode === "lockedIn"
                      ? "shadow-[0_0_0_1px_rgba(16,185,129,0.25),0_0_30px_rgba(16,185,129,0.18)]"
                      : "shadow-[0_0_0_1px_rgba(59,130,246,0.25),0_0_30px_rgba(59,130,246,0.18)]")
                  )}
                  aria-hidden="true"
                />
              </div>

              {/* Controls */}
              <div className="mt-5 rounded-2xl border border-white/10 bg-white/5 p-2 backdrop-blur">
                <div className="grid grid-cols-3 gap-2">
                  <ActionButton
                    disabled={!hydrated}
                    variant={running ? "warn" : "primary"}
                    onClick={onStartPause}
                    label={running ? "Pause" : "Start"}
                    sublabel={running ? "Commit time" : "Begin timing"}
                  />
                  <ActionButton
                    disabled={!hydrated}
                    variant="secondary"
                    onClick={onSwitch}
                    label="Switch"
                    sublabel="Swap mode"
                  />
                  <ActionButton
                    disabled={!hydrated}
                    variant="danger"
                    onClick={onReset}
                    label="Reset"
                    sublabel="Clear all"
                  />
                </div>
              </div>

              {/* Total */}
              <div className="mt-5">
                <div className="flex items-end justify-between">
                  <div>
                    <div className="text-xs uppercase tracking-wide text-zinc-300">
                      Total
                    </div>
                    <div
                      className={cn(
                        "mt-1 font-mono text-2xl tracking-wide text-white",
                        running &&
                          "drop-shadow-[0_0_18px_rgba(255,255,255,0.08)]"
                      )}
                    >
                      {formatTime(totalMs)}
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-xs text-zinc-400">Split</div>
                    <div className="mt-1 text-sm text-zinc-200">
                      {lockedPct.toFixed(1)}% / {restPct.toFixed(1)}%
                    </div>
                  </div>
                </div>

                {/* Stacked ratio bar */}
                <div className="mt-4 overflow-hidden rounded-full border border-white/10 bg-white/5">
                  <div className="flex h-3 w-full">
                    <div
                      className="h-full bg-emerald-400/70 transition-[width] duration-500 ease-out"
                      style={{ width: `${clampPct(lockedPct)}%` }}
                      aria-label={`Locked in ${lockedPct.toFixed(1)}%`}
                    />
                    <div
                      className="h-full bg-blue-400/70 transition-[width] duration-500 ease-out"
                      style={{ width: `${clampPct(restPct)}%` }}
                      aria-label={`Resting ${restPct.toFixed(1)}%`}
                    />
                  </div>
                </div>

                <div className="mt-3 flex justify-between text-xs text-zinc-300">
                  <span className="inline-flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-emerald-400/80" />
                    Locked in: {formatTime(displayLocked)}
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-blue-400/80" />
                    Resting: {formatTime(displayRest)}
                  </span>
                </div>

                <div className="mt-4 rounded-2xl border border-white/10 bg-white/5 p-4 text-xs text-zinc-300 backdrop-blur">
                  <div className="font-medium text-zinc-200">No-glitch guarantee</div>
                  <ul className="mt-2 list-disc pl-4 text-zinc-300/90">
                    <li>Timers don’t “jump” when switching modes.</li>
                    <li>Accurate catch-up after refresh/close.</li>
                    <li>No per-frame state accumulation drift.</li>
                  </ul>
                </div>
              </div>
            </Panel>

            <div className="mt-4 text-xs text-zinc-500">
              Stored locally in your browser (localStorage).
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ----------------------------- UI Components ----------------------------- */

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-white/5 p-5 shadow-2xl shadow-black/40 backdrop-blur-xl">
      {/* subtle top highlight */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-white/10 to-transparent" />
      <div className="relative">{children}</div>
    </div>
  );
}

function StatusPill({ running, label }: { running: boolean; label: string }) {
  return (
    <div
      className={cn(
        "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium backdrop-blur",
        "border-white/10 bg-white/5 text-zinc-200"
      )}
      aria-live="polite"
    >
      <span
        className={cn(
          "h-2.5 w-2.5 rounded-full",
          running ? "bg-emerald-400 animate-pulse" : "bg-zinc-500"
        )}
        aria-hidden="true"
      />
      <span>{label}</span>
    </div>
  );
}

function ModeSegment({
  activeMode,
  onSelect,
  disabled,
}: {
  activeMode: Mode;
  onSelect: (m: Mode) => void;
  disabled?: boolean;
}) {
  return (
    <div className="inline-flex rounded-2xl border border-white/10 bg-white/5 p-1 backdrop-blur">
      <SegmentButton
        disabled={disabled}
        active={activeMode === "lockedIn"}
        onClick={() => onSelect("lockedIn")}
        label="Locked in"
      />
      <SegmentButton
        disabled={disabled}
        active={activeMode === "resting"}
        onClick={() => onSelect("resting")}
        label="Resting"
      />
    </div>
  );
}

function SegmentButton({
  active,
  onClick,
  label,
  disabled,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "rounded-2xl px-4 py-2 text-sm font-semibold transition-all",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30",
        disabled && "opacity-60 cursor-not-allowed",
        active
          ? "bg-white/12 text-white shadow-[0_0_0_1px_rgba(255,255,255,0.10)]"
          : "text-zinc-300 hover:bg-white/8"
      )}
    >
      {label}
    </button>
  );
}

function ActionButton({
  variant,
  onClick,
  label,
  sublabel,
  disabled,
}: {
  variant: "primary" | "secondary" | "danger" | "warn";
  onClick: () => void;
  label: string;
  sublabel: string;
  disabled?: boolean;
}) {
  const styles =
    variant === "primary"
      ? "bg-emerald-500/18 hover:bg-emerald-500/26 text-emerald-50"
      : variant === "warn"
      ? "bg-amber-500/18 hover:bg-amber-500/26 text-amber-50"
      : variant === "danger"
      ? "bg-rose-500/18 hover:bg-rose-500/26 text-rose-50"
      : "bg-white/8 hover:bg-white/12 text-zinc-50";

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "group relative w-full rounded-2xl border border-white/10 p-3 text-left transition-all active:scale-[0.99]",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-white/25",
        "shadow-lg shadow-black/20",
        styles,
        disabled && "opacity-60 cursor-not-allowed hover:bg-inherit"
      )}
    >
      <div className="text-sm font-semibold">{label}</div>
      <div className="mt-0.5 text-[11px] text-white/70">{sublabel}</div>
      <div className="pointer-events-none absolute inset-0 rounded-2xl opacity-0 transition-opacity group-hover:opacity-100 bg-gradient-to-b from-white/8 to-transparent" />
    </button>
  );
}

function TimerCard({
  title,
  subtitle,
  active,
  running,
  valueMs,
  pct,
  onSelect,
  accent,
}: {
  title: string;
  subtitle: string;
  active: boolean;
  running: boolean;
  valueMs: number;
  pct: number;
  onSelect: () => void;
  accent: "emerald" | "blue";
}) {
  const isEmerald = accent === "emerald";
  const glow = isEmerald
    ? "shadow-[0_0_0_1px_rgba(16,185,129,0.25),0_0_45px_rgba(16,185,129,0.12)]"
    : "shadow-[0_0_0_1px_rgba(59,130,246,0.25),0_0_45px_rgba(59,130,246,0.12)]";

  const badge = isEmerald
    ? active
      ? "bg-emerald-500/18 text-emerald-100"
      : "bg-emerald-500/10 text-emerald-100/80"
    : active
    ? "bg-blue-500/18 text-blue-100"
    : "bg-blue-500/10 text-blue-100/80";

  const progressBg = isEmerald
    ? "bg-emerald-400/70"
    : "bg-blue-400/70";

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "relative overflow-hidden rounded-3xl border p-5 text-left transition-all duration-300",
        "shadow-2xl shadow-black/35 backdrop-blur-xl",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-white/25",
        active ? cn("border-white/18 bg-white/7", glow, "scale-[1.01]") : "border-white/10 bg-white/5 hover:bg-white/8"
      )}
    >
      {/* top sheen */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-white/10 to-transparent" />

      {/* decorative corner blob */}
      <div
        className={cn(
          "pointer-events-none absolute -right-20 -top-20 h-56 w-56 rounded-full blur-3xl",
          isEmerald ? "bg-emerald-500/18" : "bg-blue-500/18"
        )}
      />

      <div className="relative">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-xs uppercase tracking-wide text-zinc-300">
              {title}
            </div>
            <div className="mt-1 text-sm text-zinc-400">{subtitle}</div>

            <div
              className={cn(
                "mt-4 font-mono text-3xl tracking-wide text-white",
                active && running && (isEmerald
                  ? "drop-shadow-[0_0_18px_rgba(16,185,129,0.18)]"
                  : "drop-shadow-[0_0_18px_rgba(59,130,246,0.18)]")
              )}
            >
              {formatTime(valueMs)}
            </div>
          </div>

          <div className="flex flex-col items-end gap-2">
            <span className={cn("rounded-full border border-white/10 px-2.5 py-1 text-xs font-medium", badge)}>
              {active ? (running ? "Live" : "Active") : "Tap to activate"}
            </span>

            <span className="text-xs text-zinc-400">{pct.toFixed(1)}%</span>
          </div>
        </div>

        <div className="mt-5">
          <div className="h-2.5 w-full overflow-hidden rounded-full border border-white/10 bg-white/5">
            <div
              className={cn("h-full transition-[width] duration-500 ease-out", progressBg)}
              style={{ width: `${clampPct(pct)}%` }}
            />
          </div>

          <div className="mt-3 flex items-center justify-between text-xs text-zinc-400">
            <span>{active ? "Currently selected" : "Not selected"}</span>
            <span className="font-medium text-zinc-300">
              {active ? "Press Switch to toggle" : "Click to select"}
            </span>
          </div>
        </div>
      </div>
    </button>
  );
}
