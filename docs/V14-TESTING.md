# V14 live-test checklist

Build: `zft-turn-time` 14.0.0-dev.1. Status: 35 local regression tests passed; initial owner-reported V14 smoke test passed on 2026-12-02 for turn tracking and the automatic end-of-combat report. Broader live acceptance remains pending. See [dated evidence and limits](validation/2026-12-02-initial-v14-smoke.md).

## Installation

Use the independent Foundry 14.371 lab. The recorded lab uses Node 24.22.3 and D&D5e 6.1.1. Turn Time remains system agnostic and has no required module dependency. Leave V13 production untouched. Save a V14 world backup and retain any existing V14 package before replacement.

Extract `zft-turn-time-v14.0.0-dev.1.zip` into V14 `Data/modules/`. Verify `Data/modules/zft-turn-time/module.json` shows `14.0.0-dev.1` with no duplicate nested module directory. Enable ZFT Turn Time, reload the V14 world after the manifest change, and refresh all client browsers. No character import is needed; temporary characters/NPCs are enough for these cases.

Use a GM and player client. Add a second GM for authority cases. The primary GM is the connected GM whose user ID sorts first, as in the original module. Only that GM controls the timer; any GM may manually post the existing public report. Start with two characters and one NPC; assign a character to the player. Report exact Core/system/module versions, client role, action, expected/actual result and console errors.

## Acceptance cases

| Case | Action | Expected |
| --- | --- | --- |
| TT-01 | Start combat, including one initiated by a second GM; inspect first turn | First timer starts once after persisted turn state; no missing initial timer; configured campaign reset happens once |
| TT-02 | Wait approximately 5 seconds, advance through characters, then next round | Exactly one completed sample per real turn; encounter averages/counts/totals and actor/user API aggregates agree |
| TT-03 | Pause at about 5 seconds, wait 10 seconds, resume for 3 seconds, advance | Recorded active time is about 8 seconds; paused wall time excluded |
| TT-04 | Reset while running and while paused; Edit to `1:30`, `90`, `1.5` and `1:02:03` | Only current timer changes; reset/edit preserve paused/running state; prior statistics stay intact |
| TT-05 | Cancel Edit; enter invalid `1:99`; advance turn while an Edit dialog is open and then submit | No unintended change; invalid input is rejected; stale dialog cannot edit the new combatant |
| TT-06 | View sidebar, popped-out tracker and V14 native detached browser-window tracker; switch viewed combats | Live badges update in each view, beneath the correct name; controls affect that view's encounter; native controls remain usable |
| TT-07 | Open player and secondary-GM trackers; disconnect primary GM | Players see timing but no GM controls; secondary GM initially has no timing controls, then gains them when elected; valid paused/running state and history survive |
| TT-08 | Refresh GM/player during a paused and running turn; connect a GM to an encounter with no timer | Existing timer/aggregates persist. A missing timer begins at recovery time, with no invented elapsed sample |
| TT-09 | Set display to both/current/average/off; hide Report; try narrow sidebar, zoom, light/dark themes and grouped NPCs | Mode changes remove obsolete badges immediately; no campaign averages leak into a new encounter; compact control colors/layout and grouping retained |
| TT-10 | Disable NPC tracking; set max turn to 2 seconds and exceed it, then set limit to 0 | NPC/excessive samples excluded as configured; 0 disables maximum; NPC/unowned turns credit primary GM when tracking is enabled |
| TT-11 | Quickly advance twice then end combat; also end during pause and delete an unstarted combat | Final active turn counted once, including accumulated paused duration; no write to a deleted Combat; one automatic report, no report for empty history |
| TT-12 | Reset native combat to round 0; start again; reorder initiative while retaining same current combatant/round | Reset stops timing without an invented completed turn; next start uses fresh encounter statistics; reordering does not restart/count the same turn |
| TT-13 | Click Report, then disable automatic end reporting and end combat | Manual report shows Average, Turns and Total, including safe rendering of names; automatic setting honored; existing public report audience retained |
| TT-14 | Enable the migrated Round Initiative build and representative automation profile | Begin Round, rerolls, make-current-combatant, native previous/next and end-combat behave correctly together; no changed movement history or extra samples from initiative-only reordering |

At original ZIP delivery, all above cases were NOT TESTED in live Foundry. The subsequent owner report confirms basic tracking and an end-of-combat report only; it does not establish full completion of these combined cases. Unreported cases and subcases remain NOT TESTED. DOM tests use simulated tracker markup, not the actual installed system's HTML. Test native detached windows in a browser that supports Foundry's feature. Carolingian UI was disabled in the reported test context; its carousel is not covered by this smoke pass.

## Diagnostics and read-only checks

Expected console messages include `[ZFT] ... v14.0.0-dev.1 ... Initializing ZFT Turn Time`, `Combat timing hooks registered`, `Combat Tracker UI hooks registered`, `Combat timing started`, `Turn recorded`, and `Combat timing finalized`. Edit/reset/pause/resume each log their action. No `Combat ... does not exist`, `Turn timing transition failed`, duplicate report or unhandled promise error should appear.

Read current state without changing it:

```js
const api = game.modules.get("zft-turn-time")?.api;
console.log({
  version: game.modules.get("zft-turn-time")?.version,
  primaryGM: api?.isPrimaryGM(),
  combat: api?.combatState,
  campaign: api?.campaignStats
});
```

## Rollback and reproducible local build

Disable this package in the V14 lab or restore a previously V14-compatible package. Historical 0.3.0 is the V13 fallback, not a V14 rollback package. No flag/setting migration is introduced: same module ID, hidden `campaignStats` world setting, `combatState` flag, schema 2 and schema 1 compatibility. Restoring a world backup is necessary only if deliberately undoing test statistics or other test-world changes. No code change is applied to the V13 server.

For development verification, use Node 24+ and Python 3.10+. Run `npm ci`, `npm test`, then `python3 tools/build.py --output /absolute/output`. Test-only LinkeDOM and css-tree are pinned by `package-lock.json`; no third-party library is imported by runtime code. The build includes all module, source, documentation, tests and original-reference files. It excludes only `.git`, installed test `node_modules` and Python cache files. Source hashes, ZIP CRC/structure, extracted hashes and tests are checked against a clean extraction. The separate build report records the archive SHA-256 and evidence limitations.
