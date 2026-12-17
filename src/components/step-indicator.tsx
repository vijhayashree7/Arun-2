// ─── Clickable step indicator — shared by every report module ───
// (client request, Part 4): the whole chip — circle AND label — is a real
// button that jumps directly to that step. Entered data lives in each
// form's own state, so navigating between steps never clears anything;
// the Previous / Next buttons keep working and the final submission
// validations run unchanged when the user proceeds.
export function ClickableSteps({
  steps,
  step,
  onSelect,
}: {
  steps: Array<{ num: number; label: string }>;
  step: number;
  onSelect: (n: number) => void;
}) {
  const last = steps[steps.length - 1]?.num ?? steps.length;
  return (
    <div className="flex items-center gap-2 flex-wrap">
      {steps.map((s) => {
        const isActive = step === s.num;
        const isDone = step > s.num;
        return (
          <div key={s.num} className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSelect(s.num)}
              aria-current={isActive ? "step" : undefined}
              title={`Go to ${s.label}`}
              className={`flex items-center gap-2 rounded-md px-2 py-1 -mx-1 transition-colors ${
                isActive ? "" : "hover:bg-muted/70"
              }`}
            >
              <span
                className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold ${
                  isActive ? "bg-amber-600 text-white" : isDone ? "bg-emerald-600 text-white" : "bg-zinc-200 text-zinc-500"
                }`}
              >
                {isDone ? "✓" : s.num}
              </span>
              <span className={`text-sm font-semibold ${isActive ? "text-amber-700" : "text-muted-foreground"}`}>
                {s.label}
              </span>
            </button>
            {s.num < last && <span className="text-zinc-300">→</span>}
          </div>
        );
      })}
    </div>
  );
}
