# WhatsApp Booking Agent

An AI agent that answers a business's WhatsApp, books appointments, moves them, cancels them, and hands over to a person when it should. It comes with a demo page where visitors chat with it and watch the diary change.

## How it works

1. A customer writes on WhatsApp. Meta sends the message to `/webhook`, and the signature is checked.
2. The AI reads the conversation and picks an action: check times, book, move, cancel, or ask a person.
3. The booking code decides whether that action is allowed, then saves it.
4. The customer gets one reply, with a receipt written from the database.

## What keeps it reliable

- **No double bookings.** The free-time check and the save are one database step.
- **The AI cannot invent a booking.** Receipts come from the database, and a receipt written by the AI is thrown away. If the AI says it booked something but did not, it is sent back to do it, and the customer is never left with a false "booked".
- **Customers only reach their own bookings.** Identity comes from WhatsApp, never from what someone types.
- **One reply for several quick messages.** Meta charges for each reply, so this saves money too.
- **A daily limit** keeps demo visitors and real customers from using up each other's share of the AI.

## What it costs

The demo is free to run. The AI is Cloudflare Workers AI, which includes 10,000 free units ("neurons") a day and needs no key. On Cloudflare's free plan it stops when the allowance is used up, and starts again at midnight UTC.

To use Claude instead (paid), set `AI_PROVIDER` to `claude` in `wrangler.jsonc` and add `ANTHROPIC_API_KEY`.

A business using this on WhatsApp pays Meta for each reply, at Meta's rate for the customer's country.

## Change it for another business

Businesses live in `src/business.ts`: name, services, prices, opening hours, closed dates and policies. Add an entry for the client and set `LIVE` to its name; that is the one that answers on WhatsApp. The demo page lets visitors switch between three made-up businesses, each with its own rules and diary.

## Run it locally

```bash
npm install
cp .dev.vars.example .dev.vars   # choose an OWNER_KEY
npx wrangler login               # the free AI runs on your Cloudflare account
npm run dev                      # opens on http://localhost:8787
npm test                         # rules, security and WhatsApp handling, no AI needed
npm run eval                     # 12 real conversations with the real AI
```

Before `npm run eval`, add `DEMO_MESSAGES_PER_DAY=500` to `.dev.vars`.

## Put it online (Cloudflare Workers)

1. Create a D1 database called `bookings` and put its ID in `wrangler.jsonc`. The app creates its own tables.
2. In the Cloudflare dashboard, open Workers & Pages, create an application and import this repository. Keep the name `whatsapp-booking-agent` and the deploy command `npx wrangler deploy`.
3. After the first deploy, add a secret called `OWNER_KEY` in the Worker's settings to open the owner's diary.

Every push to `main` then publishes itself. To publish from your own computer instead, run `npx wrangler login` and `npm run deploy`.

## Connect WhatsApp

1. In [Meta for Developers](https://developers.facebook.com), create a business app and add WhatsApp. Meta gives you a test number.
2. Save the values from the app as secrets with `npx wrangler secret put`: `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN` (any random text you choose).
3. In WhatsApp > Configuration, set the callback URL to `https://YOUR-WORKER/webhook`, enter the same verify token, and subscribe to `messages`.
4. Send the test number a message.

The first token Meta shows is temporary. Create a permanent one with a system user before real use.

## For the owner

- `/owner` shows upcoming bookings and people waiting for a reply. Any username, with `OWNER_KEY` as the password.
- `/calendar.ics?key=OWNER_KEY` can be added to Google Calendar, Outlook or an iPhone. Keep that link private.

## Limits

- One appointment at a time: there is no support for several staff yet.
- No reminders yet. Meta requires an approved, paid template for messages sent more than 24 hours after the customer last wrote.
- Photos and voice notes are not read. The agent asks the customer to type.

## Built with

TypeScript, Cloudflare Workers, D1 and Workers AI, and the WhatsApp Cloud API.
