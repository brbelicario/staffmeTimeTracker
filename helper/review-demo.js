(() => {
  const initial = {
    sessionStartedAt: Date.now() - (3 * 60 + 12) * 1000,
    taskStartedAt: Date.now() - 42 * 1000,
    taskId: "112581553",
    completedTasks: 4,
    totalAhtSeconds: 4 * 39.5,
    dropped: false,
    nextTaskNumber: 112581554
  };

  let state = { ...initial };

  const byId = (id) => document.getElementById(id);

  function formatClock(totalSeconds) {
    const value = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(value / 3600);
    const minutes = Math.floor((value % 3600) / 60);
    const seconds = value % 60;
    return String(hours).padStart(2, "0") + ":" +
      String(minutes).padStart(2, "0") + ":" +
      String(seconds).padStart(2, "0");
  }

  function formatTaskAht(totalSeconds) {
    return Math.max(0, totalSeconds).toFixed(1) + "s";
  }

  function render() {
    const now = Date.now();
    const sessionSeconds = (now - state.sessionStartedAt) / 1000;
    const taskSeconds = state.taskStartedAt ? (now - state.taskStartedAt) / 1000 : 0;
    const average = state.completedTasks ? state.totalAhtSeconds / state.completedTasks : 0;

    byId("session-time").textContent = formatClock(sessionSeconds);
    byId("task-aht").textContent = state.dropped ? "—" : formatTaskAht(taskSeconds);
    byId("hour-aht").textContent = state.completedTasks ? formatTaskAht(average) : "—";
    byId("case-count").textContent = String(state.completedTasks);
    byId("task-id").textContent = state.dropped ? "Dropped assignment" : state.taskId;
    byId("task-label").textContent = state.dropped ? "excluded from totals" : "sample task";
    byId("tracking-status").textContent = state.dropped ? "Waiting for next task" : "Tracking";
  }

  byId("complete-task").addEventListener("click", () => {
    const taskSeconds = state.taskStartedAt ? (Date.now() - state.taskStartedAt) / 1000 : 0;
    state.completedTasks += 1;
    state.totalAhtSeconds += Math.max(1, taskSeconds);
    state.taskId = String(state.nextTaskNumber++);
    state.taskStartedAt = Date.now();
    state.dropped = false;
    byId("event-status").textContent = "Sample task completed. Total cases increased and the hourly average was recalculated.";
    render();
  });

  byId("drop-task").addEventListener("click", () => {
    state.dropped = true;
    state.taskStartedAt = null;
    byId("event-status").textContent = "Dropped assignment discarded. Total cases and Hr Avg AHT stayed unchanged.";
    render();
  });

  byId("reset-demo").addEventListener("click", () => {
    state = { ...initial, sessionStartedAt: Date.now() - (3 * 60 + 12) * 1000, taskStartedAt: Date.now() - 42 * 1000 };
    byId("event-status").textContent = "Demo reset. No extension storage was changed.";
    render();
  });

  render();
  window.setInterval(render, 1000);
})();
