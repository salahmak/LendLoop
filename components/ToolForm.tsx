"use client";

import { useState, type FormEvent } from "react";
import { CATEGORIES, CATEGORY_LABELS, type Category } from "@/convex/lib/categories";
import { ErrorAlert } from "./bits";
import { useRun } from "./useRun";

export type ToolFields = {
  name: string;
  category: Category;
  condition: string;
  description: string;
};

const CONDITIONS = ["Like new", "Good", "Fair", "Worn"];
const DESCRIPTION_MAX = 500;

/** Create and edit share one form; the server trims and re-checks every field (R5). */
export function ToolForm({
  initial,
  submitLabel,
  onSubmit,
}: {
  initial?: ToolFields;
  submitLabel: string;
  onSubmit: (fields: ToolFields) => Promise<unknown>;
}) {
  const [fields, setFields] = useState<ToolFields>(
    initial ?? { name: "", category: "power_tools", condition: "Good", description: "" },
  );
  const { run, busy, error } = useRun();
  const set = <K extends keyof ToolFields>(key: K, value: ToolFields[K]) =>
    setFields((f) => ({ ...f, [key]: value }));
  const conditions = CONDITIONS.includes(fields.condition)
    ? CONDITIONS
    : [fields.condition, ...CONDITIONS];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => onSubmit(fields));
  };

  return (
    <form className="form" onSubmit={submit}>
      {error && <ErrorAlert title="We couldn't save this listing" message={error} />}
      <div className="field">
        <label htmlFor="name">Name</label>
        <input
          id="name"
          className="input"
          required
          maxLength={80}
          placeholder="Cordless drill 18V"
          value={fields.name}
          onChange={(e) => set("name", e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="category">Category</label>
        <select
          id="category"
          className="select"
          value={fields.category}
          onChange={(e) => set("category", e.target.value as Category)}
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="condition">Condition</label>
        <select
          id="condition"
          className="select"
          value={fields.condition}
          onChange={(e) => set("condition", e.target.value)}
        >
          {conditions.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="description">Description</label>
        <textarea
          id="description"
          className="textarea"
          required
          maxLength={DESCRIPTION_MAX}
          placeholder="What's included, and anything a borrower should know."
          aria-describedby="description-help"
          value={fields.description}
          onChange={(e) => set("description", e.target.value)}
        />
        <div className="help" id="description-help">
          <span>Members can read this.</span>
          <span className="tnum">
            {fields.description.length} / {DESCRIPTION_MAX}
          </span>
        </div>
      </div>
      <button className="btn btn-primary btn-block" disabled={busy}>
        {submitLabel}
      </button>
    </form>
  );
}
