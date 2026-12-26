// Everything about the business lives here. Change this file for each new client.

export type Service = { id: string; name: string; minutes: number; price: number };

export const business = {
  name: "Kemi's Hair Studio",
  about: "A hair studio in Yaba, Lagos. This is a made-up business used for the demo.",
  address: "12 Example Street, Yaba, Lagos",
  phone: "0800 000 0000",
  timeZone: "Africa/Lagos",
  currency: "₦",

  services: [
    { id: "wash-set", name: "Wash and set", minutes: 60, price: 8000 },
    { id: "cornrows", name: "Cornrows", minutes: 120, price: 15000 },
    { id: "knotless", name: "Knotless braids", minutes: 240, price: 45000 },
    { id: "wig-install", name: "Wig install", minutes: 90, price: 20000 },
    { id: "retouch", name: "Relaxer retouch", minutes: 90, price: 18000 },
  ] as Service[],

  /** Opening hours in minutes after midnight, Sunday first. null means closed. */
  hours: [
    null,
    [9 * 60, 18 * 60],
    [9 * 60, 18 * 60],
    [9 * 60, 18 * 60],
    [9 * 60, 18 * 60],
    [9 * 60, 19 * 60],
    [8 * 60, 19 * 60],
  ] as ([number, number] | null)[],

  /** Dates the business is closed, such as public holidays. */
  closedDates: ["2027-01-01"] as string[],

  /** Start times are offered every this many minutes. */
  step: 30,
  /** How soon someone can book, in minutes. */
  notice: 60,
  /** How far ahead someone can book, in days. */
  daysAhead: 30,
  /** The most upcoming bookings one customer can hold. */
  maxPerCustomer: 3,

  policies: [
    "Payment is at the studio, by cash or transfer.",
    "Please arrive 10 minutes early.",
    "Changes and cancellations are free.",
    "Hair extensions are not included in the price of knotless braids or cornrows.",
  ],
};
