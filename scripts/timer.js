import { MODULE_ID, SETTINGS } from "./constants.js";
import {
  addSample,
  emptyCombatState,
  getCampaignStats,
  getCombatState,
  resetCampaignStats,
  setCampaignStats,
  setCombatState
} from "./store.js";

let transitionQueue = Promise.resolve();
const deletedCombats = new WeakSet();
const finalizedCombats = new WeakSet();
const workingStates = new WeakMap();
let hooksRegistered = false;

function isLiveCombat(combat) {
  return Boolean(combat?.id && !deletedCombats.has(combat) && game.combats?.get(combat.id) === combat);
}

function timingState(combat) {
  return deletedCombats.has(combat)
    ? workingStates.get(combat) ?? getCombatState(combat)
    : getCombatState(combat);
}

async function persistTimingState(combat, state) {
  workingStates.set(combat, state);
  if (!isLiveCombat(combat)) return false;
  try {
    await setCombatState(combat, state);
    return true;
  } catch (error) {
    // A delete may complete while a flag update is already in flight.
    if (!isLiveCombat(combat)) return false;
    throw error;
  }
}

export function isPrimaryGM() {
  if (!game.user?.isGM || !game.user.active) return false;

  const activeGMs = [...(game.users ?? [])]
    .filter(user => user.active && user.isGM)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));

  return activeGMs[0]?.id === game.user.id;
}

function isNPC(combatant) {
  if (typeof combatant?.isNPC === "boolean") return combatant.isNPC;
  return combatant?.actor?.type === "npc";
}

function activeRecord(combat, combatant, current = combat, at = Date.now()) {
  if (!combatant) return null;

  return {
    combatantId: combatant.id,
    actorId: combatant.actor?.id ?? null,
    startedAt: at,
    accumulatedMs: 0,
    paused: false,
    round: current.round ?? null,
    turn: current.turn ?? null
  };
}

export function getActiveElapsedMs(active, now = Date.now()) {
  if (!active?.combatantId) return null;

  const accumulatedMs = Number.isFinite(Number(active.accumulatedMs))
    ? Math.max(0, Number(active.accumulatedMs))
    : 0;

  if (active.paused) return accumulatedMs;
  if (active.startedAt == null || !Number.isFinite(Number(active.startedAt))) return null;

  return accumulatedMs + Math.max(0, now - Number(active.startedAt));
}

function resolveTurnUsers(combatant) {
  const actor = combatant?.actor;
  if (!actor || !game.users) return [];

  const owners = [...game.users].filter(user =>
    !user.isGM &&
    actor.testUserPermission?.(user, "OWNER")
  );

  if (owners.length) return owners;

  // A deterministic single GM authority is credited for unowned/NPC turns.
  const primaryGM = [...game.users]
    .filter(user => user.active && user.isGM)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))[0];

  return primaryGM ? [primaryGM] : [];
}

function sampleIsValid(elapsedMs) {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return false;

  const maxSeconds = Number(game.settings.get(MODULE_ID, SETTINGS.MAX_TURN_SECONDS) ?? 600);
  if (maxSeconds <= 0) return true;

  return elapsedMs <= maxSeconds * 1000;
}

async function beginCombat(combat, current, at) {
  if (!isPrimaryGM()) return;

  if (game.settings.get(MODULE_ID, SETTINGS.RESET_ON_COMBAT)) {
    await resetCampaignStats();
  }

  const state = emptyCombatState();
  state.active = activeRecord(combat, combat.combatants?.get(current.combatantId), current, at);
  await persistTimingState(combat, state);

  console.log(
    `[ZFT] ⏱️ Combat timing started | combat=${combat.id} | combatant=${state.active?.combatantId ?? "none"} | round=${current.round ?? "?"} | turn=${current.turn ?? "?"}`
  );

  if (!state.active) {
    console.log(
      `[ZFT] 🧭 No combatant available during combatStart; waiting for combatTurnChange to arm the initial timer | combat=${combat.id}`
    );
  }
}

