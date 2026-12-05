import { useState, type KeyboardEvent } from "react";
import { Plus, X } from "lucide-react";
import { cn } from "@/lib/cn";

/** Chip-style multi-value input with optional suggestions. */
export function TagInput({
  id,
  values,
  onChange,
  suggestions = [],
  placeholder = "Type and press Enter",
  max = 30,
}: {
  id?: string;
  values: string[];
  onChange: (v: string[]) => void;
  suggestions?: string[];
  placeholder?: string;
  max?: number;
}) {
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const v = raw.trim();
    if (!v || values.length >= max) return;
    if (values.some((x) => x.toLowerCase() === v.toLowerCase())) return setText("");
    onChange([...values, v]);
    setText("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      add(text);
    } else if (e.key === "Backspace" && !text && values.length) {
      onChange(values.slice(0, -1));
    }
  };
  const lower = values.map((v) => v.toLowerCase());
  const filtered = suggestions
    .filter((s) => !lower.includes(s.toLowerCase()))
    .filter((s) => !text || s.toLowerCase().includes(text.toLowerCase()))
    .slice(0, 8);

  return (
    <div>
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-2 py-1.5 shadow-card focus-within:border-ink-400 focus-within:ring-4 focus-within:ring-ink-100">
        {values.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 rounded-md bg-ink-100 py-0.5 pr-1 pl-2 text-[12.5px] text-ink-800">
            {v}
            <button type="button" onClick={() => onChange(values.filter((x) => x !== v))} className="rounded p-0.5 text-ink-400 hover:bg-ink-200 hover:text-ink-900" aria-label={`Remove ${v}`}>
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          onBlur={() => text && add(text)}
          placeholder={values.length ? "" : placeholder}
          className="min-w-[120px] flex-1 bg-transparent px-1 py-0.5 text-sm outline-none placeholder:text-ink-400"
        />
      </div>
      {filtered.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {filtered.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => add(s)}
              className={cn("inline-flex items-center gap-1 rounded-md border border-dashed border-ink-300 px-2 py-0.5 text-[12px] text-ink-600 transition hover:border-ink-500 hover:text-ink-950")}
            >
              <Plus className="size-3" /> {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
