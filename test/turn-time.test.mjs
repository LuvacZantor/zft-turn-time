import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const require = createRequire(process.env.ZFT_TURN_TIME_TEST_DEPS ?? new URL("../package.json", import.meta.url));
const { parseHTML } = require("linkedom");
const css = require("css-tree");
const ID = "zft-turn-time";
const hooks = new Map();
const realNow = Date.now;
let now = 10000, settings, campaignWrites, flagWrites, messages, notifications, apps = [], intervalCallback, barrier;
Date.now = () => now;
globalThis.Hooks = {
  on: (event, fn) => { const list = hooks.get(event) ?? []; list.push(fn); hooks.set(event, list); },
  once: (event, fn) => { const list = hooks.get(event) ?? []; list.push(fn); hooks.set(event, list); },
  callAll: (event, ...args) => { for (const fn of hooks.get(event) ?? []) fn(...args); }
};
class Collection extends Map { *[Symbol.iterator]() { yield* this.values(); } }
const gm = { id: "gm-a", name: "GM A", active: true, isGM: true };
const gm2 = { id: "gm-b", name: "GM B", active: true, isGM: true };
const player = { id: "player", name: "Player", active: true, isGM: false };
globalThis.window = { setInterval: callback => { intervalCallback = callback; return 1; } };
globalThis.foundry = { applications: { api: { DialogV2: { input: async () => null } } } };
function environment() {
  for (const app of apps) Hooks.callAll("closeCombatTracker", app);
  apps = []; now = 10000; campaignWrites = 0; flagWrites = 0; messages = []; notifications = []; barrier = null;
  gm.active = gm2.active = player.active = true;
  settings = new Map([
    ["campaignStats", { actors: {}, users: {} }], ["trackNPCs", true], ["maxTurnSeconds", 600],
    ["displayMode", "both"], ["resetOnCombat", false], ["showReportButton", true], ["autoReportEnd", true]
  ]);
  const { document, HTMLElement, Event } = parseHTML("<html><body></body></html>");
  Object.assign(globalThis, { document, HTMLElement, Event });
  globalThis.game = {
    user: gm, combat: null, combats: new Collection(), users: new Collection([gm2, player, gm].map(u => [u.id, u])),
    settings: {
      get: (_id, key) => structuredClone(settings.get(key)),
      set: async (_id, key, value) => {
        if (barrier) await barrier;
        settings.set(key, structuredClone(value)); campaignWrites++;
      },
      register: (_id, key, config) => { if (!settings.has(key)) settings.set(key, structuredClone(config.default)); }
    },
    modules: new Map([[ID, {}]])
  };
  globalThis.ui = { notifications: { warn: s => notifications.push(s), info: s => notifications.push(s) } };
  globalThis.ChatMessage = { create: async data => { messages.push(data); return data; } };
  foundry.applications.api.DialogV2.input = async () => null;
}
environment();
const timer = await import("../scripts/timer.js");
const store = await import("../scripts/store.js");
const view = await import("../scripts/ui.js");
const { buildAPI } = await import("../scripts/api.js");
timer.registerTimerHooks(); view.registerUIHooks();
beforeEach(environment);
after(() => { Date.now = realNow; });
async function emit(event, ...args) { return Promise.all((hooks.get(event) ?? []).map(fn => fn(...args))); }
const tick = () => new Promise(resolve => setImmediate(resolve));

