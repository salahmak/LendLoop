/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as activity from "../activity.js";
import type * as admin from "../admin.js";
import type * as crons from "../crons.js";
import type * as discordTickets from "../discordTickets.js";
import type * as http from "../http.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_categories from "../lib/categories.js";
import type * as lib_dates from "../lib/dates.js";
import type * as lib_delivery from "../lib/delivery.js";
import type * as lib_discordUrl from "../lib/discordUrl.js";
import type * as lib_envelope from "../lib/envelope.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_events from "../lib/events.js";
import type * as lib_hmac from "../lib/hmac.js";
import type * as lib_loanRules from "../lib/loanRules.js";
import type * as lib_loans from "../lib/loans.js";
import type * as lib_neighborhoods from "../lib/neighborhoods.js";
import type * as lib_payload from "../lib/payload.js";
import type * as lib_photos from "../lib/photos.js";
import type * as lib_recipients from "../lib/recipients.js";
import type * as lib_s3 from "../lib/s3.js";
import type * as lib_tickets from "../lib/tickets.js";
import type * as lib_tools from "../lib/tools.js";
import type * as lib_transport from "../lib/transport.js";
import type * as loans from "../loans.js";
import type * as n8n from "../n8n.js";
import type * as outbox from "../outbox.js";
import type * as photos from "../photos.js";
import type * as seed from "../seed.js";
import type * as settings from "../settings.js";
import type * as smoke from "../smoke.js";
import type * as tools from "../tools.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  activity: typeof activity;
  admin: typeof admin;
  crons: typeof crons;
  discordTickets: typeof discordTickets;
  http: typeof http;
  "lib/access": typeof lib_access;
  "lib/categories": typeof lib_categories;
  "lib/dates": typeof lib_dates;
  "lib/delivery": typeof lib_delivery;
  "lib/discordUrl": typeof lib_discordUrl;
  "lib/envelope": typeof lib_envelope;
  "lib/errors": typeof lib_errors;
  "lib/events": typeof lib_events;
  "lib/hmac": typeof lib_hmac;
  "lib/loanRules": typeof lib_loanRules;
  "lib/loans": typeof lib_loans;
  "lib/neighborhoods": typeof lib_neighborhoods;
  "lib/payload": typeof lib_payload;
  "lib/photos": typeof lib_photos;
  "lib/recipients": typeof lib_recipients;
  "lib/s3": typeof lib_s3;
  "lib/tickets": typeof lib_tickets;
  "lib/tools": typeof lib_tools;
  "lib/transport": typeof lib_transport;
  loans: typeof loans;
  n8n: typeof n8n;
  outbox: typeof outbox;
  photos: typeof photos;
  seed: typeof seed;
  settings: typeof settings;
  smoke: typeof smoke;
  tools: typeof tools;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  deliveryPool: import("@convex-dev/workpool/_generated/component.js").ComponentApi<"deliveryPool">;
};
