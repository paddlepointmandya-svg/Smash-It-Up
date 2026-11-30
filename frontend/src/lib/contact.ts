/** Desk contact used until the venue sets its own phone in Settings. */
export const DESK_PHONE = "8904534545";

export const digitsOf = (phone: string) => phone.replace(/\D/g, "").slice(-10);
export const telLink = (phone: string) => `tel:+91${digitsOf(phone)}`;
export const waLink = (phone: string, text: string) =>
  `https://wa.me/91${digitsOf(phone)}?text=${encodeURIComponent(text)}`;