function combat(id = "encounter") {
  const actor = (id, type, owned) => ({ id, name: id, type, testUserPermission: user => owned && user.id === player.id });
  const combatants = new Collection([
    ["c1", { id: "c1", name: "Alpha", actor: actor("actor-a", "character", true) }],
    ["c2", { id: "c2", name: "Beta", actor: actor("actor-b", "character", true) }],
    ["npc", { id: "npc", name: "NPC", actor: actor("actor-npc", "npc", false), isNPC: true }]
  ]);
  const c = {
    id, round: 0, turn: null, flags: {}, combatants,
    get started() { return this.round > 0; },
    get combatant() { return [...this.combatants][this.turn] ?? null; },
    getFlag: function(_id, key) { return structuredClone(this.flags[key]); },
    setFlag: async function(_id, key, value) {
      assert.ok(game.combats.has(this.id), "must not write a deleted Combat");
      this.flags[key] = structuredClone(value); flagWrites++;
    }
  };
  game.combats.set(id, c); game.combat ??= c;
  return c;
}
function history(c) { return { combatantId: c.combatant?.id ?? null, round: c.round, turn: c.turn, tokenId: null }; }
function advance(c, round, turn, time = now) {
  const prior = history(c); c.round = round; c.turn = turn; now = time;
  return emit("combatTurnChange", c, prior, history(c));
}
function state(c) { return store.getCombatState(c); }
async function start(c) { await emit("combatStart", c, { round: 1, turn: 0 }); await advance(c, 1, 0); }
async function remove(c) { game.combats.delete(c.id); await emit("deleteCombat", c); await tick(); }
function tracker(c, { detached = false } = {}) {
  const doc = detached ? parseHTML("<html><body></body></html>").document : document;
  const root = doc.createElement("section"); root.id = "combat"; root.className = "combat-tracker";
  root.innerHTML = `<ol>${[...c.combatants].map(x => `<li data-combatant-id="${x.id}"><div class="token-name"><h4>${x.name}</h4></div></li>`).join("")}</ol><footer><div class="combat-controls"><button id="native-next">Next</button></div></footer>`;
  doc.body.append(root);
  const app = { viewed: c, element: root, rendered: true, render: async () => { await emit("renderCombatTracker", app, root); } };
  apps.push(app); return app;
}

