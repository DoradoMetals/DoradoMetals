# Lead activity: what the feed can show

Jacob, 2026-12-13, from the empty Activity card on staging ("Nothing yet"):
*"propose all the leads activities that you can think of, off to the side in
figma. Then once you and me have agreed upon that, we can go check and see
what's available to populate/migrate from legacy data."*

This is the proposal. The Figma worker lays it out beside the Leads screen
in the People file as one Activity row per kind, grouped as below, so Jacob
can strike or add. Nothing here is built; the agreed list becomes the
`crm.activity` kinds, and only then do we look at what `exchange` holds for
each.

Every row: icon (ruling 166 registry), one sentence in the past tense with
the lead's name as the subject or object, the actor (an employee, the lead
themself, or System), and the time.

## Lifecycle

1. Lead created — one row, "Became a lead from {source}"; the source is one
   of the `leads.sources` labels (Sell form, Trade referral, Customer
   referral, Self created, Walk-in; migration 233). People file: Item
   variant `Kind=Lead created` 692:23622, Source set 692:23611.
2. Status changed — New → Contacted, Contacted → Responded, → Converted,
   → Archived, and back.
3. Converted to a customer — with the order it opened (PO-2481) and whether
   the estimate was carried.
4. Archived; Restored.
5. Merged into another lead (a duplicate).

## Assignment

6. Assigned to an employee; Reassigned; Unassigned.
7. Follow-up scheduled; Follow-up due; Follow-up overdue (System).

## Conversations

8. Call placed — outcome: answered, voicemail, no answer; duration.
9. Call received.
10. Text sent; Text received (with "+2 images" when it carried any).
11. Email sent; Email received.
12. SMS consent given; SMS consent revoked (STOP); contact preference
    changed.

## Estimate

13. Estimate item added; Item changed; Item removed.
14. Images attached to an item.
15. Estimate sent to the lead (by text or email); Estimate viewed by the
    lead (if the link is tracked).
16. Estimated value changed (the total moved by more than the rate change).

## Documents

17. Document sent — Rates Sheet, Quote Guide, Sell Form, Assay Results;
    Document downloaded by the lead.
18. Sell form received back.

## Appointments and shipping

19. Appointment scheduled; Rescheduled; Cancelled; Completed (walk-in).
20. Shipping kit requested; Kit label sent; Kit received.

## Details

21. Contact details changed — phone, email, location.
22. Note added; Note edited.
23. Source corrected.

## Not activity

Page views, list exports and reads of any kind: noise, never in the feed.
Feed-health and system errors live in their own tables (ruling for the
Pricing feed, staging item 4 of 2026-12-12).

## Then

Once Jacob has struck and added: for each kind that stays, find the legacy
rows in `exchange` that can seed it (leads, notes, messages, calls, estimate
items, status columns and timestamps), write the backfill, and only then
build the feed.
