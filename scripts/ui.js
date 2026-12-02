import { MODULE_ID, SETTINGS } from "./constants.js";
import { averageMs, getCampaignStats, getCombatState } from "./store.js";
import {
  getActiveElapsedMs,
  isPrimaryGM,
  pauseTimer,
  resetTimer,
  resumeTimer,
  setTimerElapsed
} from "./timer.js";

const BADGE_CLASS = "zft-turn-time-badge";
const INFO_CLASS = "zft-turn-time-info";
const CONTROLS_CLASS = "zft-turn-time-controls";
const REPORT_BUTTON_CLASS = "zft-turn-time-report";
const PAUSE_BUTTON_CLASS = "zft-turn-time-pause";
const RESET_BUTTON_CLASS = "zft-turn-time-reset";
const EDIT_BUTTON_CLASS = "zft-turn-time-edit";

let liveInterval = null;
let hooksRegistered = false;
const trackerApplications = new Map();

function rootElement(element) {
  // Detached V14 windows have a different HTMLElement constructor/realm.
  if (element?.nodeType === 1 && typeof element.querySelectorAll === "function") return element;
  if (element?.[0]?.nodeType === 1 && typeof element[0].querySelectorAll === "function") return element[0];
  return null;
}

function viewedCombat(app) {
  return app && "viewed" in app ? app.viewed : game.combat;
}

export function formatDuration(ms, { compact = true } = {}) {
  if (!Number.isFinite(ms) || ms < 0) return "—";

  const totalSeconds = Math.floor(ms / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  if (minutes > 0) {
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  }

  return compact ? `${seconds}s` : `0:${String(seconds).padStart(2, "0")}`;
}

function parseDurationInput(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;

  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const seconds = Number(text);
    return Number.isFinite(seconds) ? Math.round(seconds * 1000) : null;
  }

  const parts = text.split(":");
  if (parts.length < 2 || parts.length > 3 || parts.some(part => !/^\d+$/.test(part))) {
    return null;
  }

  const values = parts.map(Number);
  const seconds = values.at(-1);
  const minutes = values.at(-2);

  if (seconds >= 60) return null;
  if (parts.length === 3 && minutes >= 60) return null;

  const totalSeconds = parts.length === 2
    ? (minutes * 60) + seconds
    : (values[0] * 3600) + (minutes * 60) + seconds;

  return totalSeconds * 1000;
}

function createBadge({ currentMs = null, average = null, count = 0, active = false, paused = false, mode = "both" }) {
  const badge = document.createElement("span");
  badge.className = BADGE_CLASS;
  if (active) badge.classList.add("is-active");
  if (paused) badge.classList.add("is-paused");

  const parts = [];
  if ((mode === "current" || mode === "both") && active) {
    parts.push(`<span class="zft-current">${formatDuration(currentMs)}</span>`);
  }

  if ((mode === "average" || mode === "both") && average !== null) {
    parts.push(`<span class="zft-average">avg ${formatDuration(average)}</span>`);
  }

  badge.innerHTML = parts.join(`<span class="zft-separator"> · </span>`);
  badge.dataset.tooltip = paused
    ? `Timer paused${count ? ` · ${count} recorded turn${count === 1 ? "" : "s"}` : ""}`
    : count
      ? `${count} recorded turn${count === 1 ? "" : "s"}`
      : "Current turn";

  return badge;
}

