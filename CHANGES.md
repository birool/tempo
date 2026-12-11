# Tempo: Step 7 (my day, activity library, Turkish recall) on top of Steps 1 to 6

No Worker, D1 or migration changes. Everything new is optional data, so existing data loads unchanged.

## What is new
- **When my day starts** (Prefs.dayChange, minutes after midnight, default 0 = midnight). The timeline, totals, gaps, plan keys, Insights and Recall follow it. Storage still buckets by calendar week (`calendarMidnight`), so nothing saved moves. Tempo suggests a time from your quiet hours (`dayboundary.ts`) as a card on Today and in "My day and activities".
- **Activity library** (Category.activities: name, aliases, typicalMin, rest). Accent- and case-insensitive matching (Namaz = Namz = Ikindi namazi). Suggestions are gathered from history; accepting can fill empty categories and tidy spellings of past entries, only if ticked, with one Undo. The start card and the entry editor recognise library titles and bring the category (visible, changeable; existing entries are never given a category silently).
- **Rest** (sleep, uyku, nap) is recognised with no setup. It is kept out of "where it went", the longest stretch, the hour view and daily observations, and a running sleep is not treated as a forgotten timer before 14 hours.
- **Insights**: Awake / Rest, shares of waking time, hour strip starts at the day change, "tracked every day" says when days are thin, comparisons need at least an hour to compare with, "Biggest activities".
- **Recall your day in Turkish** (`turkish.ts`): 11:30'da, saat, civari/gibi/yaklasik, kadar, sonra, evden ciktim, eve geldim, durations (yarim saat, 40 dk, iki saat). Titles stay as written; closing verbs are trimmed (Hastaneye gittim -> Hastaneye).

## Where to look
src/core: activities.ts, dayboundary.ts, turkish.ts, time.ts (day change helpers), insights.ts, forgotten.ts, gaps.ts, tasks.ts, reconstruct.ts.
src/ui: MyDayDialog.tsx, DayChangeNudge.tsx; changed: Insights, Timeline, TimerCard, EntrySheet, Today, Palette, App.

## Preview build
`PREVIEW_DATA=preview-data/entries.json node build.mjs` writes dist/preview.html with those entries loaded in memory. It saves and syncs nothing. The normal `npm run build` carries no data.

## Checks
npm run typecheck, npm test (131 tests), npm run build. Browser checks: test/e2e-*.cjs (Playwright). e2e-plan.cjs has a failing "evening opens Plan on tomorrow" check that also fails on the previous build (it depends on the time of day).

---

# Tempo: Steps 1 to 6

No Worker, D1 or migration changes. Every new field is optional, so existing data loads unchanged.

## Data (all optional, additive)
Entry: certainty ('estimated'), corrected, inbox, and reserved sessionId / context.
Task: fields (differences from its category). FieldDef: required. New field types: time, duration, checkbox, location.

## New core modules (src/core)
timeline-edit, provenance, forgotten, gaps, inbox, reconstruct, observations. Each is pure and has tests in test/.

## New UI (src/ui)
ForgottenCard, GapPanel, InboxCard, ReconstructDialog, TaskFieldsEditor, quiet.ts (device-local "not now").

## Checks
npm run typecheck, npm test, npm run build. Browser checks: test/e2e-*.cjs (Playwright), run with
NODE_PATH=<global node_modules> node test/e2e-tl.cjs <path to dist/index.html>

src/core/persist copy.ts is a stray copy of persist.ts and can be deleted.

## Step 8 — Backup / restore and voice commands

**Backup & restore** (My day → Backup tab, also in the command palette)
- Save a full backup (JSON: entries, categories + activity library, tasks, projects, goals, reflections, settings) or a spreadsheet (CSV).
- Restore from a Tempo JSON, Tempo CSV or raw table CSV. You always see a preview first: what will be added, what is already there, what differs (yours are kept unless you tick "use the file's newer version"), what you deleted. Importing is idempotent and one Undo reverts it. Settings are not imported.
- Downloads work in any browser (Blob fallback), not only the viewer.

**Voice commands** (mic button in the header, palette: "Say what I'm doing")
- Say or type: "start reading", "switch to emails", "pause", "I'm back", "I'm done", "started 20 minutes ago". English and Turkish (kahvaltı yapıyorum, bitti, mola).
- Tempo shows what it understood; clear commands run after 3 s (can be turned off, Cancel any time). Past events ("lunch from 13:00 to 13:40") go to Recall for review.
- Uses the browser's Web Speech API: Chrome/Edge send audio to their speech service, Safari has its own, Firefox has none (typing works everywhere). It listens only after a tap, once. No wake word or background listening on the web.
- Tests: test/backup.test.ts, test/voice.test.ts, e2e-step8.cjs, e2e-step8-phone.cjs.

