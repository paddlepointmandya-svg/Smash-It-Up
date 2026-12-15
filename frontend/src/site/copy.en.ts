import { formatPaise } from "../lib/format";
import type { Facts } from "./facts";

const hrs = (m: number) => (m % 60 === 0 ? `${m / 60}` : m % 60 === 30 ? `${Math.floor(m / 60)}½` : `${(m / 60).toFixed(2)}`);

function durationsText(f: Facts): string {
  const parts = f.durations.map(hrs);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}` : parts[0];
  return `${list} hour${f.durations.length === 1 && f.durations[0] === 60 ? "" : "s"}`;
}

function priceText(f: Facts): string | null {
  if (f.hourPaise == null) return null;
  const max = f.hourPaiseMax ?? f.hourPaise;
  return max > f.hourPaise ? `${formatPaise(f.hourPaise)}–${formatPaise(max)} per hour` : `${formatPaise(f.hourPaise)} per hour`;
}

function cutoffText(f: Facts): string {
  return f.cutoffMinutes % 60 === 0 ? `${f.cutoffMinutes / 60} hours` : `${f.cutoffMinutes} minutes`;
}

function cancelText(f: Facts): string {
  const late = f.refundAfter > 0 ? `get a ${f.refundAfter}% refund` : "are not refunded";
  return `Cancel at least ${cutoffText(f)} before your start time for a ${f.refundBefore}% refund. Later cancellations ${late}.`;
}

export const en = {
  lang: "en" as "en" | "kn",
  switchTo: "ಕನ್ನಡ",
  switchLabel: "ಕನ್ನಡ — view in Kannada",
  nav: {
    home: "Home",
    play: "Play",
    pricing: "Pricing",
    tour: "Tour",
    gallery: "Gallery",
    visit: "Visit",
    faq: "FAQ",
    about: "About",
    myBookings: "My bookings",
    book: "Book now",
    menu: "Open menu",
    close: "Close menu",
    main: "Main",
    skip: "Skip to content",
  },
  common: {
    bookCourt: "Book a court",
    bookSession: "Book your session",
    call: "Call",
    whatsapp: "WhatsApp",
    directions: "Get directions",
    copyAddress: "Copy address",
    copied: "Address copied",
    indicative: "Indicative · confirm at the desk",
    realMedia: "Real photos and video from the venue",
    aiMedia: "AI-generated promotional visual",
    waGreeting: "Hi Smash It Up, I'd like to book a court.",
    askDesk: "Ask the desk for today's price.",
    open: (hours: string) => `Open ${hours}`,
    live: "Live",
    learnMore: "Learn more",
  },
  status: {
    available: "Free now",
    inUse: (t?: string) => (t ? `In play · free at ${t}` : "In play"),
    maintenance: (t?: string) => (t ? `Maintenance until ${t}` : "Under maintenance"),
    closed: "Closed now",
    tap: "Tap to book",
    unavailable: "Live status is unavailable right now.",
    updates: "Updates every 30 seconds",
  },
  home: {
    metaTitle: "Indoor pickleball courts in Mandya",
    metaDescription:
      "Two indoor pickleball courts on Bannur Road, Mandya. See which courts are free right now, check prices and send a booking request. Play Hard. Stay Active.",
    heroKicker: "Pickleball · Bannur Road, Mandya",
    heroLines: ["Your space.", "Your energy.", "Your experience."],
    heroSub: "Step inside. Explore something different. Make every visit unforgettable.",
    ctaExplore: "Explore the experience",
    ctaBook: "Book your session",
    freeNow: (n: number) => (n === 1 ? "1 court free now" : `${n} courts free now`),
    allBusy: "All courts in play — book ahead",
    closedNow: "Closed now — book for later",
    scroll: "Scroll",
    marquee: (f: Facts) => [
      "Pickleball",
      `${f.courts} indoor courts`,
      f.hoursText,
      "Bannur Road · Mandya",
      "Play hard. Stay active.",
    ],
    enterKicker: "01 · Step inside",
    enterLines: ["Through the net.", "Onto the court.", "Into the game."],
    enterBody: (f: Facts) => `${f.courts} indoor pickleball courts under one roof. Open ${f.hoursText}.`,
    expKicker: "02 · Play",
    expTitle: "Two ways to get on court",
    courtTag: "Court hire",
    courtTitle: "Book a whole court",
    courtBody: (f: Facts) =>
      `Singles or doubles, for ${durationsText(f)}. Book up to ${f.maxAdvanceDays} days ahead and walk straight on.`,
    gearTag: "Gear rental",
    gearTitle: "Paddles and balls at the desk",
    gearBody: "No gear? No problem. Rent paddles and balls at the front desk and get straight into the game.",
    gearCta: "How rental works",
    liveKicker: "03 · Live courts",
    liveTitle: "Tap a court. Book it.",
    liveBody: "Straight from the front desk.",
    howTitle: "How booking works",
    stepsRequest: [
      { title: "Pick a slot", body: "Choose a court, a day and how long you want to play." },
      { title: "We confirm", body: "Send your request. The desk calls or WhatsApps you to confirm." },
      { title: "Pay and play", body: "Pay at the front desk (cash, UPI or card) and walk on." },
    ],
    stepsOnline: [
      { title: "Pick a slot", body: "Choose a court, a day and how long you want to play." },
      { title: "Confirm your number", body: "A 6-digit code keeps your booking safe. No passwords." },
      { title: "Pay and play", body: "Pay online, then show your booking QR at the front desk." },
    ],
    seeAll: "See every free slot",
    exploreKicker: "04 · Explore",
    exploreTitle: "Walk the venue before you visit",
    exploreBody: "Photos and video of the courts, the gear and the way in.",
    tourCta: "Start the walkthrough",
    galleryCta: "Open the gallery",
    visitKicker: "05 · Find us",
    visitTitle: "Bannur Road, Mandya",
    landmark: "Opposite the District Jail",
    finalLines: ["Play hard.", "Stay active."],
    finalBody: "Your court is waiting.",
    captions: (courts: number) => [courts === 2 ? "Two courts." : `${courts} courts.`, "One game.", "Step inside."],
    loading: "Setting up the courts",
    skip: "Skip intro",
  },
  cursor: { view: "View", play: "Play", open: "Open" },
  play: {
    metaTitle: "Play pickleball in Mandya, indoor courts",
    metaDescription:
      "Hire a whole indoor pickleball court in Mandya for singles or doubles. Paddles and balls to rent at the desk, and a 30-second guide to the game.",
    kicker: "Play",
    title: ["Pickleball,", "your way."],
    body: (f: Facts) => `${f.courts} indoor courts on Bannur Road. Grab a partner for singles or three friends for doubles.`,
    courtTitle: "Court hire",
    courtPoints: (f: Facts) => [
      `Sessions of ${durationsText(f)}`,
      `Book up to ${f.maxAdvanceDays} days ahead`,
      "Singles or doubles: 2 to 4 players",
      f.online ? "Pay online, show your QR at the desk" : "Request online, pay at the desk",
    ],
    gearTitle: "Paddles and balls",
    gearBody: "Forgot your paddle, or trying the game for the first time? Rent paddles and balls at the front desk.",
    gearPrice: (f: Facts) => `${f.rentalText} per paddle, ball included`,
    learnTitle: "New to pickleball?",
    learnBody:
      "Pickleball mixes tennis, badminton and table tennis. You play with solid paddles and a light plastic ball with holes, on a court the size of a doubles badminton court. Most people are rallying within minutes.",
    rulesTitle: "The game in 30 seconds",
    rules: [
      { title: "Serve underhand", body: "Hit below the waist, diagonally into the opposite service box." },
      { title: "Let it bounce twice", body: "The serve and the return must each bounce once before anyone volleys." },
      { title: "Stay out of the kitchen", body: "No volleys from the 7-foot zone on either side of the net." },
      { title: "Play to 11", body: "Games usually go to 11, win by 2. Only the serving side scores." },
    ],
    ctaTitle: "Ready to play?",
  },
  pricing: {
    metaTitle: "Pickleball court price in Mandya",
    metaDescription:
      "Pickleball court hire prices in Mandya, straight from our booking system, plus paddle rental, how to pay and the cancellation policy.",
    kicker: "Pricing",
    title: ["One court.", "One price."],
    body: "You pay for the court, not per player. Prices come straight from our booking system.",
    courtTitle: "Court hire",
    perCourt: "per court",
    durationLabel: (m: number) => `${hrs(m)} hour${m === 60 ? "" : "s"}`,
    hourly: (f: Facts) => priceText(f),
    rentalTitle: "Gear rental",
    rentalItem: "Paddle, ball included",
    payTitle: "How you pay",
    payRequest: "Pay at the front desk when you arrive: cash, UPI or card.",
    payOnline: "Pay online when you book. The front desk also takes cash, UPI and card.",
    cancelTitle: "Cancelling",
    cancelBody: (f: Facts) => cancelText(f),
    cancelLink: "Read the cancellation policy",
  },
  tour: {
    metaTitle: "Indoor pickleball court tour, Mandya",
    metaDescription: "Walk through Smash It Up in photos and video: the building, the hall, the courts and the gear.",
    kicker: "Walkthrough",
    title: "Explore Smash It Up",
    body: "Move through the venue in real photos and video. Tap the glowing dots to learn more.",
    honest: "This is a photo walkthrough. A full 360° tour is on the way.",
    prev: "Previous stop",
    next: "Next stop",
    stopOf: (i: number, n: number) => `Stop ${i} of ${n}`,
    drag: "Drag to look around",
    stops: {
      arrive: { title: "Arrive", body: "Look for the blue KVS Ventures signboard on Bannur Road, opposite the District Jail." },
      hall: { title: "The hall", body: "Courts side by side under one high roof, with daylight from the windows." },
      court: { title: "On court", body: "Blue playing surface, crisp white lines and the kitchen zone by the net." },
      gear: { title: "Gear", body: "Paddles and balls are ready at the front desk." },
      walk: { title: "Walk on", body: "Through the net and onto the court." },
    },
    spots: {
      sign: { title: "Signboard", body: "KVS Ventures · Smash It Up. You're in the right place." },
      door: { title: "The way in", body: "Head inside to reach the courts and the desk." },
      windows: { title: "Daylight", body: "Windows along the hall bring in natural light." },
      surface: { title: "Court surface", body: "Blue playing area, white lines, green surround." },
      netting: { title: "Netting", body: "Nets between courts keep stray balls out of your game." },
      kitchen: { title: "The kitchen", body: "The zone next to the net. No volleys from here." },
      banners: { title: "Push harder", body: "Banners around the courts keep the energy up." },
      paddles: { title: "Paddles", body: "Rent them at the desk if you don't have your own." },
      ball: { title: "Ball", body: "Light plastic ball with holes. Included with paddle rental." },
    },
  },
  gallery: {
    metaTitle: "Pickleball court photos, Mandya",
    metaDescription: "Photos and video of the pickleball courts, the gear and the building at Smash It Up, Mandya.",
    kicker: "Gallery",
    title: "From the courts",
    body: "Real photos and video from the venue. Tap any picture to open it.",
    filters: { all: "All", courts: "Courts", gear: "Gear", venue: "Venue", video: "Video" },
    close: "Close",
    prev: "Previous",
    next: "Next",
    counter: (i: number, n: number) => `${i} of ${n}`,
    video: "Video",
  },
  about: {
    metaTitle: "About us, pickleball in Mandya",
    metaDescription: "Smash It Up is a pickleball venue on Bannur Road, Mandya, operated by KVS Ventures.",
    kicker: "About",
    title: ["Built for", "the game."],
    body: (f: Facts) =>
      `Smash It Up is a pickleball venue on Bannur Road, Mandya, run by KVS Ventures. ${f.courts} indoor courts, open ${f.hoursText}, bookable in under a minute.`,
    claim: "Mandya's 1st premium pickleball court",
    claimSource: "As it says on our signboard.",
    stats: {
      courts: "Indoor courts",
      hours: "Hours a day",
      price: "Per court, per hour",
      ahead: "Days you can book ahead",
    },
    whyTitle: "Why pickleball?",
    whyBody:
      "It's quick to learn, social, and fast once you get going. Beginners, families, office teams and serious players can all share the same court.",
    kvsTitle: "Operated by KVS Ventures",
    kvsBody: "KVS Ventures runs Smash It Up, from the courts to the booking system you're using now.",
  },
  visit: {
    metaTitle: "Address and directions, Bannur Road, Mandya",
    metaDescription:
      "Find Smash It Up at KT No 71, 9th Cross, Chamundeswari Nagar, opposite District Jail, Bannur Road, Mandya 571401. Directions, phone and WhatsApp.",
    kicker: "Visit",
    title: ["Find", "Smash It Up"],
    addressLabel: "Address",
    landmarkBody: "On Bannur Road, opposite the District Jail.",
    hoursLabel: "Opening hours",
    contactLabel: "Talk to the desk",
    mapTitle: "Map",
    mapCredit: "Map data © OpenStreetMap contributors",
    lookTitle: "Look for this building",
    rulesTitle: "Booking rules",
    rules: (f: Facts) => [
      `Sessions of ${durationsText(f)}.`,
      `Book up to ${f.maxAdvanceDays} days ahead.`,
      f.online ? cancelText(f) : `To cancel, call or WhatsApp the desk. ${cancelText(f)}`,
    ],
  },
  faq: {
    metaTitle: "Pickleball in Mandya FAQ",
    metaDescription: "Answers about booking a pickleball court in Mandya: prices, opening hours, cancellation, paddle rental and paying at the desk.",
    kicker: "FAQ",
    title: "Good questions",
    body: "Can't find your answer? Call or WhatsApp the desk.",
    items: (f: Facts) => [
      {
        q: "How do I book a court?",
        a: f.online
          ? "Pick a court and time on the Book page, confirm your number with a 6-digit code and pay online. Show your booking QR at the desk."
          : `Pick a court and time on the Book page and send your request. The desk calls or WhatsApps you to confirm, and you pay when you arrive. You can also call or WhatsApp ${f.phone}.`,
      },
      {
        q: "How much does it cost?",
        a: priceText(f) ? `${priceText(f)} for the whole court, however many of you play.` : "Call the desk for today's price.",
      },
      { q: "How long can I play?", a: `Sessions are ${durationsText(f)}.` },
      { q: "How far ahead can I book?", a: `Up to ${f.maxAdvanceDays} days ahead.` },
      { q: "What are your opening hours?", a: `We're open ${f.hoursText}. The Book page always shows the live free slots.` },
      { q: "Can I cancel?", a: f.online ? cancelText(f) : `Yes. Call or WhatsApp the desk. ${cancelText(f)}` },
      {
        q: "Do you rent paddles and balls?",
        a: `Yes, at the front desk: ${f.rentalText} per paddle with the ball included. This price is indicative, so confirm it at the desk.`,
      },
      {
        q: "How do I pay?",
        a: f.online ? "Online when you book, or at the desk by cash, UPI or card." : "At the front desk: cash, UPI or card.",
      },
      {
        q: "I've never played. Can I still come?",
        a: "Absolutely. Pickleball is easy to pick up. Rent a paddle at the desk and read our 30-second guide on the Play page.",
      },
      { q: "Is it indoors?", a: "Yes. The courts are under one roof, so rain and harsh sun won't stop your game." },
      {
        q: "Where are you?",
        a: "KT No 71, 9th Cross, Chamundeswari Nagar, opposite the District Jail, Bannur Road, Mandya 571401.",
      },
      {
        q: "What are the QR codes on the courts?",
        a: "Each court has its own QR code. Scan it at the venue to see that court's free times and book on the spot.",
      },
      {
        q: "How do I check my booking?",
        a: f.online
          ? "Open My bookings and sign in with your phone number."
          : "Open My bookings and enter the phone number you booked with.",
      },
    ],
  },
  footer: {
    tagline: "Play hard. Stay active.",
    explore: "Explore",
    visit: "Visit",
    legal: "Policies",
    privacy: "Privacy",
    terms: "Terms",
    cancellation: "Cancellation",
    rights: (year: number) => `© ${year} KVS Ventures LLP`,
    media: "All photos and video are from the venue.",
  },
  policy: {
    draft: "Draft for owner review",
    updated: (d: string) => `Last updated ${d}`,
    englishOnly: "",
  },
  notFound: { title: "Out of bounds", body: "That page isn't here.", home: "Back to home" },
};

export type Copy = typeof en;