function decorateCombatTracker(root, combat = game.combat) {
  root.querySelectorAll(`.${INFO_CLASS}`).forEach(node => node.remove());
  const mode = game.settings.get(MODULE_ID, SETTINGS.DISPLAY_MODE);
  if (mode === "off") return;

  if (!combat) return;

  const state = getCombatState(combat);

  for (const row of root.querySelectorAll("[data-combatant-id]")) {
    row.querySelectorAll(`.${INFO_CLASS}`).forEach(node => node.remove());

    const combatantId = row.dataset.combatantId;
    if (!combatantId) continue;

    const combatant = combat.combatants?.get(combatantId);
    if (!combatant) continue;

    const encounterStat = state.combatants[combatantId];

    // Combat Tracker timing is strictly encounter/combatant scoped.
    // Campaign Actor/User aggregates are retained for analytics/API use only and
    // must never leak previous-combat averages or turn counts into a new encounter.
    const stat = encounterStat ?? null;
    const avg = averageMs(stat);

    const active = state.active?.combatantId === combatantId;
    const paused = active && Boolean(state.active?.paused);
    const currentMs = active ? getActiveElapsedMs(state.active) : null;

    const badge = createBadge({
      currentMs,
      average: avg,
      count: stat?.count ?? 0,
      active,
      paused,
      mode
    });

    if (!badge.textContent?.trim()) continue;

    const info = document.createElement("span");
    info.className = INFO_CLASS;
    info.append(badge);

    const nameHost = row.querySelector(".token-name");
    const nameLabel =
      nameHost?.querySelector(":scope > h4") ??
      nameHost?.querySelector(":scope > .combatant-name") ??
      nameHost?.querySelector(":scope > .name") ??
      row.querySelector(".combatant-name") ??
      row.querySelector("h4") ??
      row.querySelector(".name");

    if (nameLabel) {
      // Keep timing inside the name element itself. This prevents the timer
      // from becoming another horizontal child of Foundry's combatant row.
      nameLabel.append(info);
    } else {
      console.warn(
        `[ZFT] ⚠️ Combatant name element not found; turn-time display skipped | combatant=${combatantId}`
      );
    }
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export async function postCombatReport(combat = game.combat, { stateOverride = null, automatic = false } = {}) {
  if (!game.user?.isGM) {
    ui.notifications?.warn("ZFT Turn Time: GM permission required.");
    return;
  }

  if (!combat) {
    ui.notifications?.warn("ZFT Turn Time: No active combat.");
    return;
  }

  const state = stateOverride ?? getCombatState(combat);
  const rows = Object.entries(state.combatants)
    .map(([combatantId, stat]) => ({
      combatantId,
      name: stat.name || combat.combatants?.get(combatantId)?.name || "Unknown",
      count: stat.count,
      average: averageMs(stat),
      totalMs: stat.totalMs
    }))
    .filter(row => row.count > 0)
    .sort((a, b) => (b.average ?? 0) - (a.average ?? 0));

  if (!rows.length) {
    ui.notifications?.info("ZFT Turn Time: No completed turns recorded for this combat.");
    return;
  }

  const body = rows.map(row => `
    <tr>
      <td>${escapeHtml(row.name)}</td>
      <td>${formatDuration(row.average)}</td>
      <td>${row.count}</td>
      <td>${formatDuration(row.totalMs)}</td>
    </tr>
  `).join("");

  const content = `
    <section class="zft-turn-time-chat-report">
      <h3>⏱️ Turn Time Report</h3>
      <table>
        <thead>
          <tr><th>Combatant</th><th>Avg</th><th>Turns</th><th>Total</th></tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
    </section>
  `;

  const speaker = {
    alias: game.user?.name ?? "GM"
  };

  await ChatMessage.create({
    speaker,
    content
  });

  console.log(
    `[ZFT] 📊 Combat timing report posted | combat=${combat.id} | rows=${rows.length} | automatic=${automatic} | speaker=${speaker.alias}`
  );
}

function updatePauseButton(button, combat = game.combat) {
  const state = getCombatState(combat);
  const active = state.active;
  const paused = Boolean(active?.paused);

  button.disabled = !active?.combatantId;
  button.dataset.tooltip = paused ? "Resume turn timer" : "Pause turn timer";
  button.setAttribute("aria-label", paused ? "Resume turn timer" : "Pause turn timer");
  button.innerHTML = paused
    ? `<i class="fa-solid fa-play"></i><span>Resume Timer</span>`
    : `<i class="fa-solid fa-pause"></i><span>Pause Timer</span>`;
  button.classList.toggle("is-paused", paused);
}

function createPauseButton(combat) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = PAUSE_BUTTON_CLASS;
  updatePauseButton(button, combat);

  button.addEventListener("click", async event => {
    event.preventDefault();
    event.stopPropagation();

    if (!combat) return;

    const state = getCombatState(combat);
    const paused = Boolean(state.active?.paused);

    button.disabled = true;
    try {
      if (paused) await resumeTimer(combat);
      else await pauseTimer(combat);
    } finally {
      updateLiveBadges();
    }
  });

  return button;
}

function updateTimerActionButton(button, combat = game.combat) {
  const state = getCombatState(combat);
  button.disabled = !state.active?.combatantId;
}

function createResetButton(combat) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = RESET_BUTTON_CLASS;
  button.dataset.tooltip = "Reset current turn timer";
  button.setAttribute("aria-label", "Reset current turn timer");
  button.innerHTML = `<i class="fa-solid fa-arrow-rotate-left"></i>`;
  updateTimerActionButton(button, combat);

  button.addEventListener("click", async event => {
    event.preventDefault();
    event.stopPropagation();

    if (!combat) return;

    button.disabled = true;
    try {
      await resetTimer(combat);
    } finally {
      updateLiveBadges();
    }
  });

  return button;
}

