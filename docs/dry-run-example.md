# Dry run of the comment-to-DM flow

Worker: http://localhost:8799 (DMS_DRY_RUN=1, fresh local database). Simulated start: 2026-11-29T10:30:44.376Z

▶ 1. Set up automation A on an existing reel (keywords "guide", "free guide"; follow check on; nudge after 60 min; two links)
   ✓ automation #1 watching post P1

▶ 2. @alice comments “send me the GUIDE please” on the reel
   ↳ public reply under the comment: “Just sent it over 💌”
   ↳ private reply DM: “Hey! Thanks for the comment 🙌 Tap the button and I'll send you the link.” [▶ Send me the link]
   ✓ public reply posted (one line picked at random)
   ✓ opening DM sent as a private reply with one button
   ✓ status: Opening DM sent — waiting for them to tap "Send me the link"

▶ 3. Meta retries the same webhook (same comment id)
   ↳ (nothing sent)
   ✓ handled exactly once — nothing sent twice

▶ 4. @bob comments “is this a guidebook?” (no whole-word keyword)
   ↳ (nothing sent)
   ✓ nothing sent
   ✓ activity shows: skipped — no keyword

▶ 5. I comment “guide” on my own reel
   ↳ (nothing sent)
   ✓ own comments are ignored

▶ 6. @carol's comment from before the automation was switched on arrives late
   ↳ (nothing sent)
   ✓ left alone (ManyChat or I may already have answered it)
   ✓ activity: Comment was made before this automation was switched on — left alone

