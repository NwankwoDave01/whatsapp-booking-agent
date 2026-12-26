// Everything about a business lives here. For a real client, add one entry and set LIVE to its name.

export type Service = { id: string; name: string; minutes: number; price: number };

export type Business = {
  name: string;
  /** Short label for the demo switch. */
  kind: string;
  about: string;
  address: string;
  phone: string;
  services: Service[];
  /** Opening hours in minutes after midnight, Sunday first. null means closed. */
  hours: ([number, number] | null)[];
  /** Dates the business is closed, such as public holidays. */
  closedDates: string[];
  /** Start times are offered every this many minutes. */
  step: number;
  /** How soon someone can book, in minutes. */
  notice: number;
  /** How far ahead someone can book, in days. */
  daysAhead: number;
  /** The most upcoming bookings one customer can hold. */
  maxPerCustomer: number;
  policies: string[];
  /** Example questions on the demo page. */
  starters: string[];
};

export const timeZone = "Africa/Lagos";
export const currency = "₦";

const h = (from: number, to: number): [number, number] => [from * 60, to * 60];
const usual = { closedDates: ["2027-01-01"], step: 30, notice: 60, daysAhead: 30, maxPerCustomer: 3 };

export const businesses = {
  hair: {
    ...usual,
    name: "Kemi's Hair Studio",
    kind: "Hair studio",
    about: "A hair studio in Yaba, Lagos. This is a made-up business used for the demo.",
    address: "12 Example Street, Yaba, Lagos",
    phone: "0800 000 0000",
    services: [
      { id: "wash-set", name: "Wash and set", minutes: 60, price: 8000 },
      { id: "cornrows", name: "Cornrows", minutes: 120, price: 15000 },
      { id: "knotless", name: "Knotless braids", minutes: 240, price: 45000 },
      { id: "wig-install", name: "Wig install", minutes: 90, price: 20000 },
      { id: "retouch", name: "Relaxer retouch", minutes: 90, price: 18000 },
    ],
    hours: [null, h(9, 18), h(9, 18), h(9, 18), h(9, 18), h(9, 19), h(8, 19)],
    policies: [
      "Payment is at the studio, by cash or transfer.",
      "Please arrive 10 minutes early.",
      "Changes and cancellations are free.",
      "Hair extensions are not included in the price of knotless braids or cornrows.",
    ],
    starters: ["How much are knotless braids?", "Can I come for a wig install on Saturday morning?", "Abeg, I wan do cornrows on Tuesday"],
  },
  dental: {
    ...usual,
    name: "Brightside Dental",
    kind: "Dental clinic",
    about: "A dental clinic in Ikeja, Lagos. This is a made-up business used for the demo.",
    address: "4 Sample Avenue, Ikeja, Lagos",
    phone: "0800 000 0001",
    services: [
      { id: "checkup", name: "Check-up", minutes: 30, price: 10000 },
      { id: "cleaning", name: "Scaling and polishing", minutes: 60, price: 25000 },
      { id: "filling", name: "Tooth filling", minutes: 60, price: 30000 },
      { id: "whitening", name: "Teeth whitening", minutes: 90, price: 80000 },
      { id: "braces-consult", name: "Braces consultation", minutes: 30, price: 15000 },
    ],
    hours: [null, h(8, 17), h(8, 17), h(8, 17), h(8, 17), h(8, 17), h(9, 14)],
    policies: [
      "Payment is at the clinic, by card, cash or transfer.",
      "New patients should arrive 15 minutes early.",
      "Changes and cancellations are free up to the day before.",
      "Never give medical advice, a diagnosis or a medicine by chat. Offer a check-up instead.",
      "If someone describes heavy bleeding, swelling of the face or neck, a serious injury, or trouble breathing or swallowing, tell them to go to the nearest hospital emergency department now. Do not offer a booking first.",
    ],
    starters: ["How much is a cleaning?", "I need a check-up on Monday morning", "What do I need for a braces consultation?"],
  },
  car: {
    ...usual,
    name: "Shoreline Car Wash",
    kind: "Car wash",
    about: "A car wash and detailing shop in Lekki, Lagos. This is a made-up business used for the demo.",
    address: "9 Demo Close, Lekki, Lagos",
    phone: "0800 000 0002",
    services: [
      { id: "exterior", name: "Exterior wash", minutes: 30, price: 4000 },
      { id: "full-wash", name: "Inside and outside wash", minutes: 60, price: 7000 },
      { id: "suv-wash", name: "SUV inside and outside wash", minutes: 60, price: 10000 },
      { id: "engine", name: "Engine wash", minutes: 30, price: 6000 },
      { id: "detailing", name: "Full detailing", minutes: 240, price: 60000 },
    ],
    hours: [h(12, 18), h(8, 18), h(8, 18), h(8, 18), h(8, 18), h(8, 19), h(8, 19)],
    policies: [
      "Payment is at the shop, by card, cash or transfer.",
      "Customers can wait in the lounge or leave the car and come back.",
      "Changes and cancellations are free.",
      "Please remove valuables from the car first.",
    ],
    starters: ["How much to wash an SUV inside and out?", "Can I bring my car tomorrow afternoon?", "How long does full detailing take?"],
  },
} satisfies Record<string, Business>;

export type BusinessId = keyof typeof businesses;

/** The business that answers on WhatsApp. */
const LIVE: BusinessId = "hair";

export const isBusiness = (id: unknown): id is BusinessId => typeof id === "string" && Object.hasOwn(businesses, id);

/** Calendars are "live", or "demo:<business>:<visitor>". */
export const businessFor = (calendar: string): Business => {
  const id = calendar.startsWith("demo:") ? calendar.split(":")[1] : LIVE;
  return businesses[isBusiness(id) ? id : LIVE];
};