test("initial post-update turn starts once and pre-update hook never writes flags", async () => {
  const c = combat(); await emit("combatStart", c, { round: 1, turn: 0 });
  assert.equal(flagWrites, 0);
  await advance(c, 1, 0);
  assert.equal(state(c).active.combatantId, "c1"); assert.equal(state(c).active.startedAt, 10000);
});
test("secondary GM initiating combat still allows primary GM initialization and configured reset", async () => {
  const c = combat(); settings.set("resetOnCombat", true);
  settings.set("campaignStats", { actors: { old: { name: "Old", count: 2, totalMs: 1234 } }, users: {} });
  game.user = gm2; await emit("combatStart", c, { round: 1, turn: 0 });
  game.user = gm; await advance(c, 1, 0);
  assert.deepEqual(store.getCampaignStats().actors, {}); assert.equal(campaignWrites, 1);
});
test("normal turns update encounter, actor and owning user once", async () => {
  const c = combat(); await start(c); await advance(c, 1, 1, 13000);
  assert.deepEqual(state(c).combatants.c1, { count: 1, totalMs: 3000, actorId: "actor-a", name: "Alpha" });
  assert.equal(store.getCampaignStats().actors["actor-a"].totalMs, 3000);
  assert.equal(store.getCampaignStats().users.player.totalMs, 3000);
});
test("replayed transition and initiative-only reorder preserve timer and totals", async () => {
  const c = combat(); await start(c); const prior = history(c); await advance(c, 1, 1, 13000);
  now = 14000; await emit("combatTurnChange", c, prior, history(c));
  assert.equal(state(c).active.startedAt, 13000); assert.equal(campaignWrites, 1);
  await emit("combatTurnChange", c, history(c), { ...history(c), turn: 2 });
  assert.equal(state(c).active.startedAt, 13000); assert.equal(campaignWrites, 1);
});
test("same combatant on a later round is a new timing sample", async () => {
  const c = combat(); await start(c); await advance(c, 2, 0, 17000);
  assert.equal(state(c).combatants.c1.totalMs, 7000); assert.equal(state(c).active.round, 2);
});
test("rapid queued turns use captured event time and round/turn snapshots", async () => {
  const c = combat();
  const p1 = advance(c, 1, 0, 10000);
  const p2 = advance(c, 1, 1, 12000);
  const p3 = advance(c, 1, 2, 15000);
  now = 90000; await Promise.all([p1, p2, p3]);
  assert.equal(state(c).combatants.c1.totalMs, 2000);
  assert.equal(state(c).combatants.c2.totalMs, 3000);
  assert.equal(state(c).active.startedAt, 15000); assert.equal(state(c).active.turn, 2);
});
test("pause excludes paused wall time; resume continues accumulated duration", async () => {
  const c = combat(); await start(c); now = 13000; await timer.pauseTimer(c);
  now = 50000; assert.equal(timer.getActiveElapsedMs(state(c).active), 3000);
  await timer.resumeTimer(c); await advance(c, 1, 1, 52000);
  assert.equal(state(c).combatants.c1.totalMs, 5000);
});
test("reset and edit preserve running/paused state without changing aggregates", async () => {
  const c = combat(); await start(c); now = 12000;
  await timer.setTimerElapsed(90000, c); assert.equal(timer.getActiveElapsedMs(state(c).active), 90000);
  assert.equal(state(c).active.paused, false); await timer.pauseTimer(c);
  await timer.resetTimer(c); assert.equal(state(c).active.paused, true);
  assert.equal(timer.getActiveElapsedMs(state(c).active), 0);
  await timer.setTimerElapsed(65000, c); assert.equal(timer.getActiveElapsedMs(state(c).active), 65000);
  assert.equal(campaignWrites, 0);
});
test("invalid elapsed edits and player or secondary-GM timer controls are rejected", async () => {
  const c = combat(); await start(c); const count = flagWrites;
  assert.equal(await timer.setTimerElapsed(-1, c), false);
  assert.equal(await timer.setTimerElapsed(NaN, c), false);
  for (const user of [player, gm2]) {
    game.user = user;
    assert.equal(await timer.pauseTimer(c), false); assert.equal(await timer.resetTimer(c), false);
    assert.equal(await timer.setTimerElapsed(90000, c), false);
  }
  assert.equal(flagWrites, count);
});
test("NPC exclusion and maximum turn validation preserve configured behavior", async () => {
  const c = combat(); await start(c); settings.set("maxTurnSeconds", 2);
  await advance(c, 1, 1, 13000); assert.equal(state(c).combatants.c1, undefined);
  settings.set("maxTurnSeconds", 0); await advance(c, 1, 2, 16000);
  settings.set("trackNPCs", false); await advance(c, 2, 0, 18000);
  assert.equal(state(c).combatants.npc, undefined); assert.equal(state(c).combatants.c2.totalMs, 3000);
});
test("unowned and NPC turns credit deterministic primary GM", async () => {
  const c = combat(); await start(c); await advance(c, 1, 2, 11000); await advance(c, 2, 0, 14000);
  assert.equal(store.getCampaignStats().users[gm.id].totalMs, 3000);
});
test("ending while paused records final active time and posts one report", async () => {
  const c = combat(); await start(c); now = 13000; await timer.pauseTimer(c);
  now = 80000; await remove(c); await emit("deleteCombat", c); await tick();
  assert.equal(store.getCampaignStats().actors["actor-a"].totalMs, 3000);
  assert.equal(messages.length, 1); assert.match(messages[0].content, /Alpha/);
});
test("queued turn changes followed by deletion do not write deleted Combat flags or double-count", async () => {
  const c = combat(); await start(c); const writesBefore = flagWrites;
  const p1 = advance(c, 1, 1, 12000);
  const p2 = advance(c, 1, 2, 15000);
  now = 19000; game.combats.delete(c.id); const end = emit("deleteCombat", c);
  await Promise.all([p1, p2, end]); await tick();
  const stats = store.getCampaignStats();
  assert.equal(stats.actors["actor-a"].totalMs, 2000);
  assert.equal(stats.actors["actor-b"].totalMs, 3000);
  assert.equal(stats.actors["actor-npc"].totalMs, 4000);
  assert.equal(flagWrites, writesBefore); assert.equal(messages.length, 1);
});
test("deleting an unstarted combat is a harmless no-op for statistics", async () => {
  const c = combat(); await remove(c); assert.equal(campaignWrites, 0); assert.equal(messages.length, 0);
});
test("deletion during an in-flight flag save retains the queued final sample without duplicate credit", async () => {
  const c = combat(); await start(c);
  let release, reached;
  const saved = new Promise(resolve => { reached = resolve; });
  const finish = new Promise(resolve => { release = resolve; });
  c.setFlag = async () => { reached(); await finish; throw Error("Combat no longer exists"); };
  const change = advance(c, 1, 1, 12000); await saved;
  now = 15000; game.combats.delete(c.id); const end = emit("deleteCombat", c);
  release(); await Promise.all([change, end]); await tick();
  assert.equal(store.getCampaignStats().actors["actor-a"].totalMs, 2000);
  assert.equal(store.getCampaignStats().actors["actor-b"].totalMs, 3000);
  assert.equal(messages.length, 1);
});
test("timer actions on deleted combat return false rather than writing flags", async () => {
  const c = combat(); await start(c); await remove(c); const count = flagWrites;
  assert.equal(await timer.resetTimer(c), false); assert.equal(await timer.pauseTimer(c), false);
  assert.equal(flagWrites, count);
});
test("reset to round zero stops the timer without inventing a completed turn", async () => {
  const c = combat(); await start(c); await advance(c, 0, null, 16000);
  assert.equal(state(c).active, null); assert.equal(campaignWrites, 0);
});
test("native round-zero update stops timing even without a turn-progression hook", async () => {
  const c = combat(); await start(c); c.round = 0; c.turn = null;
  await emit("updateCombat", c, { round: 0, turn: null });
  assert.equal(state(c).active, null); assert.equal(campaignWrites, 0);
  const writes = flagWrites; await emit("updateCombat", c, { round: 0 });
  assert.equal(flagWrites, writes);
});
test("ready and GM handoff preserve valid timer, including paused elapsed and aggregates", async () => {
  const c = combat(); await start(c); now = 13000; await timer.pauseTimer(c);
  const saved = state(c); await emit("ready");
  gm.active = false; game.user = gm2; await emit("userConnected", gm, false);
  assert.deepEqual(state(c), saved);
  await timer.resumeTimer(c); assert.equal(state(c).active.paused, false);
});
test("late GM connection recovers missing timer without wiping existing campaign statistics", async () => {
  const c = combat(); c.round = 2; c.turn = 1;
  settings.set("campaignStats", { actors: { old: { name: "Old", count: 1, totalMs: 9000 } }, users: {} });
  await emit("userConnected", gm, true);
  assert.equal(state(c).active.combatantId, "c2"); assert.equal(store.getCampaignStats().actors.old.totalMs, 9000);
});
test("schema 1 flags normalize without persistence; null running timestamp cannot become epoch zero", () => {
  const raw = { schema: 1, active: { combatantId: "c1", actorId: "actor-a", startedAt: 1000 }, combatants: {} };
  assert.equal(store.normalizeCombatState(raw).active.accumulatedMs, 0);
  assert.equal(store.normalizeCombatState({ active: { combatantId: "c1", startedAt: null } }).active, null);
  assert.equal(timer.getActiveElapsedMs({ combatantId: "c1", startedAt: null }), null);
  assert.equal(flagWrites, 0);
});
test("all public APIs are retained and campaign resets remain primary-GM only", async () => {
  const api = buildAPI();
  assert.deepEqual(Object.keys(api).sort(), ["campaignStats", "combatState", "isPaused", "getActorStats", "getUserStats", "resetCampaignStats", "pauseTimer", "resumeTimer", "toggleTimer", "resetTimer", "setTimerElapsed", "postCombatReport", "formatDuration", "isPrimaryGM"].sort());
  game.user = player; assert.equal(await api.resetCampaignStats(), false);
  game.user = gm; assert.equal(await api.resetCampaignStats(), true);
});
test("hook registration is idempotent and core mutation hooks remain single-writer", async () => {
  timer.registerTimerHooks(); view.registerUIHooks(); assert.equal(hooks.get("combatTurnChange").length, 1);
  const c = combat(); game.user = player; await advance(c, 1, 0);
  assert.equal(flagWrites, 0); assert.equal(campaignWrites, 0);
});
test("tracker decoration keeps native controls and inserts one compact control row", async () => {
  const c = combat(); await start(c); const app = tracker(c); await app.render(); await app.render();
  assert.equal(app.element.querySelectorAll("#native-next").length, 1);
  assert.equal(app.element.querySelectorAll(".zft-turn-time-controls").length, 1);
  assert.equal(app.element.querySelectorAll(".zft-turn-time-controls button").length, 4);
  assert.ok(app.element.querySelector("h4 .zft-turn-time-info"));
});
test("detached tracker keeps updating despite a foreign HTMLElement constructor", async () => {
  const c = combat(); await start(c); const app = tracker(c, { detached: true });
  globalThis.HTMLElement = class ForeignRealm {};
  await app.render(); now = 14000; intervalCallback();
  assert.match(app.element.querySelector(".zft-current").textContent, /4s/);
  assert.notEqual(app.element.ownerDocument, document);
});
test("per-window viewed combat is used instead of main-window game.combat", async () => {
  const a = combat("main"), b = combat("other"); await start(a); await start(b);
  b.flags.combatState.active.accumulatedMs = 20000;
  const app = tracker(b, { detached: true }); await app.render();
  assert.equal(game.combat, a); assert.match(app.element.querySelector(".zft-current").textContent, /20s/);
  app.element.querySelector(".zft-turn-time-reset").click(); await tick();
  assert.equal(state(b).active.accumulatedMs, 0); assert.equal(state(a).active.startedAt, 10000);
});
test("players have badges but no timer or report controls", async () => {
  const c = combat(); await start(c); game.user = player; const app = tracker(c); await app.render();
  assert.ok(app.element.querySelector(".zft-turn-time-info"));
  assert.equal(app.element.querySelector(".zft-turn-time-controls"), null);
});
test("D&D5e grouped rows retain per-combatant badges without decorating group headers", async () => {
  const c = combat(); await start(c); const app = tracker(c);
  const list = app.element.querySelector("ol"); const rows = [...list.children];
  const group = document.createElement("li"); group.className = "combatant-group";
  group.innerHTML = '<strong class="name">Group</strong><ol class="group-children"></ol>';
  list.append(group); group.querySelector("ol").append(...rows);
  await app.render();
  assert.ok(rows[0].querySelector(".zft-turn-time-info"));
  assert.equal(group.querySelector(":scope > .name .zft-turn-time-info"), null);
});
test("display off removes existing badges; report setting removes report button", async () => {
  const c = combat(); await start(c); const app = tracker(c); await app.render();
  settings.set("displayMode", "off"); intervalCallback();
  assert.equal(app.element.querySelector(".zft-turn-time-info"), null);
  settings.set("showReportButton", false); await app.render();
  assert.equal(app.element.querySelector(".zft-turn-time-report"), null);
});
test("campaign averages never leak into a fresh encounter's tracker display", async () => {
  settings.set("campaignStats", { actors: { "actor-a": { count: 10, totalMs: 990000, name: "Old" } }, users: {} });
  const c = combat(); await start(c); const app = tracker(c); await app.render();
  assert.equal(app.element.querySelector(".zft-average"), null);
  assert.equal(store.getCampaignStats().actors["actor-a"].count, 10);
});
test("edit callback accepts 1:30 and cancellation performs no writes", async () => {
  const c = combat(); await start(c); const app = tracker(c); await app.render();
  foundry.applications.api.DialogV2.input = async config => config.ok.callback(null, { form: { elements: { elapsed: { value: "1:30" } } } });
  app.element.querySelector(".zft-turn-time-edit").click(); await tick();
  assert.equal(timer.getActiveElapsedMs(state(c).active), 90000);
  const writes = flagWrites; foundry.applications.api.DialogV2.input = async () => null;
  app.element.querySelector(".zft-turn-time-edit").click(); await tick(); assert.equal(flagWrites, writes);
});
test("edit dialog rejects stale turn and malformed duration", async () => {
  const c = combat(); await start(c); const app = tracker(c); await app.render();
  foundry.applications.api.DialogV2.input = async () => { await advance(c, 1, 1, 12000); return "1:30"; };
  app.element.querySelector(".zft-turn-time-edit").click(); await tick();
  assert.equal(state(c).active.accumulatedMs, 0); assert.ok(notifications.some(s => s.includes("turn changed")));
  foundry.applications.api.DialogV2.input = async () => "1:99";
  app.element.querySelector(".zft-turn-time-edit").click(); await tick();
  assert.equal(state(c).active.accumulatedMs, 0);
});
test("report rejects players, escapes names and can be disabled at combat end", async () => {
  const c = combat(); await start(c); c.combatants.get("c1").name = '<img src=x onerror="boom">';
  await advance(c, 1, 1, 13000);
  game.user = player; await view.postCombatReport(c); assert.equal(messages.length, 0);
  game.user = gm; await view.postCombatReport(c); assert.ok(messages[0].content.includes("&lt;img"));
  settings.set("autoReportEnd", false); await remove(c); assert.equal(messages.length, 1);
});
test("duration formatting retains seconds, minute and hour presentation", () => {
  assert.equal(view.formatDuration(18000), "18s"); assert.equal(view.formatDuration(65000), "1:05");
  assert.equal(view.formatDuration(3601000), "1:00:01"); assert.equal(view.formatDuration(-1), "—");
});
test("original V13 files are preserved byte for byte; CSS parses without errors", () => {
  const provenance = JSON.parse(readFileSync(new URL("../reference/v13-provenance.json", import.meta.url)));
  assert.equal(provenance.files.length, 11);
  for (const file of provenance.files) {
    const bytes = readFileSync(new URL(`../reference/v13-0.3.0/${file.path}`, import.meta.url));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), file.sha256, file.path);
  }
  const text = readFileSync(new URL("../styles/zft-turn-time.css", import.meta.url), "utf8");
  assert.equal(text, readFileSync(new URL("../reference/v13-0.3.0/styles/zft-turn-time.css", import.meta.url), "utf8"));
  const errors = []; css.parse(text, { onParseError: error => errors.push(error.message) }); assert.deepEqual(errors, []);
});