▶ 7. @alice taps “Send me the link” — she does not follow me yet
   ↳ DM to u_alice: “Almost there! Follow me first, then tap the button below and the link is yours 👇” [▶ I'm following]
   ✓ asked to follow first, with an “I'm following” button (ask 1 of 2)

▶ 8. @alice taps “I'm following” (Instagram still says she isn't following)
   ↳ DM to u_alice: “Almost there! Follow me first, then tap the button below and the link is yours 👇” [▶ I'm following]
   ✓ asked a second time (ask 2 of 2)

▶ 9. @alice taps “I'm following” again
   ↳ DM to u_alice: “Here you go 👇” [🔗 Get the guide → http://localhost:8799/go/eyJyIjoxLCJhIjoxLCJpIjowLCJ1Ijoi…] [🔗 Watch the video → http://localhost:8799/go/eyJyIjoxLCJhIjoxLCJpIjoxLCJ1Ijoi…]
   ✓ link DM sent anyway, with 2 tracked link buttons
   ✓ status: Link sent (they still didn't show as a follower after two asks — sent anyway, Instagram can lag behind a new follow)

▶ 10. Meta retries @alice's last tap
   ↳ (nothing sent)
   ✓ duplicate tap ignored

▶ 11. @dave (already a follower) comments “Free Guide!!”, taps, and opens the link
   ↳ public reply under the comment: “Just sent it over 💌”
   ↳ private reply DM: “Hey! Thanks for the comment 🙌 Tap the button and I'll send you the link.” [▶ Send me the link]
   ↳ DM to u_dave: “Here you go 👇” [🔗 Get the guide → http://localhost:8799/go/eyJyIjo1LCJhIjoxLCJpIjowLCJ1Ijoi…] [🔗 Watch the video → http://localhost:8799/go/eyJyIjo1LCJhIjoxLCJpIjoxLCJ1Ijoi…]
   ✓ link sent straight away — he follows
   ✓ /go/ redirect → https://example.com/guide
   ✓ click recorded
   ✓ a forged /go/ token is rejected (404)

▶ 12. @erin sends me “GUIDE” as a DM
   ↳ DM to u_erin: “Here you go 👇” [🔗 Get the guide → http://localhost:8799/go/eyJyIjo2LCJhIjoxLCJpIjowLCJ1Ijoi…] [🔗 Watch the video → http://localhost:8799/go/eyJyIjo2LCJhIjoxLCJpIjoxLCJ1Ijoi…]
   ✓ link sent straight away (window already open, no button step)

▶ 13. Seen receipt, reaction, edit and my own echo arrive
   ↳ (nothing sent)
   ✓ all ignored

▶ 14. Security: forged signature, webhook verification challenge
   ✓ webhook with a bad signature → 401
   ✓ verification challenge answered with the right verify token
   ✓ wrong verify token → 403
   ✓ automation API without the password → 401

▶ 15. Instagram's hourly limit: set the limit to what's already been sent, then @ivy comments
   ↳ public reply under the comment: “Check your DMs ✨”
   ✓ public reply posted, private reply held back
   ✓ activity: Hourly private-reply limit reached — queued, will send automatically
   … the limit frees up; the 5-minute cron runs
   ↳ private reply DM: “Hey! Thanks for the comment 🙌 Tap the button and I'll send you the link.” [▶ Send me the link]
   ✓ queued private reply sent by the cron — never dropped

▶ 16. 60+ minutes later: cron checks for nudges
   ↳ DM to u_alice: “Just in case you missed it, here's the link again 👇” [🔗 Get the guide → http://localhost:8799/go/eyJyIjoxLCJhIjoxLCJpIjowLCJ1Ijoi…] [🔗 Watch the video → http://localhost:8799/go/eyJyIjoxLCJhIjoxLCJpIjoxLCJ1Ijoi…]
   ↳ DM to u_erin: “Just in case you missed it, here's the link again 👇” [🔗 Get the guide → http://localhost:8799/go/eyJyIjo2LCJhIjoxLCJpIjowLCJ1Ijoi…] [🔗 Watch the video → http://localhost:8799/go/eyJyIjo2LCJhIjoxLCJpIjoxLCJ1Ijoi…]
   ✓ @alice gets one nudge (link not opened yet)
   ✓ @dave gets no nudge (he already opened the link)
   ↳ (nothing sent)
   ✓ nobody is nudged twice

▶ 17. "Next post" automation B, created with the command line: keyword "recipe", --direct
   $ ✓ Created automation #2 on http://localhost:8799
   $   Waiting for your next post whose caption mentions "recipe" — it connects itself (checked every 5 minutes, or on the first keyword comment).
   $   Keywords: recipe
   $   Flow: public reply → link DM
   $   Links: Get the recipe → https://example.com/recipe
   ✓ B is waiting for my next post
   … I publish a new reel whose caption says "Comment RECIPE"
   ✓ cron connected it: automation 2 → post P2
   ↳ public reply under the comment: “In your DMs 🙌”
   ↳ private reply DM: “Here's the recipe 🍝” [🔗 Get the recipe → http://localhost:8799/go/eyJyIjo4LCJhIjoyLCJpIjowLCJ1Ijoi…]
   ✓ direct mode: the private reply is the link DM itself

▶ 18. @hank's account can't receive buttons in a private reply
   ↳ public reply under the comment: “In your DMs 🙌”
   ↳ private reply DM (plain text): “Here's the recipe 🍝 ⏎ Get the recipe: http://localhost:8799/go/eyJyIjo5LCJhIjoyLCJpIjowLCJ1IjoiaHR0cHM6Ly9leGFtcGxlLmNvbS9yZWNpcGUifQ.vGJqOelqABSVUc_MAYBraw”
   ✓ fell back to plain text with the (tracked) link in it

▶ 19. Trial reel: automation C waits for keyword "preset"; the new reel never shows in the media list
   ✓ cron can't see the trial reel, C keeps waiting
   ↳ public reply under the comment: “In your DMs 🙌”
   ↳ private reply DM: “Hey! Thanks for the comment 🙌 Tap the button and I'll send you the link.” [▶ Send me the link]
   ✓ the first keyword comment connected C to the trial reel
   ✓ and @gina got her opening DM

▶ 20. A comment whose webhook never arrived (catch-up)
   ↳ public reply under the comment: “Check your DMs ✨”
   ↳ private reply DM: “Hey! Thanks for the comment 🙌 Tap the button and I'll send you the link.” [▶ Send me the link]
   ✓ cron found @jack's comment and handled it
   ✓ already-handled and pre-switch-on comments left alone

▶ 21. 24-hour window: @kim gets the link, then nothing happens for a day
   ↳ public reply under the comment: “Check your DMs ✨”
   ↳ private reply DM: “Hey! Thanks for the comment 🙌 Tap the button and I'll send you the link.” [▶ Send me the link]
   ↳ DM to u_kim: “Here you go 👇” [🔗 Get the guide → http://localhost:8799/go/eyJyIjoxMiwiYSI6MSwiaSI6MCwidSI6…] [🔗 Watch the video → http://localhost:8799/go/eyJyIjoxMiwiYSI6MSwiaSI6MSwidSI6…]
   ↳ (nothing sent)
   ✓ nudge skipped — the window (24h minus a 10-minute margin) had closed

▶ 22. @erin DMs “delete my data”
   ↳ DM to u_erin (plain text): “Done — every record this bot kept about you has been deleted.”
   ✓ all of @erin's records deleted

## Funnels
   #1 Free guide reel: Comments 5 → DMs 5 → Taps 3 → Links 3 → Clicks 1
   #2 Keyword: recipe: Comments 2 → DMs 2 → Taps 0 → Links 2 → Clicks 0
   #3 Presets: Comments 1 → DMs 1 → Taps 0 → Links 0 → Clicks 0

## Activity (newest first)
   @kim           link_sent      Link sent · nudge skipped (the 24-hour messaging window had closed)
   @jack          waiting_tap    Opening DM sent — waiting for them to tap "Send me the link"
   @gina          waiting_tap    Opening DM sent — waiting for them to tap "Send me the link"
   @hank          link_sent      Link sent as plain text (their account can't receive buttons)
   @frank         link_sent      Link sent
   @ivy           waiting_tap    Opening DM sent — waiting for them to tap "Send me the link"
   @dave          clicked        Link clicked
   @carol         skipped        Comment was made before this automation was switched on — left alone
   @bob           skipped        Comment doesn't contain the keyword
   @alice         link_sent      Link sent (they still didn't show as a follower after two asks — sent anyway, Instagram can lag behind a new follow) · nudge sent (no click after 60 min)

✓ All checks passed · 25 would-be messages in the outbox, nothing sent to Instagram.
