import { describe, expect, test } from "vitest";
import { addDays, calendarDate, displayDate, isCalendarDate, rangesOverlap } from "./dates";

describe("calendar dates (KTD5)", () => {
  test("addDays crosses month and year ends", () => {
    expect(addDays("2030-01-31", 1)).toBe("2030-02-01");
    expect(addDays("2030-12-31", 1)).toBe("2031-01-01");
    expect(addDays("2030-03-01", -1)).toBe("2030-02-28");
  });

  test("calendarDate uses the given time zone, not the server's", () => {
    const instant = Date.UTC(2030, 0, 1, 23, 30); // 23:30 UTC on 1 Jan
    expect(calendarDate(instant, "UTC")).toBe("2030-01-01");
    expect(calendarDate(instant, "Asia/Tokyo")).toBe("2030-01-02");
    expect(calendarDate(instant, "America/New_York")).toBe("2030-01-01");
  });

  test("isCalendarDate accepts only real YYYY-MM-DD dates", () => {
    expect(isCalendarDate("2030-02-28")).toBe(true);
    expect(isCalendarDate("2030-02-30")).toBe(false);
    expect(isCalendarDate("2030-2-3")).toBe(false);
    expect(isCalendarDate("tomorrow")).toBe(false);
  });

  test("ranges sharing one boundary day overlap (inclusive ends)", () => {
    const a = { start: "2030-03-03", end: "2030-03-07" };
    expect(rangesOverlap(a, { start: "2030-03-07", end: "2030-03-09" })).toBe(true);
    expect(rangesOverlap(a, { start: "2030-03-06", end: "2030-03-09" })).toBe(true);
    expect(rangesOverlap(a, { start: "2030-03-01", end: "2030-03-03" })).toBe(true);
    expect(rangesOverlap(a, { start: "2030-03-08", end: "2030-03-09" })).toBe(false);
    expect(rangesOverlap(a, { start: "2030-03-01", end: "2030-03-02" })).toBe(false);
  });
});

test("displayDate reads as a short weekday and date", () => {
  expect(displayDate("2030-03-07")).toBe("Thu 7 Mar");
});
