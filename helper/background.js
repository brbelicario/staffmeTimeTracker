const STORAGE_KEY = "smtrackerCbState";
const STATE_VERSION = 5;
const AHT_HISTORY_KEY = "smtrackerCbAhtHistory";
const QUEUE_HEARTBEAT_GAP_SECONDS = 4;

const DEFAULT_STATE = {
  version: STATE_VERSION,
  tracking: false,
  autoStartBlocked: false,
  paused: false,
  pausedAt: null,
  pauseReason: null,
  sessionStartedAt: null,
  currentTaskId: null,
  currentTaskStartedAt: null,
  lastObservedTaskId: null,
  droppedTaskId: null,
  completedTasks: 0,
  totalActiveSeconds: 0,
  hourly: {},
  queuePageOpen: false,
  queueTabs: {},
  pageVisible: true,
  lastPageReadyAt: null,
  lastEventAt: null
};

function cloneDefaultState() {
  return JSON.parse(JSON.stringify(DEFAULT_STATE));
}

function normalizeHourlyHistory(raw) {
  const history = {};
  if (!raw || typeof raw !== "object") return history;

  Object.entries(raw).forEach(([key, item]) => {
    if (!item || typeof item !== "object") return;
    const completedTasks = Number(item.completedTasks);
    const totalSeconds = Number(item.totalSeconds);
    if (!key || !Number.isFinite(completedTasks) || completedTasks <= 0) return;
    if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return;
    history[key] = {
      key,
      label: String(item.label || key),
      completedTasks,
      totalSeconds
    };
  });

  return history;
}

function normalizeState(raw) {
  const previousVersion = Number(raw && raw.version || 0);
  const state = { ...cloneDefaultState(), ...(raw || {}) };
  state.hourly = normalizeHourlyHistory(raw && raw.hourly);
  state.queueTabs = raw && raw.queueTabs && typeof raw.queueTabs === "object" ? raw.queueTabs : {};
  state.droppedTaskId = cleanTaskId(state.droppedTaskId);
  state.completedTasks = Number.isFinite(Number(state.completedTasks)) ? Number(state.completedTasks) : 0;
  state.totalActiveSeconds = Number.isFinite(Number(state.totalActiveSeconds)) ? Number(state.totalActiveSeconds) : 0;
  state.autoStartBlocked = Boolean(state.autoStartBlocked);
  if (state.pauseReason !== "queue" && state.pauseReason !== "manual") {
    state.pauseReason = state.paused ? "manual" : null;
  }

  // v0.5.28 starts a fresh session after an extension update so stale
  // session/task clocks cannot continue from an older browser run. Hourly
  // completed-case history remains intact.
  if (previousVersion < STATE_VERSION) resetSessionAfterLifecycle(state, nowSeconds());
  return state;
}

async function readState() {
  const result = await chrome.storage.local.get([STORAGE_KEY, AHT_HISTORY_KEY]);
  const state = normalizeState(result[STORAGE_KEY]);
  const stateHistory = normalizeHourlyHistory(state.hourly);
  const hasPersistentHistory = result[AHT_HISTORY_KEY] !== undefined;

  // Migrate the old in-state hourly aggregate once. The dedicated history
  // bucket is then the durable source for completed-task AHT and is never
  // changed by queue/tab/browser lifecycle events.
  if (hasPersistentHistory) {
    state.hourly = normalizeHourlyHistory(result[AHT_HISTORY_KEY]);
  } else if (Object.keys(stateHistory).length) {
    state.hourly = stateHistory;
    await chrome.storage.local.set({ [AHT_HISTORY_KEY]: state.hourly });
  }

  const needsStateMigration = Number(result[STORAGE_KEY] && result[STORAGE_KEY].version || 0) < STATE_VERSION;
  const changed = reconcilePersistedState(state, nowSeconds());
  if (changed || !hasPersistentHistory || needsStateMigration) await writeState(state);
  return state;
}

async function writeState(state) {
  state.version = STATE_VERSION;
  state.hourly = normalizeHourlyHistory(state.hourly);
  await chrome.storage.local.set({
    [STORAGE_KEY]: state,
    [AHT_HISTORY_KEY]: state.hourly
  });
  return state;
}

function nowSeconds() {
  return Date.now() / 1000;
}

