"use client";

interface LevelMeterProps {
  levels: number[];
  active?: boolean;
  tone?: "record" | "warn";
  className?: string;
}

/**
 * Compact spectrum-style level meter. Bars animate from the analyser's
 * frequency data so the user can see whether the microphone is picking up
 * sound.
 */
export function LevelMeter({
  levels,
  active = true,
  tone = "record",
  className = "h-16",
}: LevelMeterProps) {
  const gradient =
    tone === "warn"
      ? "from-warn/70 to-[#ffd7b0]"
      : "from-rec/70 to-[#ff9292]";

  return (
    <div
      className={`flex items-end justify-center gap-1 sm:gap-1.5 ${className} ${
        active ? "" : "opacity-40"
      }`}
      aria-hidden="true"
    >
      {levels.map((level, index) => (
        <span
          key={index}
          className={`w-1.5 rounded-full bg-gradient-to-t transition-[height] duration-100 ease-out sm:w-2 ${gradient}`}
          style={{ height: `${Math.max(5, Math.round(level * 100))}%` }}
        />
      ))}
    </div>
  );
}
