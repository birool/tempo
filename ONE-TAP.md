# One-tap audit

Counted in the built app (taps from the Today screen, nothing typed). "Before" is the build before this step.

| Everyday action | Before | Now | How |
|---|---|---|---|
| Start something you do often | 1 | 1 | Quick-start chips (yours first, everyday activities fill in) |
| Switch activity (closes the running one) | 1 | 1 | Same chips say "Switch to" |
| Start what usually comes next | 2–3 | 1 | After something ends or while it runs, the usual follow-up (seen ≥2 times within 20 min) comes first, labelled "usually next" |
| Start something you began a while ago | 6+ (open sheet, fill times) | 2 | Pick "10 min / 30 min / 1 h ago", then the chip. Never reaches into the previous entry; saved as an estimate |
| Stop | 1 | 1 | Undo in the toast |
| Fill a gap with a likely activity / Rest | 1 | 1 | |
| Repeat a routine into a gap | not possible | 1 | "Repeat yesterday / last Tuesday": the best earlier match from confirmed entries, all saved as estimates, one Undo removes them all |
| Confirm a recognized voice command | 1 (or 0 with auto-run) | same | |
| Tick a task off | 1 | 1 | Also swipe right on a phone, with Undo |
| Move a task to the next day | 3 on a phone (the button is hidden there) | 1 | Swipe left on a task row; button on larger screens |
| Start a timer for a task | 1 | 1 | |
| Pick a project | 2–3 | 1 | "Project?" chips from what this activity/category usually belongs to |
| Category for a new entry | typed or picked | 0 | Comes with the pick; custom text gets a guess from your library and history |
| Add a past entry by hand | 6+ | 3 | Pick (1), length chip (1), Add (1); slider and exact fields still there |

Not done, on purpose:
- Swipe on timeline blocks: dragging a block already moves it, and a horizontal swipe would fight that. Their buttons stay.
- Log-row swipe actions and "remember my last project/tags per activity" beyond what the history already carries.
- No confirmation dialogs were added; every one-tap action above has Undo, or is an estimate you can edit.

## Forgotten timer: Transport → Lunch → Shopping → Prayer scenario

Transport starts 12:00, really ended 12:20; Lunch, Shopping, Prayer followed; user opens Tempo at 14:00.
An "interaction" is one tap, or one focus-and-fill of a field. Keystrokes are not counted.

**Before Smart Catch-up** (counted by walking the old screens)

| Route | Interactions |
|---|---|
| Manual: Stop (1) -> open entry, fix end (4) -> Save (1) -> per activity: Add, title, category, start, end, Save (~10) x3 | **~35** |
| With Recall sentence | **~10** |

**Now** (e2e-catchup.cjs, from "Forgot to stop?" to saved)

| Route | Interactions |
|---|---|
| All three from chips (inline, no Save): open (1) -> "20 min" (1) -> Lunch, Shopping, Prayer chips (3) | **5** |
| Switching to something new with a forgotten timer: chip (1) -> "Looks right" (1) | **2** |
| As measured with two items typed (search focus+Enter = 2 each) | **9** |
| Each adjustment (+10m, -10m, tap start nudge) | **+1** |
| Undo the whole repair | **+1** |

## Update (Step 14): catch-up saves with one explicit confirmation
Smart Catch-up no longer writes as you go, so each repair has one extra tap: **Save all changes**. "All three from chips" is now 6 interactions (open, 20 min, three chips, Save); switching with a forgotten timer is still chip, then "Save all changes and switch". Naming a context for the period is +1 (a chip) or one typed name.
