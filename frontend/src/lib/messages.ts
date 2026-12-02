import { courtLabel, formatDayLong, formatPaise, formatRange } from "./format";

/**
 * The exact words the desk sends players on WhatsApp.
 *
 * Kept in one place because the automatic Cloud API path (ADR-029) will have to register these as Meta
 * "utility" templates, and a template must match what we already send word for word.
 */
export interface MessageBooking {
  reference: string;
  start_at: string;
  end_at: string;
  court: { name: string };
  balance_paise: number;
  customer_name?: string | null;
}

const when = (b: MessageBooking) =>
  `${courtLabel(b.court.name)} · ${formatDayLong(b.start_at)} · ${formatRange(b.start_at, b.end_at)}`;

const hello = (b: MessageBooking) =>
  `Hi ${b.customer_name?.trim().split(/\s+/)[0] || "there"}`;

const due = (b: MessageBooking) =>
  b.balance_paise > 0
    ? `\n${formatPaise(b.balance_paise)} to pay at the desk.`
    : "\nPaid in full, thank you.";

export type MessageKind = "confirmed" | "reminder" | "cancelled";

export const MESSAGE_LABEL: Record<MessageKind, string> = {
  confirmed: "Send confirmation",
  reminder: "Send reminder",
  cancelled: "Send cancellation",
};

export function bookingMessage(
  kind: MessageKind,
  b: MessageBooking,
  venue = "Smash It Up",
): string {
  switch (kind) {
    case "confirmed":
      return `${hello(b)}, your court at ${venue} is booked.\n\n${when(b)}\nBooking ${b.reference}${due(b)}\n\nReply here if you need to change the time.`;
    case "reminder":
      return `${hello(b)}, a reminder from ${venue}.\n\n${when(b)}\nBooking ${b.reference}${due(b)}\n\nSee you on court!`;
    case "cancelled":
      return `${hello(b)}, your ${venue} booking is cancelled.\n\n${when(b)}\nBooking ${b.reference}\n\nAny refund due is handled at the desk. Message us to book another time.`;
  }
}
