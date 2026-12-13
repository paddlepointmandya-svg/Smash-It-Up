import { SITE } from "./content";
import type { Facts } from "./facts";
import { phoneDisplay } from "./facts";

/**
 * DRAFT policies, written from how the booking system actually works. They are not legal advice: the owner
 * (ideally with a lawyer) must review them before launch. Until SITE.policiesApproved is true each page
 * shows a "draft" note. Items marked [owner] in PENDING.md need a business decision.
 */
export interface Policy {
  title: string;
  intro: string;
  sections: { heading: string; paragraphs?: string[]; list?: string[] }[];
}

const who = (f: Facts) =>
  `${SITE.name} is operated by ${SITE.legalName}, ${f.address.join(", ")}. Phone and WhatsApp: ${phoneDisplay(f.phone)}.`;

function cutoff(f: Facts): string {
  return f.cutoffMinutes % 60 === 0 ? `${f.cutoffMinutes / 60} hours` : `${f.cutoffMinutes} minutes`;
}

export function privacyPolicy(f: Facts): Policy {
  return {
    title: "Privacy policy",
    intro: `This policy explains what personal data ${SITE.name} collects, why, and the choices you have. ${who(f)}`,
    sections: [
      {
        heading: "What we collect",
        list: [
          "Your name and mobile number when you request or make a booking, or when the desk books for you.",
          "Booking details: court, date, time, status, payments and refunds.",
          "If you sign in with a one-time code, the mobile number we send it to.",
          "Messages you send us by phone or WhatsApp.",
          "Basic technical data our servers need to run and protect the site, such as IP address and browser type in security logs.",
        ],
      },
      {
        heading: "Why we use it",
        list: [
          "To take, confirm, change and cancel your bookings and contact you about them.",
          "To run the front desk: check-ins, payments, refunds and equipment rentals.",
          "To keep the service safe, for example by limiting repeated requests.",
          "To meet our accounting and legal duties.",
        ],
      },
      {
        heading: "Cookies and storage",
        paragraphs: [
          "We use a sign-in cookie only if you sign in, and we remember your language choice in your browser. We do not use advertising cookies or third-party analytics.",
        ],
      },
      {
        heading: "Who we share it with",
        paragraphs: [
          "We never sell your data. We use service providers to host the website and database, and these may store data on servers outside India. The Visit page loads a map from OpenStreetMap, and Get directions opens Google Maps. If you message us on WhatsApp, WhatsApp's own terms apply to that conversation.",
        ],
      },
      {
        heading: "How long we keep it",
        paragraphs: [
          "We keep booking and payment records for as long as we need them to run the venue and to meet accounting and legal requirements.",
        ],
      },
      {
        heading: "Your rights",
        paragraphs: [
          "Under India's Digital Personal Data Protection Act, 2023, you can ask to see, correct or erase your personal data, withdraw consent, and raise a grievance. Contact the front desk and we will respond.",
          "If you are under 18, please ask a parent or guardian to make the booking.",
        ],
      },
      {
        heading: "Changes",
        paragraphs: ["We will post any changes to this policy on this page."],
      },
    ],
  };
}

export function termsPolicy(f: Facts): Policy {
  return {
    title: "Terms and conditions",
    intro: `These terms apply when you book or play at ${SITE.name}. ${who(f)}`,
    sections: [
      {
        heading: "Bookings",
        list: [
          "A booking is for a whole court for the chosen time, not per player.",
          `Sessions can be booked up to ${f.maxAdvanceDays} days ahead, in the lengths shown on the Book page.`,
          f.online
            ? "An online booking is held for a few minutes while you pay. It is confirmed once payment succeeds."
            : "A request sent from the website is not a booking until the desk confirms it with you by phone or WhatsApp.",
          "Please arrive on time. Sessions end at the booked time so the next players can start.",
        ],
      },
      {
        heading: "Prices and payment",
        paragraphs: [
          f.online
            ? "Prices are in Indian rupees and are shown before you pay. You can pay online, or at the desk by cash, UPI or card."
            : "Prices are in Indian rupees and are shown before you book. Pay at the front desk by cash, UPI or card.",
        ],
      },
      { heading: "Cancellations", paragraphs: ["See our cancellation policy."] },
      {
        heading: "At the venue",
        list: [
          "Follow the venue guidelines and the instructions of our staff.",
          "Wear sports shoes suitable for indoor courts.",
          "Return rented equipment at the end of your session.",
          "Damage to courts or equipment beyond normal wear may be charged.",
        ],
      },
      {
        heading: "Your safety",
        paragraphs: [
          "Pickleball is a physical sport. Play within your limits and tell the desk about any hazard you notice. Take care of your belongings.",
        ],
      },
      {
        heading: "Changes by us",
        paragraphs: [
          "If we have to close a court, for example for maintenance or a power cut, we will offer to move your booking or refund what you paid for it.",
        ],
      },
      { heading: "Governing law", paragraphs: ["These terms are governed by the laws of India."] },
    ],
  };
}

export function cancellationPolicy(f: Facts): Policy {
  const late = f.refundAfter > 0 ? `a ${f.refundAfter}% refund` : "no refund";
  return {
    title: "Cancellation and refund policy",
    intro: `How cancellations and refunds work at ${SITE.name}.`,
    sections: [
      {
        heading: "Cancelling a booking",
        list: [
          `Cancel at least ${cutoff(f)} before your start time for a ${f.refundBefore}% refund.`,
          `Cancellations later than that, and no-shows, get ${late}.`,
          f.online
            ? "Cancel from My bookings, or call or WhatsApp the desk."
            : `To cancel, call or WhatsApp the desk on ${phoneDisplay(f.phone)}.`,
        ],
      },
      {
        heading: "Moving a booking",
        paragraphs: [
          f.rescheduleOnline
            ? "You can move a booking to another free slot from My bookings, before the cancellation cutoff."
            : "To move a booking, contact the desk. We will move it to another free slot if one is available.",
        ],
      },
      {
        heading: "Refunds",
        paragraphs: ["Refunds go back by the method you paid with, or as agreed with the desk."],
      },
      {
        heading: "If we cancel",
        paragraphs: ["If we have to cancel your session, you can choose a full refund or move it to another free slot."],
      },
    ],
  };
}
