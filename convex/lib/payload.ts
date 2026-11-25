/**
 * The outbound notification payload (R20). Built at send time from current
 * data, so it carries only what the channel needs: never a Discord URL, never
 * a handover note, and an email address only when the channel is email.
 */
import type { Doc } from "../_generated/dataModel";
import type { Infer } from "convex/values";
import type { vChannel } from "../schema";
import type { EventType } from "./events";
import type { LoanStatus } from "./loanRules";

export type Channel = Infer<typeof vChannel>;

export type OutboundPayload = {
  deliveryId: string;
  attempt: number;
  event: { id: string; type: EventType; at: number };
  recipient: { firstName: string; channel: Channel; email?: string };
  tool?: { name: string };
  loan?: { start: string; end: string; status: LoanStatus; counterpartFirstName: string };
};

export function buildPayload(input: {
  delivery: Doc<"deliveries">;
  event: Doc<"events">;
  recipient: Doc<"users">;
  channel: Channel;
  tool: Doc<"tools"> | null;
  loan: Doc<"loans"> | null;
  counterpart: Doc<"users"> | null;
}): OutboundPayload {
  const { delivery, event, recipient, channel, tool, loan, counterpart } = input;
  return {
    deliveryId: delivery._id,
    attempt: delivery.attempt,
    event: { id: event._id, type: event.type, at: event._creationTime },
    recipient: {
      firstName: recipient.firstName,
      channel,
      ...(channel === "email" ? { email: recipient.email } : {}),
    },
    ...(tool ? { tool: { name: tool.name } } : {}),
    ...(loan
      ? {
          loan: {
            start: loan.start,
            end: loan.end,
            status: loan.status,
            counterpartFirstName: counterpart?.firstName ?? "",
          },
        }
      : {}),
  };
}
