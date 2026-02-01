"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";

type Mode = "lockedIn" | "resting";

type PersistedState = {
  lockedInMs: number;
  restingMs: number;
  running: boolean;
  activeMode: Mode;
  lastStartEpochMs: number | null;
};

const STORAGE_KEY = "dual-stopwatch:v3";

/* ----------------------------- Utilities ----------------------------- */

const MIN_REFLECTION_WORDS = 20;


function clampNonNeg(n: unknown) {
  const x = typeof n === "number" ? n : Number(n);
  return Number.isFinite(x) && x >= 0 ? x : 0;
}

function clampPct(p: number) {
  return Math.max(0, Math.min(100, Number.isFinite(p) ? p : 0));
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

function wordCount(text: string) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function loadState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) throw new Error();
    const p = JSON.parse(raw);
    return {
      lockedInMs: clampNonNeg(p.lockedInMs),
      restingMs: clampNonNeg(p.restingMs),
      running: Boolean(p.running),
      activeMode: p.activeMode === "resting" ? "resting" : "lockedIn",
      lastStartEpochMs:
        typeof p.lastStartEpochMs === "number" ? p.lastStartEpochMs : null,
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

function cn(...c: Array<string | false | null | undefined>) {
  return c.filter(Boolean).join(" ");
}

/* ----------------------------- Component ----------------------------- */

export default function DualStopwatch() {
  const [hydrated, setHydrated] = useState(false);

  const [lockedInMs, setLockedInMs] = useState(0);
  const [restingMs, setRestingMs] = useState(0);
  const [running, setRunning] = useState(false);
  const [activeMode, setActiveMode] = useState<Mode>("lockedIn");

  const startRef = useRef<number | null>(null);
  const modeRef = useRef<Mode>("lockedIn");
  const [tick, setTick] = useState(0);

  /* Reset confirmation */
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [reflection, setReflection] = useState("");

  useEffect(() => {
    modeRef.current = activeMode;
  }, [activeMode]);

  /* Hydration */
  useEffect(() => {
    const s = loadState();
    if (s.running && s.lastStartEpochMs) {
      const delta = Date.now() - s.lastStartEpochMs;
      if (s.activeMode === "lockedIn") s.lockedInMs += delta;
      else s.restingMs += delta;
      startRef.current = Date.now();
    }
    setLockedInMs(s.lockedInMs);
    setRestingMs(s.restingMs);
    setRunning(s.running);
    setActiveMode(s.activeMode);
    setHydrated(true);
  }, []);

  /* Persist */
  useEffect(() => {
    if (!hydrated) return;
    saveState({
      lockedInMs,
      restingMs,
      running,
      activeMode,
      lastStartEpochMs: running ? startRef.current : null,
    });
  }, [hydrated, lockedInMs, restingMs, running, activeMode]);

  /* RAF repaint */
  useEffect(() => {
    if (!running) return;
    let raf: number;
    const loop = () => {
      setTick(Date.now());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [running]);

  const { displayLocked, displayRest } = useMemo(() => {
    if (!running || !startRef.current) {
      return { displayLocked: lockedInMs, displayRest: restingMs };
    }
    const delta = tick - startRef.current;
    return activeMode === "lockedIn"
      ? { displayLocked: lockedInMs + delta, displayRest: restingMs }
      : { displayLocked: lockedInMs, displayRest: restingMs + delta };
  }, [lockedInMs, restingMs, running, activeMode, tick]);

  const totalMs = displayLocked + displayRest;
  const lockedPct = totalMs ? (displayLocked / totalMs) * 100 : 0;
  const restPct = totalMs ? (displayRest / totalMs) * 100 : 0;

  function commit() {
    if (!startRef.current) return;
    const delta = Date.now() - startRef.current;
    if (modeRef.current === "lockedIn") setLockedInMs(v => v + delta);
    else setRestingMs(v => v + delta);
    startRef.current = null;
  }

  function toggleRun() {
    if (!running) {
      startRef.current = Date.now();
      setRunning(true);
    } else {
      commit();
      setRunning(false);
    }
  }

  function switchMode() {
    if (running) {
      commit();
      setActiveMode(m => (m === "lockedIn" ? "resting" : "lockedIn"));
      startRef.current = Date.now();
    } else {
      setActiveMode(m => (m === "lockedIn" ? "resting" : "lockedIn"));
    }
  }

  function requestReset() {
    setReflection("");
    setShowResetConfirm(true);
  }

  function confirmReset() {
    startRef.current = null;
    setRunning(false);
    setActiveMode("lockedIn");
    setLockedInMs(0);
    setRestingMs(0);
    setShowResetConfirm(false);
  }

  /* ----------------------------- UI ----------------------------- */

  return (
    <div
      className="
        min-h-screen w-full overflow-hidden
        bg-[radial-gradient(1000px_400px_at_50%_-20%,rgba(16,185,129,0.18),transparent_60%),linear-gradient(to_bottom,#09090b,#020203)]
        text-zinc-50
        px-4 pt-6
        [padding-top:calc(env(safe-area-inset-top)+24px)]
        [padding-bottom:calc(env(safe-area-inset-bottom)+12px)]
      "
    >
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-lg font-semibold tracking-tight">Dual Stopwatch</h1>
        <span
          className={cn(
            "rounded-full px-3 py-1 text-xs font-medium backdrop-blur",
            running
              ? "bg-emerald-500/25 text-emerald-100"
              : "bg-white/10 text-zinc-200"
          )}
        >
          {running ? "Running" : "Paused"}
        </span>
      </div>

      {/* Timers */}
      <div className="grid grid-cols-2 gap-4 mb-4">
        <TimerCard
          title="Locked In"
          active={activeMode === "lockedIn"}
          color="emerald"
          time={displayLocked}
          pct={lockedPct}
        />
        <TimerCard
          title="Resting"
          active={activeMode === "resting"}
          color="blue"
          time={displayRest}
          pct={restPct}
        />
      </div>

      {/* Controls */}
      <div className="grid grid-cols-3 gap-3 mb-4">
        <ControlButton onClick={toggleRun} variant={running ? "pause" : "start"}>
          {running ? "Pause" : "Start"}
        </ControlButton>
        <ControlButton onClick={switchMode} variant="neutral">
          Switch
        </ControlButton>
        <ControlButton onClick={requestReset} variant="reset">
          Reset
        </ControlButton>
      </div>

      {/* Total */}
      <div className="rounded-2xl border border-white/10 bg-white/5 backdrop-blur p-4">
        <div className="flex items-end justify-between mb-2">
          <div>
            <div className="text-xs text-zinc-400">Total</div>
            <div className="font-mono text-2xl tracking-wide">
              {formatTime(totalMs)}
            </div>
          </div>
          <div className="text-xs text-zinc-300">
            {lockedPct.toFixed(1)}% / {restPct.toFixed(1)}%
          </div>
        </div>

        <div className="flex h-2.5 overflow-hidden rounded-full bg-white/10">
          <div
            className="bg-emerald-400/70"
            style={{ width: `${clampPct(lockedPct)}%` }}
          />
          <div
            className="bg-blue-400/70"
            style={{ width: `${clampPct(restPct)}%` }}
          />
        </div>
      </div>

      {/* Reset Confirmation Modal */}
      {showResetConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm px-4">
          <div className="w-full max-w-lg rounded-2xl border border-white/15 bg-zinc-950 p-5">
            <h2 className="text-lg font-semibold mb-2">Before you reset</h2>
            <p className="text-sm text-zinc-400 mb-3">
              Write a short reflection on how you spent your time.
            </p>

            <textarea
              value={reflection}
              onChange={e => setReflection(e.target.value)}
              rows={6}
              className="
                w-full rounded-xl bg-white/5 border border-white/15
                p-3 text-sm text-zinc-100 resize-none
                focus:outline-none focus:ring-2 focus:ring-emerald-500/40
              "
              placeholder="What went well? What distracted you? What will you change next session?"
            />

            <div className="flex items-center justify-between mt-2 text-xs">
              <span
                className={cn(
                  "font-medium",
                  wordCount(reflection) >= 50
                    ? "text-emerald-400"
                    : "text-zinc-400"
                )}
              >
                {wordCount(reflection)} / {MIN_REFLECTION_WORDS} words
              </span>
              {wordCount(reflection) < MIN_REFLECTION_WORDS && (
                <span className="text-rose-400">{MIN_REFLECTION_WORDS} words required</span>
              )}
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <button
                onClick={() => setShowResetConfirm(false)}
                className="
                  rounded-xl py-2.5 text-sm font-semibold
                  bg-white/10 border border-white/15
                "
              >
                Cancel
              </button>

              <button
                onClick={confirmReset}
                disabled={wordCount(reflection) < MIN_REFLECTION_WORDS}
                className={cn(
                  "rounded-xl py-2.5 text-sm font-semibold transition",
                  wordCount(reflection) >= MIN_REFLECTION_WORDS
                    ? "bg-rose-500/30 text-rose-100 border border-rose-400/30"
                    : "bg-white/5 text-zinc-500 border border-white/10 cursor-not-allowed"
                )}
              >
                Reset anyway
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ----------------------------- Subcomponents ----------------------------- */

function TimerCard({
  title,
  active,
  color,
  time,
  pct,
}: {
  title: string;
  active: boolean;
  color: "emerald" | "blue";
  time: number;
  pct: number;
}) {
  const accent =
    color === "emerald"
      ? "shadow-[0_0_0_1px_rgba(16,185,129,0.25),0_0_30px_rgba(16,185,129,0.18)]"
      : "shadow-[0_0_0_1px_rgba(59,130,246,0.25),0_0_30px_rgba(59,130,246,0.18)]";

  return (
    <div
      className={cn(
        "rounded-2xl border p-4 backdrop-blur transition-all",
        active
          ? cn("border-white/25 bg-white/12", accent)
          : "border-white/10 bg-white/6"
      )}
    >
      <div className="text-xs text-zinc-400 mb-1">{title}</div>
      <div className="font-mono text-[2.25rem] leading-tight tracking-wide">
        {formatTime(time)}
      </div>
      <div className="text-xs text-zinc-400 mt-1">{pct.toFixed(1)}%</div>
    </div>
  );
}

function ControlButton({
  children,
  onClick,
  variant,
}: {
  children: React.ReactNode;
  onClick: () => void;
  variant: "start" | "pause" | "reset" | "neutral";
}) {
  const styles =
    variant === "start"
      ? "bg-emerald-500/30 text-emerald-100"
      : variant === "pause"
      ? "bg-amber-500/30 text-amber-100"
      : variant === "reset"
      ? "bg-rose-500/30 text-rose-100"
      : "bg-white/12 text-zinc-100";

  return (
    <button
      onClick={onClick}
      className={cn(
        "rounded-xl py-3.5 text-sm font-semibold transition active:scale-[0.97]",
        "backdrop-blur border border-white/15",
        styles
      )}
    >
      {children}
    </button>
  );
}
