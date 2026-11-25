"use client";

import { useState } from "react";
import { formatDay, localToday } from "./format";
import { Icon } from "./Icon";

export type Range = { start: string; end: string };
export type Selection = { start?: string; end?: string };

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const inRange = (day: string, r: Range) => r.start <= day && day <= r.end;

/** Booked days that fall inside the chosen range (inclusive ends, KTD5). */
export function clashingDays(selection: Selection, booked: Range[]): Range[] {
  const { start, end } = selection;
  if (!start || !end) return [];
  return booked.filter((b) => b.start <= end && start <= b.end);
}

/**
 * Month calendar for picking a loan's first and last day. Past days are
 * disabled, booked days struck through, and a range over a booking turns red.
 */
export function DateRangePicker({
  booked,
  value,
  onChange,
}: {
  booked: Range[];
  value: Selection;
  onChange: (value: Selection) => void;
}) {
  const today = localToday();
  const [month, setMonth] = useState(() => today.slice(0, 7)); // YYYY-MM
  const [year, monthNo] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, monthNo, 0)).getUTCDate();
  const firstWeekday = (new Date(Date.UTC(year, monthNo - 1, 1)).getUTCDay() + 6) % 7; // Monday = 0
  const title = new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(Date.UTC(year, monthNo - 1, 1));
  const shiftMonth = (delta: number) => {
    const d = new Date(Date.UTC(year, monthNo - 1 + delta, 1));
    setMonth(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`);
  };
  const selected = value.start && value.end ? { start: value.start, end: value.end } : null;
  const clashes = clashingDays(value, booked);

  const pick = (day: string) => {
    if (!value.start || value.end || day < value.start) onChange({ start: day });
    else onChange({ start: value.start, end: day });
  };

  return (
    <div className="cal">
      <div className="cal-h">
        <span>{title}</span>
        <span style={{ display: "flex" }}>
          <button
            type="button"
            className="iconbtn"
            aria-label="Previous month"
            disabled={month <= today.slice(0, 7)}
            style={month <= today.slice(0, 7) ? { opacity: 0.35 } : undefined}
            onClick={() => shiftMonth(-1)}
          >
            <Icon name="back" />
          </button>
          <button
            type="button"
            className="iconbtn"
            aria-label="Next month"
            onClick={() => shiftMonth(1)}
          >
            <Icon name="chev" />
          </button>
        </span>
      </div>
      <div className="cal-g tnum">
        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
          <span className="dow" key={i} aria-hidden="true">
            {d}
          </span>
        ))}
        {Array.from({ length: firstWeekday }, (_, i) => (
          <span key={`blank-${i}`} />
        ))}
        {Array.from({ length: daysInMonth }, (_, i) => {
          const day = iso(year, monthNo, i + 1);
          const past = day < today;
          const isBooked = booked.some((b) => inRange(day, b));
          const isStart = day === value.start;
          const isEnd = day === (value.end ?? value.start);
          const classes = [
            "day",
            past && "past",
            day === today && "today",
            isBooked && "booked",
            selected && inRange(day, selected) && !isStart && !isEnd && "in",
            isStart && "start",
            value.start && isEnd && "end",
            clashes.some((c) => inRange(day, c)) && "clash",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <button
              type="button"
              key={day}
              className={classes}
              disabled={past || isBooked}
              aria-label={`${formatDay(day)}${isBooked ? ", booked" : ""}`}
              aria-pressed={isStart || (value.end !== undefined && isEnd)}
              onClick={() => pick(day)}
            >
              <span>{i + 1}</span>
            </button>
          );
        })}
      </div>
      <div className="legend">
        <span>
          <s>15</s> Booked
        </span>
        <span>Circled: today</span>
        <span>Tap the first day, then the last.</span>
      </div>
    </div>
  );
}