async function recordCompletedTurn(combat, state, combatant, elapsedMs, { reason = "turn-change" } = {}) {
  if (!combatant) {
    console.warn(`[ZFT] ⚠️ Cannot record turn: combatant missing | reason=${reason}`);
    return false;
  }

  if (isNPC(combatant) && !game.settings.get(MODULE_ID, SETTINGS.TRACK_NPCS)) {
    console.log(`[ZFT] 💤 NPC timing disabled; sample skipped | combatant=${combatant.id} | reason=${reason}`);
    return false;
  }

  if (!sampleIsValid(elapsedMs)) {
    console.warn(
      `[ZFT] ⚠️ Turn sample rejected by duration validation | combatant=${combatant.id} | elapsedMs=${elapsedMs} | reason=${reason}`
    );
    return false;
  }

  const campaign = getCampaignStats();
  const actor = combatant.actor;

  addSample(state.combatants, combatant.id, {
    actorId: actor?.id ?? null,
    name: combatant.name ?? actor?.name ?? "Unknown",
    elapsedMs
  });

  if (actor?.id) {
    addSample(campaign.actors, actor.id, {
      name: actor.name ?? combatant.name ?? "Unknown",
      elapsedMs
    });
  }

  for (const user of resolveTurnUsers(combatant)) {
    addSample(campaign.users, user.id, {
      name: user.name ?? "Unknown",
      elapsedMs
    });
  }

  await setCampaignStats(campaign);

  console.log(
    `[ZFT] ✅ Turn recorded | actor=${actor?.name ?? combatant.name ?? "Unknown"} | combatant=${combatant.id} | elapsedMs=${elapsedMs} | reason=${reason}`
  );

  return true;
}

async function finalizeCombat(combat, at) {
  if (!isPrimaryGM() || finalizedCombats.has(combat)) return;

  const state = timingState(combat);
  const active = state.active;
  const elapsedMs = getActiveElapsedMs(active, at);

  if (active?.combatantId && Number.isFinite(elapsedMs)) {
    const combatant = combat.combatants?.get(active.combatantId);

    await recordCompletedTurn(combat, state, combatant, elapsedMs, {
      reason: "combat-end"
    });

  }
  state.active = null;
  workingStates.set(combat, state);
  finalizedCombats.add(combat);

  console.log(
    `[ZFT] 🏁 Combat timing finalized | combat=${combat?.id ?? "unknown"} | combatants=${Object.keys(state.combatants ?? {}).length}`
  );

  Hooks.callAll(`${MODULE_ID}.combatFinalized`, combat, state);
}

