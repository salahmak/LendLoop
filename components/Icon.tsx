import type { Category } from "@/convex/lib/categories";

/** Line icons and tool drawings from design/prototype.html, rendered once per page. */
export function IconSprite() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" focusable="false">
      <symbol id="i-home" viewBox="0 0 24 24">
        <path d="M4 10.5 12 4l8 6.5V20H4z" />
        <path d="M10 20v-5h4v5" />
      </symbol>
      <symbol id="i-grid" viewBox="0 0 24 24">
        <rect x="4" y="4" width="7" height="7" rx="1.5" />
        <rect x="13" y="4" width="7" height="7" rx="1.5" />
        <rect x="4" y="13" width="7" height="7" rx="1.5" />
        <rect x="13" y="13" width="7" height="7" rx="1.5" />
      </symbol>
      <symbol id="i-swap" viewBox="0 0 24 24">
        <path d="M4 8h14l-3-3" />
        <path d="M20 16H6l3 3" />
      </symbol>
      <symbol id="i-trust" viewBox="0 0 24 24">
        <path d="M12 3.5 19 6v5c0 4.4-2.9 7.9-7 9.5-4.1-1.6-7-5.1-7-9.5V6z" />
        <path d="m9 12 2 2 4-4" />
      </symbol>
      <symbol id="i-search" viewBox="0 0 24 24">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-4-4" />
      </symbol>
      <symbol id="i-back" viewBox="0 0 24 24">
        <path d="m15 5-7 7 7 7" />
      </symbol>
      <symbol id="i-chev" viewBox="0 0 24 24">
        <path d="m9 5 7 7-7 7" />
      </symbol>
      <symbol id="i-check" viewBox="0 0 24 24">
        <path d="m5 12.5 4.5 4.5L19 7" />
      </symbol>
      <symbol id="i-x" viewBox="0 0 24 24">
        <path d="M6 6l12 12M18 6 6 18" />
      </symbol>
      <symbol id="i-alert" viewBox="0 0 24 24">
        <path d="M12 4 2.8 19.5h18.4z" />
        <path d="M12 10v4M12 16.8v.2" />
      </symbol>
      <symbol id="i-plus" viewBox="0 0 24 24">
        <path d="M12 5v14M5 12h14" />
      </symbol>
      <symbol id="i-hand" viewBox="0 0 24 24">
        <path d="M4 8l8-4 8 4v8l-8 4-8-4z" />
        <path d="m4 8 8 4 8-4M12 12v8" />
      </symbol>
      <symbol id="i-trash" viewBox="0 0 24 24">
        <path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13" />
      </symbol>
      <symbol id="i-cal" viewBox="0 0 24 24">
        <rect x="4" y="5" width="16" height="15" rx="2" />
        <path d="M4 10h16M8 3v4M16 3v4" />
      </symbol>
      <symbol id="i-shield" viewBox="0 0 24 24">
        <path d="M12 3.5 19 6v5c0 4.4-2.9 7.9-7 9.5-4.1-1.6-7-5.1-7-9.5V6z" />
      </symbol>
      <symbol id="i-mail" viewBox="0 0 24 24">
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
      </symbol>
      <symbol id="i-retry" viewBox="0 0 24 24">
        <path d="M20 12a8 8 0 1 1-2.3-5.6L20 8.7" />
        <path d="M20 4v4.7h-4.7" />
      </symbol>
      <symbol id="i-flow" viewBox="0 0 24 24">
        <circle cx="6" cy="6" r="2.5" />
        <circle cx="18" cy="18" r="2.5" />
        <path d="M8.5 6H14a4 4 0 0 1 4 4v5.5" />
      </symbol>
      <symbol id="i-sliders" viewBox="0 0 24 24">
        <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
        <circle cx="15" cy="7" r="2" />
        <circle cx="9" cy="17" r="2" />
      </symbol>
      <symbol id="i-edit" viewBox="0 0 24 24">
        <path d="M4 20h4L19 9l-4-4L4 16z" />
        <path d="m13.5 6.5 4 4" />
      </symbol>
      <symbol id="t-drill" viewBox="0 0 48 48">
        <path d="M6 14h24a6 6 0 0 1 6 6v4H12a6 6 0 0 1-6-6z" />
        <path d="M36 18h8M36 22h5" />
        <path d="m15 24-2 16h8l2-16" />
      </symbol>
      <symbol id="t-hedge" viewBox="0 0 48 48">
        <path d="M4 28h32l8-6v-6H12l-8 6z" />
        <path d="M10 28v6M18 28v6M26 28v6" />
        <path d="M14 34h14v6H14z" />
      </symbol>
      <symbol id="t-tent" viewBox="0 0 48 48">
        <path d="M24 8 4 40h40z" />
        <path d="M24 8v32M24 40l-7-13M24 40l7-13" />
      </symbol>
      <symbol id="t-mixer" viewBox="0 0 48 48">
        <path d="M10 40h28M14 40V30h20v10" />
        <path d="M12 30c0-10 6-18 18-18h6v8h-6v10" />
        <path d="M20 30v-8h8v8" />
      </symbol>
      <symbol id="t-washer" viewBox="0 0 48 48">
        <rect x="6" y="18" width="18" height="16" rx="3" />
        <circle cx="10" cy="38" r="3" />
        <circle cx="20" cy="38" r="3" />
        <path d="M24 24h8l9-10M41 14l3-2" />
      </symbol>
      <symbol id="t-socket" viewBox="0 0 48 48">
        <rect x="5" y="15" width="38" height="20" rx="3" />
        <circle cx="14" cy="25" r="3" />
        <circle cx="24" cy="25" r="3.5" />
        <circle cx="34" cy="25" r="4" />
      </symbol>
    </svg>
  );
}

export type IconName =
  | "home"
  | "grid"
  | "swap"
  | "trust"
  | "search"
  | "back"
  | "chev"
  | "check"
  | "x"
  | "alert"
  | "plus"
  | "hand"
  | "trash"
  | "cal"
  | "edit"
  | "sliders"
  | "shield"
  | "mail"
  | "retry"
  | "flow";

export function Icon({ name, className = "" }: { name: IconName; className?: string }) {
  return (
    <svg className={`i ${className}`} aria-hidden="true">
      <use href={`#i-${name}`} />
    </svg>
  );
}

/** Tools have no photos; each category has one line drawing. */
const ART: Record<Category, string> = {
  power_tools: "drill",
  hand_tools: "socket",
  garden: "hedge",
  kitchen: "mixer",
  camping: "tent",
  cleaning: "washer",
};

export function ToolArt({ category }: { category: Category }) {
  return (
    <svg aria-hidden="true">
      <use href={`#t-${ART[category]}`} />
    </svg>
  );
}
