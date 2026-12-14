# Inbox banners, global banners and the state catalogue

Jacob, 2026-12-13, from the Admin / Inbox screen: *"we should prob have banner
options here as well. Lets propose possible banners that could live in the
inbox screen. Such as '5 new incoming calls', '19 customer messages need your
attention' etc. Later on, we'll work on global banners for admins. Because
something like an incoming call should grab employee attention from wahtever
screen they're on. Or an order shipment is delivered for an order their
managing. ... Lets also ensure we have other banners/activities/things liike
that that might have many states well documented for past and future
features. Likely we'll have to backfill."*

Three parts: the Inbox banners (proposed now, in Figma), the global admin
banners (later, in the Global file `Z6veQwny6uWfx2qochRU4D`, empty today) and
the state catalogue (ruling 175). Nothing here is built.

> **Parked, 2026-12-13.** Jacob: "We'll have to try again on the inbox
> banners. But lets not mess with it for now. That incoming call one should be
> a global banner though." Section 1 stays as written and nothing is built
> from it. The incoming call moves to section 2, and section 2 is drawn now
> on a "Banners" page in the Global file.

## 1 · Inbox banners (proposal)

A banner is a count over a filter the list can also show. Its action applies
that filter, or opens the call. The Figma worker lays one banner per kind
beside Admin / Inbox in the People file, singular and plural, so Jacob can
strike or add.

**Calls**

1. Incoming call — "Incoming call · Marguerite Dupont" · Answer, Send to
   voicemail · live; stays until the call is answered or ends.
2. Missed calls — "1 missed call" / "5 missed calls" · View calls.
3. New voicemails — "3 new voicemails" · Listen.

**Messages**

4. Unread customer messages — "19 customer messages need your attention" ·
   View unread.
5. New lead messages — "2 leads wrote in" · View leads.
6. Unknown numbers — "3 messages from numbers we do not know" · Match to a
   person.
7. Photos received — "3 conversations have new photos" · View (a photo of
   scrap is the start of an estimate).
8. Waiting past the target — "4 conversations have waited more than 1 hour" ·
   View · warning. The target is the first-contact target in `crm.targets`.
9. No owner — "7 conversations have no owner" · Assign.
10. Yours — "6 of your conversations are waiting" · View mine. An employee
    with viewer scoping (ruling 155) sees this in place of 4.

**Delivery and consent**

11. Failed sends — "2 texts did not send" · Retry · danger.
12. Opted out — "1 customer replied STOP. You cannot text them." · info.
13. Texting is down — "Texting is down. Messages wait in the queue." ·
    danger · cannot be dismissed.

**Follow-up**

14. Follow-ups due — "4 follow-ups are due today" · View. Depends on the
    follow-up kind in `docs/waves/lead-activity.md` (kind 7).

### Rules proposed with them

- A count of zero shows no banner. Singular and plural wording are both drawn.
- Intents: live, danger, warning, attention, info. Order on the screen is that
  order.
- At most two banners stack above the list; the rest fold into "+3 more",
  which opens all of them.
- Dismiss hides a banner until its count rises. Live and danger banners cannot
  be dismissed.
- Mobile: one line; the whole banner is the action.
- Every count comes from one read, `GET /api/inbox/summary`, built in SQL and
  scoped to the viewer. The frontend counts nothing.
- The Library has `Banner` (eyebrow, title, description, action: a page band)
  and `Alert` (intents). The worker draws with the nearest one and reports
  what it lacks (count, dismiss, stack). A new variant is a Library change and
  waits for Jacob's publish.

### What each count needs

| banner | source today | gap |
|---|---|---|
| 2, 3 | `crm.calls` inbound, `read_at` null; voicemail is a status | none |
| 4, 5, 6 | `crm.sms_messages` inbound, `read_at` null; the inbox view has `kind` customer, lead, unknown | none |
| 7 | `crm.sms_message_images` | none |
| 8 | first unread inbound time against `crm.targets` | a target for replies, or reuse first contact |
| 9, 10 | `assigned_to_id` on the person | none |
| 11 | SMS delivery status | check that a failed status is stored |
| 12 | `crm.consent_events` | none |
| 13 | provider health | not recorded for Twilio |
| 14 | follow-ups | no table yet |
| 1 | Twilio call status `ringing` | a live channel to the browser; none exists |

## 2 · Global admin banners

Jacob, 2026-12-13: "You can edit the global file, that's why I created it.
Make a new page for the global banners." Drawn on a "Banners" page in the
Global file, every banner with every state (ruling 175). No code yet.
**Drawn 2026-12-13: the call banner**, set 12:302 on page 10:57, ten states
(`docs/design/state-catalogue.md`, "Global banner: call"); it waits on
Jacob's review (S24 in `docs/design/states-to-review.md`). The other
candidates are not drawn:

- Incoming call, from any screen.
- A shipment was delivered for an order you manage.
- An order was placed; an order was assigned to you.
- A customer wrote on a conversation you own; a lead was assigned to you.
- A payment failed; a dispute opened; a payout failed.
- An inbound package arrived; a refiner settlement arrived.
- The spot feed is down; a spot lock is about to expire.

Decisions that work will need: the live transport (a connection the server
holds open to each browser tab so it can push an event, by server-sent events
or a WebSocket; today a screen only learns something when it asks), scoping per employee, sound and do-not-disturb, and where they sit (a
band under the shell header, or a toast stack).

## 3 · The state catalogue (ruling 175)

`docs/design/state-catalogue.md` lists every element with many states: each
banner, activity kind, status and badge, per feature. An entry gives every
state, its wording, intent and icon, the table or enum that holds it, and the
Figma node that draws it (or "not drawn"). A new one is catalogued and drawn
before it is built. The first pass is a census of what the code and the
database hold today; the "not drawn" rows are the Figma backfill queue.