async function processTurnChange(combat, prior, current, at) {
  if (!isPrimaryGM() || finalizedCombats.has(combat)) return;

  const state = timingState(combat);
  const previousId = prior?.combatantId ?? null;
  const currentId = current?.combatantId ?? null;

  // Start/reset decisions use the post-update event, which reaches every GM.
  // combatStart is initiating-client-only and fires before persistence in both V13 and V14.
  if (Number(current?.round ?? 0) < 1) {
    if (!state.active) return;
    state.active = null;
    await persistTimingState(combat, state);
    return;
  }
  if (state.active?.combatantId === currentId && Number(state.active.round) === Number(current.round)) {
    // Initiative-only reordering and replay must not count or restart a turn.
    if (state.active.turn !== current.turn) {
      state.active.turn = current.turn;
      await persistTimingState(combat, state);
    }
    return;
  }
  if (Number(prior?.round ?? 0) < 1 && Number(current.round) >= 1) {
    await beginCombat(combat, current, at);
    return;
  }

  const sameTurnState =
    previousId === currentId &&
    Number(prior?.round) === Number(current?.round) &&
    Number(prior?.turn) === Number(current?.turn);

  if (sameTurnState) {
    const currentCombatant = currentId ? combat.combatants?.get(currentId) : null;

    if (currentCombatant) {
      state.active = activeRecord(combat, currentCombatant, current, at);
      await persistTimingState(combat, state);

      console.log(
        `[ZFT] 🩹 Initial turn timer recovered after combatStart ordering | combatant=${state.active?.combatantId ?? "none"} | round=${current.round ?? "?"} | turn=${current.turn ?? "?"}`
      );
      return;
    }

    console.warn(
      `[ZFT] ⚠️ Combat state unchanged but no current combatant could be resolved | combat=${combat.id} | round=${combat.round ?? "?"} | turn=${combat.turn ?? "?"}`
    );
    return;
  }

  const active = state.active;
  const elapsedMs = getActiveElapsedMs(active, at);
  const canComplete =
    active?.combatantId &&
    previousId &&
    active.combatantId === previousId &&
    Number.isFinite(elapsedMs);

  if (canComplete) {
    const combatant = combat.combatants?.get(previousId);

    if (!combatant) {
      console.warn(`[ZFT] ⚠️ Prior combatant missing; sample discarded | combatant=${previousId}`);
    } else {
      await recordCompletedTurn(combat, state, combatant, elapsedMs, {
        reason: "turn-change"
      });
    }
  } else if (previousId) {
    console.warn(
      `[ZFT] ⚠️ No matching active timer for prior combatant; sample discarded | expected=${active?.combatantId ?? "none"} | prior=${previousId}`
    );
  }

  const nextCombatant = currentId ? combat.combatants?.get(currentId) : null;
  state.active = activeRecord(combat, nextCombatant, current, at);
  await persistTimingState(combat, state);

  console.log(
    `[ZFT] ▶️ Next turn timer armed | combatant=${state.active?.combatantId ?? "none"} | round=${current.round ?? "?"} | turn=${current.turn ?? "?"}`
  );
}

async function setTimerPaused(combat, paused) {
  if (!isPrimaryGM()) {
    ui.notifications?.warn("ZFT Turn Time: Only the primary active GM can control the timer.");
    return false;
  }

  if (!isLiveCombat(combat)) {
    ui.notifications?.warn("ZFT Turn Time: No active combat.");
    return false;
  }

  const state = getCombatState(combat);
  const active = state.active;

  if (!active?.combatantId) {
    ui.notifications?.warn("ZFT Turn Time: No active turn timer.");
    return false;
  }

  if (paused) {
    if (active.paused) return true;

    const elapsedMs = getActiveElapsedMs(active);
    if (!Number.isFinite(elapsedMs)) {
      console.warn(`[ZFT] ⚠️ Cannot pause timer: active elapsed time is invalid | combat=${combat.id}`);
      return false;
    }

    active.accumulatedMs = elapsedMs;
    active.startedAt = null;
    active.paused = true;
  } else {
    if (!active.paused) return true;

    active.startedAt = Date.now();
    active.paused = false;
  }

  await persistTimingState(combat, state);
  Hooks.callAll(`${MODULE_ID}.timerStateChanged`, combat, state);

  console.log(
    `[ZFT] ${paused ? "⏸️" : "▶️"} Turn timer ${paused ? "paused" : "resumed"} | combat=${combat.id} | combatant=${active.combatantId} | elapsedMs=${getActiveElapsedMs(active) ?? "invalid"}`
  );

  return true;
}

