"use client";

import { MAX_MOTION_BRIEF, MOTION_ENERGIES, MOTION_TRANSITIONS, type MotionStyle } from "@/lib/profiles";
import { cn } from "@/lib/utils";
import { Field, inputClass } from "./montage/look-parts";

const selectClass = "h-9 min-w-0 rounded-lg border border-line-strong bg-surface px-2 text-[13px] outline-none focus:border-accent/60";

/** Drops the empty fields: `{}` means no motion style (the Mac's defaults). */
const tidy = (m: MotionStyle): MotionStyle => ({
  ...(m.energy ? { energy: m.energy } : {}),
  ...(m.transitions ? { transitions: m.transitions } : {}),
  ...(m.brief?.trim() ? { brief: m.brief } : {}),
});

/**
 * How the animations of a style move (METRI-28): animated reels, motion design and the rhythm of the edits. With the
 * colors, the fonts and the tone, it is what makes the reels of two projects on the same subject recognisable.
 */
export function StyleMotionFields({ value, onChange }: { value: MotionStyle | undefined; onChange: (m: MotionStyle) => void }) {
  const m = value ?? {};
  const set = (p: Partial<MotionStyle>) => onChange(tidy({ ...m, ...p }));
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-bg-2/40 p-3">
      <div>
        <p className="text-[13px] font-medium">Style motion</p>
        <p className="mt-0.5 text-[11.5px] text-ink-3">
          Comment bougent les reels animés, les animations et les montages de ce style. Claude le suit avec les couleurs, les polices et le ton ; une demande ou une mise en scène précise passe avant.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Énergie">
          <select aria-label="Énergie des animations" className={selectClass} value={m.energy ?? ""} onChange={(e) => set({ energy: (e.target.value || undefined) as MotionStyle["energy"] })}>
            <option value="">Au choix de Claude</option>
            {MOTION_ENERGIES.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Transitions">
          <select aria-label="Transitions des animations" className={selectClass} value={m.transitions ?? ""} onChange={(e) => set({ transitions: (e.target.value || undefined) as MotionStyle["transitions"] })}>
            <option value="">Au choix de Claude</option>
            {MOTION_TRANSITIONS.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Ce qui rend tes animations reconnaissables">
        <textarea
          aria-label="Description du style motion"
          value={m.brief ?? ""}
          onChange={(e) => set({ brief: e.target.value })}
          rows={3}
          maxLength={MAX_MOTION_BRIEF}
          placeholder="Par ex. : pages qui tournent, cartes qui glissent et se posent, soulignements tracés à la main, entrées douces."
          className={cn(inputClass, "resize-y py-2 leading-snug")}
        />
        <span className="text-[11.5px] text-ink-3">Une énergie calme ou punchy donne aussi le rythme des reels laissés sur « Auto ».</span>
      </Field>
    </div>
  );
}