async function promptTimerEdit(combat = game.combat) {
  if (!combat) {
    ui.notifications?.warn("ZFT Turn Time: No active combat.");
    return false;
  }

  const state = getCombatState(combat);
  const active = state.active;
  if (!active?.combatantId) {
    ui.notifications?.warn("ZFT Turn Time: No active turn timer.");
    return false;
  }

  const elapsedMs = getActiveElapsedMs(active);
  if (!Number.isFinite(elapsedMs)) {
    ui.notifications?.warn("ZFT Turn Time: Current timer value is invalid.");
    return false;
  }

  const combatant = combat.combatants?.get(active.combatantId);
  const name = combatant?.name ?? combatant?.actor?.name ?? "Current combatant";
  const currentValue = formatDuration(elapsedMs, { compact: false });
  const DialogV2 = foundry.applications.api.DialogV2;

  const value = await DialogV2.input({
    window: { title: "Edit Turn Timer" },
    content: `
      <div class="zft-turn-time-edit-dialog">
        <p>Set elapsed time for <strong>${escapeHtml(name)}</strong>.</p>
        <div class="form-group">
          <label>Elapsed Time</label>
          <div class="form-fields">
            <input type="text" name="elapsed" value="${escapeHtml(currentValue)}" placeholder="M:SS or H:MM:SS" autofocus>
          </div>
          <p class="hint">Use seconds, M:SS, or H:MM:SS.</p>
        </div>
      </div>
    `,
    ok: {
      label: "Set Timer",
      callback: (_event, button) => button.form.elements.elapsed.value
    },
    rejectClose: false,
    modal: true
  });

  if (value === null) return false;

  const latest = getCombatState(combat).active;
  if (!latest || latest.combatantId !== active.combatantId || latest.round !== active.round) {
    ui.notifications?.warn("ZFT Turn Time: The turn changed while the editor was open. Open Edit again for the current turn.");
    return false;
  }

  const newElapsedMs = parseDurationInput(value);
  if (!Number.isFinite(newElapsedMs)) {
    ui.notifications?.warn("ZFT Turn Time: Enter seconds, M:SS, or H:MM:SS.");
    return false;
  }

  return setTimerElapsed(newElapsedMs, combat);
}

function createEditButton(combat) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = EDIT_BUTTON_CLASS;
  button.dataset.tooltip = "Edit current turn timer";
  button.setAttribute("aria-label", "Edit current turn timer");
  button.innerHTML = `<i class="fa-solid fa-pen-to-square"></i>`;
  updateTimerActionButton(button, combat);

  button.addEventListener("click", async event => {
    event.preventDefault();
    event.stopPropagation();

    if (!combat) return;

    button.disabled = true;
    try {
      await promptTimerEdit(combat);
    } finally {
      updateLiveBadges();
    }
  });

  return button;
}

function createReportButton(combat) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = REPORT_BUTTON_CLASS;
  button.dataset.tooltip = "Post turn time report";
  button.setAttribute("aria-label", "Post turn time report");
  button.innerHTML = `<i class="fa-solid fa-stopwatch"></i><span>Report</span>`;

  button.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    void postCombatReport(combat).catch(error => console.error("[ZFT] ❌ Combat report failed", error));
  });

  return button;
}