async function setActiveTimerElapsed(combat, elapsedMs, { action = "edited" } = {}) {
  if (!isPrimaryGM()) {
    ui.notifications?.warn("ZFT Turn Time: Only the primary active GM can control the timer.");
    return false;
  }

  if (!isLiveCombat(combat)) {
    ui.notifications?.warn("ZFT Turn Time: No active combat.");
    return false;
  }

  const normalizedMs = Number(elapsedMs);
  if (!Number.isFinite(normalizedMs) || normalizedMs < 0) {
    ui.notifications?.warn("ZFT Turn Time: Timer value must be zero or greater.");
    return false;
  }

  const state = getCombatState(combat);
  const active = state.active;

  if (!active?.combatantId) {
    ui.notifications?.warn("ZFT Turn Time: No active turn timer.");
    return false;
  }

  active.accumulatedMs = normalizedMs;
  active.startedAt = active.paused ? null : Date.now();

  await persistTimingState(combat, state);
  Hooks.callAll(`${MODULE_ID}.timerStateChanged`, combat, state);

  const combatant = combat.combatants?.get(active.combatantId);
  const name = combatant?.name ?? combatant?.actor?.name ?? "Current combatant";
  const verb = action === "reset" ? "reset" : "updated";
  const icon = action === "reset" ? "🔄" : "✏️";

  ui.notifications?.info(`ZFT Turn Time: ${name} timer ${verb}.`);

  console.log(
    `[ZFT] ${icon} Turn timer ${verb} | combat=${combat.id} | combatant=${active.combatantId} | elapsedMs=${normalizedMs} | paused=${Boolean(active.paused)}`
  );

  return true;
}

function enqueueTransition(task) {
  transitionQueue = transitionQueue
    .then(task)
    .catch(error => {
      console.error("[ZFT] ❌ Turn timing transition failed", error);
      return false;
    });

  return transitionQueue;
}

export function pauseTimer(combat = game.combat) {
  return enqueueTransition(() => setTimerPaused(combat, true));
}

export function resumeTimer(combat = game.combat) {
  return enqueueTransition(() => setTimerPaused(combat, false));
}

export function toggleTimer(combat = game.combat) {
  return enqueueTransition(async () => {
    const state = getCombatState(combat);
    return setTimerPaused(combat, !state.active?.paused);
  });
}

export function resetTimer(combat = game.combat) {
  return enqueueTransition(() => setActiveTimerElapsed(combat, 0, { action: "reset" }));
}

export function setTimerElapsed(elapsedMs, combat = game.combat) {
  return enqueueTransition(() => setActiveTimerElapsed(combat, elapsedMs, { action: "edited" }));
}

export function registerTimerHooks() {
  if (hooksRegistered) return;
  hooksRegistered = true;
  Hooks.on("combatStart", combat => {
    // Do not write flags from this pre-update, initiating-client-only hook.
    console.log(`[ZFT] 🚦 Combat start requested; awaiting persisted turn state | combat=${combat.id}`);
  });

  Hooks.on("combatTurnChange", (combat, prior, current) => {
    if (deletedCombats.has(combat)) return;
    const at = Date.now();
    const before = { ...prior };
    const after = { ...current };
    return enqueueTransition(() => processTurnChange(combat, before, after, at));
  });

  Hooks.on("deleteCombat", combat => {
    const at = Date.now();
    deletedCombats.add(combat);
    return enqueueTransition(() => finalizeCombat(combat, at));
  });

  // Reset updates can leave combat unstarted, where a system may not dispatch
  // a turn-progression hook. The generic post-update hook covers that path.
  Hooks.on("updateCombat", (combat, changes) => {
    if (changes?.round !== 0 || deletedCombats.has(combat)) return;
    const at = Date.now();
    const current = { round: 0, turn: combat.turn, combatantId: combat.combatant?.id ?? null };
    return enqueueTransition(() => processTurnChange(combat, null, current, at));
  });

  const recover = () => enqueueTransition(async () => {
    if (!isPrimaryGM()) return;
    for (const combat of game.combats ?? []) {
      if (!isLiveCombat(combat) || !combat.started || !combat.combatant) continue;
      const state = getCombatState(combat);
      if (state.active?.combatantId === combat.combatant.id && Number(state.active.round) === Number(combat.round)) continue;
      state.active = activeRecord(combat, combat.combatant);
      await persistTimingState(combat, state);
      console.log(`[ZFT] 🩹 Recovered current turn timer | combat=${combat.id} | combatant=${combat.combatant.id}`);
    }
  });
  Hooks.once("ready", recover);
  Hooks.on("userConnected", recover);

  console.log("[ZFT] 🪝 Combat timing hooks registered");
}