## Step 9 — Pick, don't type; and a time slider

- **Activity picker** (new entry sheet): instead of a title and a category field you get what you usually do around now, everyday activities for the hour (English/Turkish names, mapped onto your categories), and a search box that doubles as "type your own" (Enter uses what you typed; its category is guessed from your library/history). After picking, a summary line shows the choice; "Change" and "Rename or category" bring back the plain fields. Editing an existing entry is unchanged.
- **Smart suggestions** (`core/picker.ts`, `core/catalog.ts`): your own days lead, then your activity library, then the general set weighted by the hour (narrow windows such as breakfast beat broad ones such as emails). A title is never duplicated across languages. Nothing from the general set is saved until picked.
- **Quick start chips** on Today now use the same suggestions, so a new person has something to tap on day one. The start card recognises everyday titles ("Lunch", "Kahvaltı") and gives them their usual category.
- **Time slider** (`ui/TimeRange.tsx`): two handles above the exact start/end fields (which stay and stay in sync). 5-minute steps, Day / 6 h / 2 h zoom for precision, your other entries drawn behind the handles, a hatched future you cannot slide into, quick "Lasted" chips (including the usual length of the thing you picked) and "Until now". Keyboard: arrow keys on each handle. A running timer only gets a start handle.
- Tests: test/picker.test.ts, e2e-step9.cjs (desktop + phone).

## Step 10 — One-tap pass (see ONE-TAP.md for the tap counts)

- **Started earlier**: while nothing is running, "Now / 10 min / 30 min / 1 h ago" above the quick-start chips. Backdating is bounded by the end of the previous entry (or the start of the running one) and saved as an estimate.
- **Usually next**: `usualNext` (core/picker.ts) finds what has followed an activity at least twice; the chip is first and labelled.
- **Repeat a routine** (`core/routine.ts`, GapPanel): confirmed entries only, 30 min–8 h gaps, ≥60% coverage, preferring the same weekday; saved as estimates; one Undo.
- **Swipe on task rows** (`ui/swipe.ts`): touch only, right = done, left = move on; both with Undo and both still available as buttons.
- **Project chips** in the entry sheet.
- Tests: test/routine.test.ts (5), e2e-step10.cjs.

## Step 11–13 — Smart Catch-up for forgotten timers (inline, applied as you go)

- **Step 13: inline.** No window and no Save. The card sits on Today above the timer. The first tap (a length, a chip, or "Looks right. Switch to X" / "End at HH:MM") ends the forgotten timer; every later tap updates the same entries in place. Nothing is written before that first tap. "Undo all" (or the toast) restores everything; "Done" closes. Switching with a forgotten timer is 2 taps (chip, Looks right). The text below describes the model, which is unchanged.

- **Trigger** (`suspiciousOnSwitch`, `catchUpGuard` in actions.ts): starting something while the running timer is far past its usual length (1.6x or +25 min, at least 45 min; 2 h with no history; sleep after 14 h) opens the Catch-up sheet instead of ending it now. Also: "Catch up…" on the "Still going?" card, and "Forgot to stop?" on a timer running 45+ min. Backdated starts, no suspicious timer, or "I just finished it. Switch now" keep the normal one-tap switch.
- **Model** (`core/catchup.ts`): one sequential list. Origin activity gets a length (quick buttons 5/10/15/20/30/45/60 that fit, plus your usual; default = usual, else 30 min marked estimate); its end is shown immediately. Then "What did you do afterwards?" chips (usual followers, recent, frequent, same time of day, open tasks, library, search, or type a new one) add items; each starts where the previous ends. Per item: -10/-5/+5/+10, minutes field, up/down, remove; tapping the start time nudges it - later leaves an "Unclassified" gap, earlier shortens the previous item (min 5). Changing a length recalculates everything after it; fixed starts are kept. The period ends at the first entry you already recorded (or now); items that do not fit block Save and say why.
- **Words or voice**: Recall's sentence/mic fills the same list (re-anchored to the real start). Mic = browser Web Speech.
- **Save all changes** is one operation (`confirmCatchUp`): origin ended at the corrected time, new entries (source 'gap', task/project links kept, estimates flagged), then the pending timer starts. Nothing is written before Save. One Undo reverses all of it, restoring the timer, pauses and certainty.
- Tests: test/catchup.test.ts (15), e2e-catchup.cjs (desktop + phone). Tap counts: ONE-TAP.md.