function injectModuleControls(root, combat = game.combat) {
  root.querySelectorAll(`.${CONTROLS_CLASS}`).forEach(node => node.remove());

  if (!isPrimaryGM()) return;
  if (!combat) return;

  const controls = document.createElement("div");
  controls.className = CONTROLS_CLASS;
  controls.append(createPauseButton(combat));
  controls.append(createResetButton(combat));
  controls.append(createEditButton(combat));

  if (game.settings.get(MODULE_ID, SETTINGS.SHOW_REPORT_BUTTON)) {
    controls.append(createReportButton(combat));
  }

  const nativeControls = root.querySelector(".combat-controls");
  if (nativeControls) {
    // Keep ZFT controls as a sibling only. Do not alter Foundry's native
    // controls container or its parent; sidebar and popout layouts differ.
    nativeControls.insertAdjacentElement("afterend", controls);
    return;
  }

  const footer = root.querySelector("footer");
  if (footer) {
    footer.insertAdjacentElement("beforeend", controls);
    return;
  }

  root.append(controls);
}

function updateLiveBadges() {
  for (const [app, savedRoot] of trackerApplications) {
    const tracker = rootElement(app.element) ?? savedRoot;
    if (!tracker.isConnected) {
      trackerApplications.delete(app);
      continue;
    }
    const combat = viewedCombat(app);
    decorateCombatTracker(tracker, combat);
    for (const button of tracker.querySelectorAll(`.${PAUSE_BUTTON_CLASS}`)) {
      updatePauseButton(button, combat);
    }
    for (const button of tracker.querySelectorAll(`.${RESET_BUTTON_CLASS}, .${EDIT_BUTTON_CLASS}`)) {
      updateTimerActionButton(button, combat);
    }
  }
}

export function refreshCombatTracker() {
  for (const app of new Set([ui.combat, ui.combat?.popout, ...trackerApplications.keys()])) {
    if (!app?.render) continue;
    try {
      Promise.resolve(app.render()).catch(error => console.warn("[ZFT] ⚠️ Combat Tracker refresh failed", error));
    } catch (error) {
      console.warn("[ZFT] ⚠️ Combat Tracker refresh failed", error);
    }
  }
}

export function registerUIHooks() {
  if (hooksRegistered) return;
  hooksRegistered = true;
  Hooks.on("renderCombatTracker", (app, element) => {
    const root = rootElement(element);
    if (!root) {
      console.warn("[ZFT] ⚠️ Combat Tracker render hook returned an unsupported element");
      return;
    }

    trackerApplications.set(app, root);
    decorateCombatTracker(root, viewedCombat(app));
    injectModuleControls(root, viewedCombat(app));
  });
  Hooks.on("closeCombatTracker", app => trackerApplications.delete(app));
  Hooks.on("userConnected", refreshCombatTracker);
  Hooks.on("updateCombat", updateLiveBadges);

  Hooks.on("updateSetting", setting => {
    if (setting?.key === `${MODULE_ID}.${SETTINGS.CAMPAIGN_STATS}`) {
      refreshCombatTracker();
    }
  });

  Hooks.on(`${MODULE_ID}.timerStateChanged`, () => {
    updateLiveBadges();
  });

  Hooks.on(`${MODULE_ID}.combatFinalized`, (combat, state) => {
    if (!isPrimaryGM()) return;
    if (!game.settings.get(MODULE_ID, SETTINGS.AUTO_REPORT_END)) {
      console.log(`[ZFT] 📴 Automatic end-of-combat report disabled | combat=${combat?.id ?? "unknown"}`);
      return;
    }

    void postCombatReport(combat, {
      stateOverride: state,
      automatic: true
    }).catch(error => {
      console.error("[ZFT] ❌ Automatic combat report failed", error);
    });
  });

  if (!liveInterval) {
    liveInterval = window.setInterval(updateLiveBadges, 1000);
  }

  console.log("[ZFT] 🖥️ Combat Tracker UI hooks registered");
}