function localHourKey(timestampSeconds) {
  const date = new Date(timestampSeconds * 1000);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}-${date.getHours()}`;
}

function hourLabel(timestampSeconds) {
  const date = new Date(timestampSeconds * 1000);
  const hour = date.getHours();
  const suffix = hour < 12 ? "AM" : "PM";
  const hour12 = hour % 12 || 12;
  return `${hour12}:00:00 - ${hour12}:59:59 ${suffix}`;
}

function cleanTaskId(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text || text.length > 120) return null;
  return text;
}

function shiftTimeForPause(state, pausedSeconds) {
  if (state.sessionStartedAt !== null && state.sessionStartedAt !== undefined) {
    state.sessionStartedAt += pausedSeconds;
  }
  if (state.currentTaskStartedAt !== null && state.currentTaskStartedAt !== undefined) {
    state.currentTaskStartedAt += pausedSeconds;
  }
}

function clearPause(state) {
  state.paused = false;
  state.pausedAt = null;
  state.pauseReason = null;
}

function resetSessionAfterLifecycle(state, resetAt) {
  state.tracking = false;
  state.paused = false;
  state.pausedAt = null;
  state.pauseReason = null;
  state.sessionStartedAt = null;
  state.currentTaskId = null;
  state.currentTaskStartedAt = null;
  state.lastObservedTaskId = null;
  state.droppedTaskId = null;
  state.queuePageOpen = false;
  state.queueTabs = {};
  state.pageVisible = false;
  state.lastPageReadyAt = null;
  state.totalActiveSeconds = 0;
  state.lastEventAt = Number.isFinite(Number(resetAt)) ? Number(resetAt) : nowSeconds();
  return state;
}

function pauseForQueueLoss(state, pausedAt) {
  if (!state.tracking || state.paused) return false;
  state.paused = true;
  state.pausedAt = Number.isFinite(Number(pausedAt)) ? Number(pausedAt) : nowSeconds();
  state.pauseReason = "queue";
  return true;
}

function pauseForMissingQueueHeartbeat(state, now) {
  if (!state.tracking || state.paused || !state.queuePageOpen || !state.lastPageReadyAt) return false;
  if (now - state.lastPageReadyAt <= QUEUE_HEARTBEAT_GAP_SECONDS) return false;

  return pauseForQueueLoss(state, state.lastPageReadyAt);
}

function pruneQueueTabs(state, now) {
  const staleAfter = QUEUE_HEARTBEAT_GAP_SECONDS * 2;
  Object.entries(state.queueTabs).forEach(([tabId, lastSeen]) => {
    if (!Number.isFinite(Number(lastSeen)) || now - Number(lastSeen) > staleAfter) delete state.queueTabs[tabId];
  });
}

function reconcilePersistedState(state, now) {
  let changed = false;
  const beforeTabs = Object.keys(state.queueTabs).length;
  pruneQueueTabs(state, now);
  if (Object.keys(state.queueTabs).length !== beforeTabs) changed = true;

  if (state.queuePageOpen && state.lastPageReadyAt && now - state.lastPageReadyAt > QUEUE_HEARTBEAT_GAP_SECONDS) {
    if (pauseForMissingQueueHeartbeat(state, now)) changed = true;
  }

  // A closed queue can lose its pagehide message when the browser or PC is
  // shutting down. Do not let the persisted session continue across that gap.
  // The completed-task hourly history is intentionally left untouched here.
  if (!state.queuePageOpen && state.tracking && !state.paused && (state.currentTaskId || state.lastPageReadyAt)) {
    resetSessionAfterLifecycle(state, now);
    changed = true;
  }

  return changed;
}

function finalizeCurrentTask(state, finishedAt) {
  if (!state.currentTaskId || state.currentTaskStartedAt === null || state.currentTaskStartedAt === undefined) return 0;

  const duration = Math.max(0, finishedAt - state.currentTaskStartedAt);
  const key = localHourKey(finishedAt);
  if (!state.hourly[key]) {
    state.hourly[key] = {
      key,
      label: hourLabel(finishedAt),
      completedTasks: 0,
      totalSeconds: 0
    };
  }

  state.hourly[key].completedTasks += 1;
  state.hourly[key].totalSeconds += duration;
  state.completedTasks += 1;
  state.totalActiveSeconds += duration;
  return duration;
}

function discardDroppedTask(state, taskId, droppedAt) {
  const requestedId = cleanTaskId(taskId);
  const activeId = cleanTaskId(state.currentTaskId);

  // Ignore a late status message from a task that has already been replaced.
  if (requestedId && activeId && requestedId !== activeId) return false;

  const droppedId = requestedId || activeId || cleanTaskId(state.lastObservedTaskId);
  if (!droppedId) return false;

  state.droppedTaskId = droppedId;
  state.currentTaskId = null;
  state.currentTaskStartedAt = null;
  state.lastObservedTaskId = droppedId;
  state.lastEventAt = Number.isFinite(Number(droppedAt)) ? Number(droppedAt) : nowSeconds();
  return true;
}

async function setTracking(enabled) {
  const state = await readState();
  const now = nowSeconds();

  if (enabled) {
    state.tracking = true;
    state.autoStartBlocked = false;
    clearPause(state);
    state.sessionStartedAt = now;
    const latestId = cleanTaskId(state.lastObservedTaskId);
    state.currentTaskId = latestId && latestId !== state.droppedTaskId ? latestId : null;
    state.currentTaskStartedAt = state.currentTaskId ? now : null;
    state.lastEventAt = now;
  } else {
    state.tracking = false;
    state.autoStartBlocked = true;
    clearPause(state);
    state.lastEventAt = now;
    // The active task is intentionally not finalized here. A new task ID is
    // the boundary that proves the previous task changed/completed.
  }

  return writeState(state);
}

async function setPaused(requestedPaused) {
  const state = await readState();
  if (!state.tracking) return state;

  const now = nowSeconds();
  const shouldPause = Boolean(requestedPaused);

  if (shouldPause && !state.paused) {
    state.paused = true;
    state.pausedAt = now;
    state.pauseReason = "manual";
  } else if (!shouldPause && state.paused) {
    if (state.pauseReason === "queue") return state;
    const pausedSeconds = Math.max(0, now - (state.pausedAt || now));
    shiftTimeForPause(state, pausedSeconds);
    clearPause(state);

    const latestId = cleanTaskId(state.lastObservedTaskId);
    if (latestId && latestId !== state.droppedTaskId && latestId !== state.currentTaskId) {
      state.currentTaskId = latestId;
      state.currentTaskStartedAt = now;
    }
  }

  state.lastEventAt = now;
  return writeState(state);
}

async function observeTask(taskId, sender) {
  const state = await readState();
  const cleanId = cleanTaskId(taskId);
  if (!cleanId) return state;

  const now = nowSeconds();
  pauseForMissingQueueHeartbeat(state, now);
  const tabId = sender && sender.tab && Number.isInteger(sender.tab.id) ? String(sender.tab.id) : null;
  pruneQueueTabs(state, now);
  if (tabId) state.queueTabs[tabId] = now;
  state.lastObservedTaskId = cleanId;
  state.queuePageOpen = true;
  state.lastPageReadyAt = now;

  // Keep the dropped assignment ignored while the page is still showing its
  // final task ID. A repeated TASK_SEEN must not restart its AHT timer.
  if (state.droppedTaskId && cleanId === state.droppedTaskId) {
    state.lastEventAt = now;
    return writeState(state);
  }
  if (state.droppedTaskId && cleanId !== state.droppedTaskId) state.droppedTaskId = null;

  if (!state.tracking) {
    if (!state.autoStartBlocked) {
      state.tracking = true;
      clearPause(state);
      state.sessionStartedAt = now;
      state.currentTaskId = cleanId;
      state.currentTaskStartedAt = now;
    }
    state.lastEventAt = now;
    return writeState(state);
  }

  if (state.paused && state.pauseReason === "queue") {
    const pausedSeconds = Math.max(0, now - (state.pausedAt || now));
    if (state.currentTaskId && cleanId === state.currentTaskId) {
      shiftTimeForPause(state, pausedSeconds);
    } else {
      // A different task appeared after the queue was closed. The paused
      // task is abandoned rather than counted as a completed task.
      if (state.sessionStartedAt) state.sessionStartedAt += pausedSeconds;
      state.currentTaskId = cleanId;
      state.currentTaskStartedAt = now;
    }
    clearPause(state);
    state.lastEventAt = now;
    return writeState(state);
  }

  if (state.paused) {
    state.lastEventAt = now;
    return writeState(state);
  }

  if (state.sessionStartedAt === null || state.sessionStartedAt === undefined) state.sessionStartedAt = now;

  if (!state.currentTaskId) {
    state.currentTaskId = cleanId;
    state.currentTaskStartedAt = now;
  } else if (cleanId !== state.currentTaskId) {
    finalizeCurrentTask(state, now);
    state.currentTaskId = cleanId;
    state.currentTaskStartedAt = now;
  }

  state.lastEventAt = now;
  return writeState(state);
}

async function observeDroppedTask(taskId, sender) {
  const state = await readState();
  const now = nowSeconds();
  pauseForMissingQueueHeartbeat(state, now);
  const tabId = sender && sender.tab && Number.isInteger(sender.tab.id) ? String(sender.tab.id) : null;
  pruneQueueTabs(state, now);
  if (tabId) state.queueTabs[tabId] = now;
  state.queuePageOpen = true;
  state.lastPageReadyAt = now;
  discardDroppedTask(state, taskId, now);
  return writeState(state);
}

async function updatePageStatus(message, sender) {
  const state = await readState();
  const now = nowSeconds();
  const tabId = sender && sender.tab && Number.isInteger(sender.tab.id) ? String(sender.tab.id) : null;

  if (message.status === "ready") {
    pauseForMissingQueueHeartbeat(state, now);
    pruneQueueTabs(state, now);
    if (tabId) state.queueTabs[tabId] = now;
    state.queuePageOpen = true;
    state.pageVisible = message.visible !== false;
    state.lastPageReadyAt = now;
  } else if (message.status === "visibility") {
    pauseForMissingQueueHeartbeat(state, now);
    pruneQueueTabs(state, now);
    if (tabId) state.queueTabs[tabId] = now;
    state.queuePageOpen = true;
    state.pageVisible = message.visible !== false;
  } else if (message.status === "closed") {
    pruneQueueTabs(state, now);
    if (tabId) delete state.queueTabs[tabId];
    const anotherQueueTabOpen = Object.keys(state.queueTabs).length > 0;
    state.queuePageOpen = anotherQueueTabOpen;
    if (!anotherQueueTabOpen) {
      state.lastPageReadyAt = null;
      state.pageVisible = false;
      // Closing the last queue tab starts a fresh session next time. Completed
      // hourly case/AHT history remains in AHT_HISTORY_KEY.
      resetSessionAfterLifecycle(state, now);
    }
  }
  state.lastEventAt = now;
  return writeState(state);
}

async function resetSession() {
  const state = await readState();
  const tracking = state.tracking;
  const latestId = cleanTaskId(state.lastObservedTaskId);
  const now = nowSeconds();
  // RESET_SESSION is the explicit user-requested clear action. Normal
  // queue/tab/browser/PC closure never calls this function.
  const fresh = cloneDefaultState();
  fresh.tracking = tracking;
  fresh.autoStartBlocked = state.autoStartBlocked;
  fresh.pauseReason = null;
  fresh.sessionStartedAt = tracking ? now : null;
  fresh.droppedTaskId = state.droppedTaskId;
  fresh.currentTaskId = tracking && latestId && latestId !== fresh.droppedTaskId ? latestId : null;
  fresh.currentTaskStartedAt = tracking && fresh.currentTaskId ? now : null;
  fresh.lastObservedTaskId = latestId;
  fresh.queuePageOpen = state.queuePageOpen;
  fresh.queueTabs = state.queueTabs;
  fresh.pageVisible = state.pageVisible;
  fresh.lastPageReadyAt = state.lastPageReadyAt;
  fresh.lastEventAt = now;
  return writeState(fresh);
}

chrome.runtime.onInstalled.addListener(async () => {
  const state = await readState();
  await writeState(state);
});

chrome.runtime.onStartup.addListener(async () => {
  const state = await readState();
  if (state.tracking || state.sessionStartedAt || state.currentTaskId || state.queuePageOpen) {
    resetSessionAfterLifecycle(state, nowSeconds());
  }
  await writeState(state);
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const state = await readState();
  const key = String(tabId);
  const trackedTab = Object.prototype.hasOwnProperty.call(state.queueTabs, key);
  if (!trackedTab && !state.queuePageOpen) return;

  if (trackedTab) delete state.queueTabs[key];
  pruneQueueTabs(state, nowSeconds());
  const anotherQueueTabOpen = Object.keys(state.queueTabs).length > 0;
  state.queuePageOpen = anotherQueueTabOpen;
  if (!anotherQueueTabOpen) {
    state.lastPageReadyAt = null;
    state.pageVisible = false;
    // A tab/browser/PC close starts a fresh session next time and never erases
    // completed-task hourly AHT history.
    resetSessionAfterLifecycle(state, nowSeconds());
  }
  await writeState(state);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    switch (message && message.type) {
      case "GET_STATE":
        return readState();
      case "SET_TRACKING":
        return setTracking(Boolean(message.enabled));
      case "SET_PAUSED":
        return setPaused(Boolean(message.paused));
      case "RESET_SESSION":
        return resetSession();
      case "TASK_SEEN":
        return observeTask(message.taskId, sender);
      case "TASK_DROPPED":
        return observeDroppedTask(message.taskId, sender);
      case "PAGE_STATUS":
        return updatePageStatus(message, sender);
      default:
        return readState();
    }
  })()
    .then(sendResponse)
    .catch((error) => sendResponse({ error: String(error) }));

  return true;
});