## Step 14 — Contexts and secondary activities

- **Model (no migration, nothing new to sync):** `Entry.ctx` (a label such as "Café") and `Entry.secondary[]` (intervals inside one entry) are optional JSON fields on the existing entries. Contexts are never time; secondary time is never added to the entry or the day. Totals and stats read entries only, so they cannot inflate. Logic: `src/core/layers.ts`.
- **Switching** the main activity inherits the running entry's context (or that of an entry that ended within 15 min) and carries an open secondary onto the new entry (closed on the old one at the switch).
- **Changing context** while something runs cuts the entry at that moment and continues it as the next entry (same title, task, project, details), so the timer never stops or is interrupted; Undo reverses it. In an entry's first 2 minutes, or while paused, the label is simply set.
- **Context sessions** are derived: consecutive entries with the same context, gaps up to 20 min. Limitation: a context cannot exist over time with no entry under it.
- **Running card** (`ui/Layers.tsx`): "Add context" chip (history-based choices, free text, "None. I left"); "You're probably at Office. Use Office?" only when your own history for this hour and kind of day is clear (3+ times and twice any other), never from location; "Also doing…" with Stop and Make main.
- **Timeline:** context bracket in the gutter; hatched strip inside a block for secondary time; "Also: …" line in tall blocks.
- **Retrospective editing:** entry sheet has Context and "Also doing" rows (from/until times, validated: inside the entry, one at a time).
- **Catch-up:** one optional "Where were you?" for the whole period (applied to every entry made), and a per-item "Also doing…" note (covers that item's time; adjust the interval in the entry sheet).
- Tests: test/layers.test.ts (9), catchup.test.ts (+1), e2e-layers.cjs, e2e-layers2.cjs.

## Step 15 — Tighter running card, slider-first catch-up

- **Running card:** category moved beside "Started …" (right-aligned); Context and "Also doing…" share one row; Stop & save, Pause, Switch, Forgot to stop?, Discard are one row (labels on wide screens, icons only on phones, all with tooltips/aria-labels). "Picked up from…" no longer drops its icon onto a separate line.
- **Catch-up:** slider for the end time with a small "End here" button beside it (drag only moves the proposal; the button applies; after that the slider updates live). Quick lengths stay as small chips beneath. "Pick the time…" removed from the Still going? card. "Where?" is one compact row.
- **Placement:** the catch-up card now slides down directly under the running card (where you tapped) instead of opening at the top of the page, and scrolls itself into view if needed.

## Step 15b — "Still going?" card

- Two buttons ("Yes, still on it", "Catch up…") and, beneath them on one row, a slider with the chosen end time and a small "End here" button on the right. The old "End at …" and "Pick the time…" buttons are gone. The time you pick is treated as your own (not an estimate).
- Fixed: sliders that step by 5 (timers over 3 h) could not land on whole hours because the step counted from 1; they now step from 5.

## Step 15c — one card for "Still going?" and catch-up

- A timer that looks forgotten now opens the catch-up inline automatically (no "Catch up…" button, no second step). The card: question and "Yes, still on it" (hides it 90 min), slider + time + End here, quick length chips, "What did you do afterwards?" (activities, tasks, search), optional "Where?". First tap on a chip or End here applies and the timer is stopped; later taps update in place; Undo all / Done.
- Switching activity while a timer is far overrun opens the same card with "End here & switch" (or "I just finished it. Switch now").
- The review summary and unclassified row appear only after the first change. Undo also snoozes the question so it does not reappear at once.

## Step 15d — Fix: Start did nothing on older Samsung Internet

- Cause: `Array.prototype.at` (used when drawing a running timer) does not exist before Chromium 92 / Samsung Internet 16, so starting a timer threw and the screen never updated.
- Fix: `src/polyfills.ts`, loaded first, fills `at`, `findLast`, `findLastIndex`, `Object.hasOwn`, `replaceAll` only when missing. Test: `test/e2e-old-browser.cjs` removes those built-ins and checks Start still works.

## Step 15e — Fix: Start did nothing in the chat preview

- Cause: the preview frame is sandboxed without `allow-forms`, and browsers then refuse a form submit before any `submit` event fires, so Start (a submit button) and Enter did nothing. Console: "Blocked form submission … sandboxed".
- Fix: `src/forms.ts` runs the form's own `submit` event for submit-button clicks and Enter (still honouring field validation); nothing else changes. Test: `test/e2e-sandbox.cjs` loads Tempo in a sandboxed iframe (confirmed failing before, passing now).
