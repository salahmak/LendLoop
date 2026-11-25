/**
 * The outbound notification payload (R20). Built at send time from current
 * data, so it carries only what the channel needs: never a Discord URL, never
 * a handover note, and an email address only when the channel is email.
 */
import type { Infer } from "convex/values";
import type { vChannel, vErrorCode } from "../schema";
import type { SendContext } from "./delivery";
import type { EventType } from "./events";
import type { LoanStatus } from "./loanRules";

export type Channel = Infer<typeof vChannel>;
export type DeliveryErrorCode = Infer<typeof vErrorCode>;

/** How each channel is named in sentences: "by email", "by Discord". */
export const CHANNEL_NAME: Record<Channel, string> = { email: "email", discord: "Discord" };

export type OutboundPayload = {
  deliveryId: string;
  attempt: number;
  event: { id: string; type: EventType; at: number };
  recipient: { firstName: string; channel: Channel; email?: string };
  tool?: { name: string };
  loan?: { start: string; end: string; status: LoanStatus; counterpartFirstName: string };
};

export function buildPayload(input: SendContext): OutboundPayload {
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

/**
 * What a channel adapter in n8n receives from a granted claim (KTD14). The
 * destination is the only place a channel address appears.
 */
export type AdapterInput = {
  deliveryId: string;
  attempt: number;
  template: EventType;
  recipient: { firstName: string };
  destination: { email: string } | { ticket: string };
  data: {
    eventAt: number;
    toolName?: string;
    start?: string;
    end?: string;
    status?: LoanStatus;
    counterpartFirstName?: string;
  };
};

export function buildAdapterInput(
  send: SendContext,
  destination: AdapterInput["destination"],
): AdapterInput {
  const { delivery, event, recipient, loan, tool, counterpart } = send;
  return {
    deliveryId: delivery._id,
    attempt: delivery.attempt,
    template: event.type,
    recipient: { firstName: recipient.firstName },
    destination,
    data: {
      eventAt: event._creationTime,
      toolName: tool?.name,
      start: loan?.start,
      end: loan?.end,
      status: loan?.status,
      counterpartFirstName: counterpart?.firstName,
    },
  };
}
