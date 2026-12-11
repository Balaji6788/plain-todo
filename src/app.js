import {
  addDays,
  formatRelativeDate,
  formatTime12h,
  parseTaskInput,
  toLocalDateString,
} from './parser.js';
import {
  buildMorningPlan,
  formatCountdown,
  formatPlanDateHeading,
  getLatestRolloverCycleDate,
  getNextRolloverTimestamp,
  isTaskOverdue,
  runNightlyRollover,
  shouldRunAutoRollover,
  sortTasks,
} from './planner.js';
import {
  clearAllData,
  createTaskFromInput,
  loadState,
  saveState,
} from './storage.js';

const PRIORITY_CYCLE = {
  high: 'medium',
  medium: 'low',
  low: 'high',
};

const PRIORITY_LABELS = {
  high: 'High',
  medium: 'Med',
  low: 'Low',
};

let state = loadState();
let activeTab = 'all';
let showCompleted = false;
let editingTaskId = null;
let schedulingTaskId = null;
let lastDeletedBackup = null;
let toastTimer = null;

// DOM refs
const els = {
  headerDate: document.getElementById('headerDate'),
  rolloverCountdownText: document.getElementById('rolloverCountdownText'),
  taskForm: document.getElementById('taskForm'),
  taskInput: document.getElementById('taskInput'),
  parsePreview: document.getElementById('parsePreview'),
  syntaxHints: document.getElementById('syntaxHints'),
  tabButtons: document.querySelectorAll('.tab-btn'),
  countAll: document.getElementById('countAll'),
  countToday: document.getElementById('countToday'),
  countUpcoming: document.getElementById('countUpcoming'),
  countMorning: document.getElementById('countMorning'),
  taskListView: document.getElementById('taskListView'),
  morningPlanView: document.getElementById('morningPlanView'),
  listCaption: document.getElementById('listCaption'),
  quickRolloverLink: document.getElementById('quickRolloverLink'),
  activeTaskList: document.getElementById('activeTaskList'),
  emptyState: document.getElementById('emptyState'),
  emptyTitle: document.getElementById('emptyTitle'),
  emptySub: document.getElementById('emptySub'),
  completedSection: document.getElementById('completedSection'),
  completedToggle: document.getElementById('completedToggle'),
  completedCount: document.getElementById('completedCount'),
  clearCompletedBtn: document.getElementById('clearCompletedBtn'),
  completedTaskList: document.getElementById('completedTaskList'),
  exportBtn: document.getElementById('exportBtn'),
  resetBtn: document.getElementById('resetBtn'),
  editModal: document.getElementById('editModal'),
  editForm: document.getElementById('editForm'),
  editTitle: document.getElementById('editTitle'),
  editDate: document.getElementById('editDate'),
  editTime: document.getElementById('editTime'),
  editPriority: document.getElementById('editPriority'),
  closeEditModal: document.getElementById('closeEditModal'),
  cancelEditBtn: document.getElementById('cancelEditBtn'),
  scheduleModal: document.getElementById('scheduleModal'),
  scheduleTaskName: document.getElementById('scheduleTaskName'),
  schedulePresets: document.getElementById('schedulePresets'),
  scheduleForm: document.getElementById('scheduleForm'),
  scheduleDate: document.getElementById('scheduleDate'),
  scheduleTime: document.getElementById('scheduleTime'),
  closeScheduleModal: document.getElementById('closeScheduleModal'),
  cancelScheduleBtn: document.getElementById('cancelScheduleBtn'),
  toast: document.getElementById('toast'),
  toastMessage: document.getElementById('toastMessage'),
  toastAction: document.getElementById('toastAction'),
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function showToast(message, actionLabel = null, onAction = null) {
  if (toastTimer) clearTimeout(toastTimer);
  els.toastMessage.textContent = message;
  if (actionLabel && onAction) {
    els.toastAction.textContent = actionLabel;
    els.toastAction.hidden = false;
    els.toastAction.onclick = () => {
      els.toast.hidden = true;
      onAction();
    };
  } else {
    els.toastAction.hidden = true;
    els.toastAction.onclick = null;
  }
  els.toast.hidden = false;
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 4500);
}

function persistAndRender() {
  state.tasks = sortTasks(state.tasks);
  saveState(state);
  render();
}

function checkAutoRollover(now = new Date()) {
  if (!shouldRunAutoRollover(state, now)) return false;

  const cycleDate = getLatestRolloverCycleDate(now);
  const result = runNightlyRollover(state.tasks, cycleDate, {
    now,
    mode: 'scheduled',
  });

  state.tasks = result.tasks;
  state.lastRolloverCycle = cycleDate;
  state.morningPlan = result.morningPlan;
  state.rolloverHistory = [
    {
      cycleDate,
      rolledCount: result.rolledIds.length,
      triggeredAt: now.toISOString(),
      mode: 'scheduled',
    },
    ...state.rolloverHistory.slice(0, 13),
  ];

  saveState(state);
  render();

  if (result.rolledIds.length > 0) {
    showToast(
      `10pm rollover: moved ${result.rolledIds.length} unfinished task${result.rolledIds.length === 1 ? '' : 's'} to tomorrow`,
      'View Plan',
      () => switchTab('morning')
    );
  }
  return true;
}

function triggerManualRollover() {
  const now = new Date();
  const todayStr = toLocalDateString(now);
  const result = runNightlyRollover(state.tasks, todayStr, {
    now,
    mode: 'manual',
  });

  state.tasks = result.tasks;
  state.lastRolloverCycle = todayStr;
  state.morningPlan = result.morningPlan;
  state.rolloverHistory = [
    {
      cycleDate: todayStr,
      rolledCount: result.rolledIds.length,
      triggeredAt: now.toISOString(),
      mode: 'manual',
    },
    ...state.rolloverHistory.slice(0, 13),
  ];

  saveState(state);
  switchTab('morning');

  const count = result.rolledIds.length;
  showToast(
    count > 0
      ? `Rolled ${count} unfinished task${count === 1 ? '' : 's'} to tomorrow & built Morning Plan`
      : 'Morning Plan refreshed for tomorrow'
  );
}

function updateHeaderClock() {
  const now = new Date();
  els.headerDate.textContent = now.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  const nextMs = getNextRolloverTimestamp(now) - now.getTime();
  els.rolloverCountdownText.textContent = `22:00 ROLLOVER IN ${formatCountdown(nextMs).toUpperCase()}`;
}

function renderParsePreview() {
  const raw = els.taskInput.value.trim();
  els.parsePreview.textContent = '';

  if (!raw) {
    return;
  }

  const now = new Date();
  const parsed = parseTaskInput(raw, now);

  els.parsePreview.append(
    el('span', 'preview-label', 'Parsed:'),
    el('span', 'preview-title', parsed.title || '—')
  );

  if (parsed.dueDate) {
    const dateLabel = formatRelativeDate(parsed.dueDate, now);
    els.parsePreview.append(el('span', 'badge badge-date', `📅 ${dateLabel}`));
  }
  if (parsed.dueTime) {
    els.parsePreview.append(el('span', 'badge badge-time', `🕒 ${formatTime12h(parsed.dueTime)}`));
  }
  els.parsePreview.append(
    el('span', `badge badge-priority prio-${parsed.priority}`, `⚑ ${PRIORITY_LABELS[parsed.priority]}`)
  );
}

function getFilteredActiveTasks(now = new Date()) {
  const todayStr = toLocalDateString(now);
  const active = state.tasks.filter((t) => !t.completed);

  if (activeTab === 'today') {
    return active.filter((t) => t.dueDate && t.dueDate <= todayStr);
  }
  if (activeTab === 'upcoming') {
    return active.filter((t) => !t.dueDate || t.dueDate > todayStr);
  }
  return active;
}

function toggleTaskCompleted(id) {
  const nowIso = new Date().toISOString();
  state.tasks = state.tasks.map((t) => {
    if (t.id !== id) return t;
    const nextDone = !t.completed;
    return {
      ...t,
      completed: nextDone,
      completedAt: nextDone ? nowIso : null,
    };
  });
  persistAndRender();
}

function cycleTaskPriority(id) {
  state.tasks = state.tasks.map((t) => {
    if (t.id !== id) return t;
    return { ...t, priority: PRIORITY_CYCLE[t.priority] || 'medium' };
  });
  persistAndRender();
}

function deleteTask(id) {
  const target = state.tasks.find((t) => t.id === id);
  if (!target) return;
  lastDeletedBackup = target;
  state.tasks = state.tasks.filter((t) => t.id !== id);
  persistAndRender();

  showToast(`Deleted "${target.title}"`, 'Undo', () => {
    if (!lastDeletedBackup) return;
    state.tasks = [...state.tasks, lastDeletedBackup];
    lastDeletedBackup = null;
    persistAndRender();
  });
}

function openEditModal(task) {
  editingTaskId = task.id;
  els.editTitle.value = task.title;
  els.editDate.value = task.dueDate || '';
  els.editTime.value = task.dueTime || '';
  els.editPriority.value = task.priority || 'medium';
  els.editModal.hidden = false;
  els.editTitle.focus();
}

function closeEditModal() {
  editingTaskId = null;
  els.editModal.hidden = true;
}

function openScheduleModal(task) {
  schedulingTaskId = task.id;
  els.scheduleTaskName.textContent = task.title;
  els.scheduleDate.value = task.dueDate || '';
  els.scheduleTime.value = task.dueTime || '';
  els.scheduleModal.hidden = false;
}

function closeScheduleModal() {
  schedulingTaskId = null;
  els.scheduleModal.hidden = true;
}

function updateTaskSchedule(id, dueDate, dueTime) {
  state.tasks = state.tasks.map((t) => {
    if (t.id !== id) return t;
    return {
      ...t,
      dueDate: dueDate || null,
      dueTime: dueTime || null,
    };
  });
  persistAndRender();
}

function createTaskRow(task, now, rankNumber = null) {
  const li = el('li', `task-item${task.completed ? ' is-completed' : ''}`);
  li.dataset.taskId = task.id;

  if (rankNumber !== null && !task.completed) {
    li.append(el('span', 'rank-pill', String(rankNumber).padStart(2, '0')));
  }

  const checkBtn = el('button', 'task-check', task.completed ? '✓' : '');
  checkBtn.type = 'button';
  checkBtn.dataset.priority = task.priority;
  checkBtn.setAttribute('aria-label', task.completed ? `Mark "${task.title}" incomplete` : `Complete "${task.title}"`);
  checkBtn.addEventListener('click', () => toggleTaskCompleted(task.id));

  const body = el('div', 'task-body');
  const titleBtn = el('button', 'task-title-btn', task.title);
  titleBtn.type = 'button';
  titleBtn.title = 'Click to edit';
  titleBtn.addEventListener('click', () => openEditModal(task));
  body.append(titleBtn);

  const meta = el('div', 'task-meta');
  const todayStr = toLocalDateString(now);

  if (task.dueDate) {
    const overdue = isTaskOverdue(task, now);
    const isToday = task.dueDate === todayStr;
    const dateClass = overdue ? 'is-overdue' : isToday ? 'is-today' : '';
    const prefix = overdue ? 'Overdue · ' : '';
    const dateBtn = el('button', `badge badge-date badge-interactive ${dateClass}`, `${prefix}${formatRelativeDate(task.dueDate, now)}`);
    dateBtn.type = 'button';
    dateBtn.title = 'Tap to change date';
    dateBtn.addEventListener('click', () => openScheduleModal(task));
    meta.append(dateBtn);
  } else {
    const dateBtn = el('button', 'badge badge-date badge-interactive', 'No deadline');
    dateBtn.type = 'button';
    dateBtn.title = 'Tap to set date';
    dateBtn.addEventListener('click', () => openScheduleModal(task));
    meta.append(dateBtn);
  }

  if (task.dueTime) {
    const timeBtn = el('button', 'badge badge-time badge-interactive', formatTime12h(task.dueTime));
    timeBtn.type = 'button';
    timeBtn.title = 'Tap to change time';
    timeBtn.addEventListener('click', () => openScheduleModal(task));
    meta.append(timeBtn);
  }

  const prioBadge = el('button', `badge badge-priority prio-${task.priority}`, PRIORITY_LABELS[task.priority]);
  prioBadge.type = 'button';
  prioBadge.title = 'Tap to cycle priority';
  prioBadge.addEventListener('click', () => cycleTaskPriority(task.id));
  meta.append(prioBadge);

  if ((task.rollCount || 0) > 0) {
    meta.append(el('span', 'badge badge-rolled', `Rolled ×${task.rollCount}`));
  }

  body.append(meta);

  const actions = el('div', 'task-actions');
  const editBtn = el('button', 'icon-btn', '✎');
  editBtn.type = 'button';
  editBtn.setAttribute('aria-label', `Edit "${task.title}"`);
  editBtn.addEventListener('click', () => openEditModal(task));

  const delBtn = el('button', 'icon-btn delete-btn', '✕');
  delBtn.type = 'button';
  delBtn.setAttribute('aria-label', `Delete "${task.title}"`);
  delBtn.addEventListener('click', () => deleteTask(task.id));

  actions.append(editBtn, delBtn);
  li.append(checkBtn, body, actions);
  return li;
}

function getEffectiveTomorrowPlan(now = new Date()) {
  const todayStr = toLocalDateString(now);
  const tomorrowStr = addDays(todayStr, 1);

  // If rollover already built a plan for tomorrow (or today if early morning after 10pm),
  // refresh task memberships dynamically while preserving rollover metadata
  if (state.morningPlan && (state.morningPlan.planDate === tomorrowStr || state.morningPlan.planDate === todayStr)) {
    const isLockedForDate = state.morningPlan.planDate;
    return {
      isLocked: true,
      plan: buildMorningPlan(state.tasks, isLockedForDate, {
        rolledIds: state.morningPlan.rolledTaskIds || [],
        cycleDate: state.morningPlan.cycleDate,
        triggeredAt: state.morningPlan.generatedAt,
        mode: state.morningPlan.mode,
      }),
    };
  }

  return {
    isLocked: false,
    plan: buildMorningPlan(state.tasks, tomorrowStr, { mode: 'preview' }),
  };
}

function renderMorningPlan(now = new Date()) {
  const container = els.morningPlanView;
  container.textContent = '';

  const todayStr = toLocalDateString(now);
  const { isLocked, plan } = getEffectiveTomorrowPlan(now);
  const taskMap = new Map(state.tasks.map((t) => [t.id, t]));
  const eligibleTodayCount = state.tasks.filter(
    (t) => !t.completed && t.dueDate && t.dueDate <= todayStr
  ).length;

  // Banner card
  const banner = el('div', 'plan-banner');
  const bannerTop = el('div', 'plan-banner-top');

  const bannerInfo = el('div');
  const eyebrow = el(
    'span',
    `plan-eyebrow ${isLocked ? 'is-locked' : 'is-preview'}`,
    isLocked ? '10:00 PM Morning Plan Ready' : 'Tomorrow Morning Preview'
  );
  const heading = el('h2', 'plan-heading', formatPlanDateHeading(plan.planDate));
  const subText = isLocked
    ? `Built from ${plan.cycleDate === todayStr ? "tonight's" : "last night's"} 10pm rollover · prioritised by urgency & deadline.`
    : eligibleTodayCount > 0
      ? `${eligibleTodayCount} unfinished task${eligibleTodayCount === 1 ? '' : 's'} due today will roll into this plan at 10:00 PM.`
      : 'Tasks scheduled for tomorrow are prioritised automatically below.';
  const sub = el('p', 'plan-sub', subText);
  bannerInfo.append(eyebrow, heading, sub);

  const rolloverBtn = el('button', 'btn-primary', 'Run 10pm Rollover Now');
  rolloverBtn.type = 'button';
  rolloverBtn.addEventListener('click', triggerManualRollover);

  bannerTop.append(bannerInfo, rolloverBtn);
  banner.append(bannerTop);

  const stats = el('div', 'plan-stats');
  const statItems = [
    { value: String(plan.stats.totalCount), label: 'Planned tasks' },
    { value: String(plan.stats.highPriorityCount), label: 'High priority' },
    { value: String(plan.stats.rolledCount), label: 'Rolled over' },
  ];
  for (const item of statItems) {
    const box = el('div', 'stat-box');
    box.append(el('div', 'stat-value', item.value), el('div', 'stat-label', item.label));
    stats.append(box);
  }
  banner.append(stats);
  container.append(banner);

  if (plan.stats.totalCount === 0) {
    const empty = el('div', 'empty-state');
    empty.append(
      el('p', 'empty-title', 'No tasks queued for tomorrow morning'),
      el('p', 'empty-sub', 'Add tasks for tomorrow or run the 10pm rollover to roll today’s unfinished tasks forward.')
    );
    container.append(empty);
    return;
  }

  const renderSection = (title, ids, numbered = false) => {
    const validTasks = ids.map((id) => taskMap.get(id)).filter(Boolean);
    if (validTasks.length === 0) return;

    const group = el('div', 'plan-group');
    group.append(el('h3', 'plan-group-title', title));
    const list = el('ul', 'task-list');
    validTasks.forEach((t, idx) => {
      list.append(createTaskRow(t, now, numbered ? idx + 1 : null));
    });
    group.append(list);
    container.append(group);
  };

  renderSection('Top Focus — Start Here', plan.sections.topFocus, true);
  renderSection('Timed Commitments', plan.sections.scheduled, false);
  renderSection('Up Next', plan.sections.upNext, false);
}

function renderCounts(now = new Date()) {
  const todayStr = toLocalDateString(now);
  const active = state.tasks.filter((t) => !t.completed);
  const todayTasks = active.filter((t) => t.dueDate && t.dueDate <= todayStr);
  const upcomingTasks = active.filter((t) => !t.dueDate || t.dueDate > todayStr);
  const { plan } = getEffectiveTomorrowPlan(now);

  els.countAll.textContent = String(active.length);
  els.countToday.textContent = String(todayTasks.length);
  els.countUpcoming.textContent = String(upcomingTasks.length);
  els.countMorning.textContent = String(plan.stats.totalCount);
}

function renderTaskList(now = new Date()) {
  const filteredActive = getFilteredActiveTasks(now);
  const completed = state.tasks.filter((t) => t.completed);

  els.activeTaskList.textContent = '';
  for (const task of filteredActive) {
    els.activeTaskList.append(createTaskRow(task, now));
  }

  els.emptyState.hidden = filteredActive.length > 0;
  if (filteredActive.length === 0) {
    if (activeTab === 'today') {
      els.emptyTitle.textContent = 'Clear for today';
      els.emptySub.textContent = 'Everything due today is done, or add a new task above.';
    } else if (activeTab === 'upcoming') {
      els.emptyTitle.textContent = 'No upcoming tasks';
      els.emptySub.textContent = 'Try adding one like "call CA Friday 4pm, high".';
    } else {
      els.emptyTitle.textContent = 'Your list is empty';
      els.emptySub.textContent = 'Type a task above in plain English with a date, time, and priority.';
    }
  }

  els.completedSection.hidden = completed.length === 0;
  els.completedCount.textContent = String(completed.length);
  els.completedToggle.setAttribute('aria-expanded', String(showCompleted));
  els.completedTaskList.hidden = !showCompleted;
  els.completedTaskList.textContent = '';
  if (showCompleted) {
    for (const task of completed) {
      els.completedTaskList.append(createTaskRow(task, now));
    }
  }
}

function switchTab(tab) {
  activeTab = tab;
  els.tabButtons.forEach((btn) => {
    const isMatch = btn.dataset.tab === tab;
    btn.classList.toggle('is-active', isMatch);
    btn.setAttribute('aria-selected', String(isMatch));
  });
  render();
}

function render() {
  const now = new Date();
  updateHeaderClock();
  renderCounts(now);

  const isMorning = activeTab === 'morning';
  els.taskListView.hidden = isMorning;
  els.morningPlanView.hidden = !isMorning;

  if (isMorning) {
    renderMorningPlan(now);
  } else {
    renderTaskList(now);
  }
}

// Event wiring
els.taskInput.addEventListener('input', renderParsePreview);

els.taskForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const raw = els.taskInput.value.trim();
  if (!raw) return;

  const task = createTaskFromInput(raw, new Date());
  state.tasks = [...state.tasks, task];
  els.taskInput.value = '';
  renderParsePreview();
  persistAndRender();
});

els.syntaxHints.addEventListener('click', (e) => {
  const chip = e.target.closest('.hint-chip');
  if (!chip) return;
  els.taskInput.value = chip.dataset.example || '';
  els.taskInput.focus();
  renderParsePreview();
});

els.tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

els.quickRolloverLink.addEventListener('click', triggerManualRollover);

els.completedToggle.addEventListener('click', () => {
  showCompleted = !showCompleted;
  render();
});

els.clearCompletedBtn.addEventListener('click', () => {
  const count = state.tasks.filter((t) => t.completed).length;
  if (count === 0) return;
  state.tasks = state.tasks.filter((t) => !t.completed);
  persistAndRender();
  showToast(`Cleared ${count} completed task${count === 1 ? '' : 's'}`);
});

els.editForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!editingTaskId) return;
  const title = els.editTitle.value.trim();
  if (!title) return;

  state.tasks = state.tasks.map((t) => {
    if (t.id !== editingTaskId) return t;
    return {
      ...t,
      title,
      dueDate: els.editDate.value || null,
      dueTime: els.editTime.value || null,
      priority: els.editPriority.value || 'medium',
    };
  });
  closeEditModal();
  persistAndRender();
});

els.closeEditModal.addEventListener('click', closeEditModal);
els.cancelEditBtn.addEventListener('click', closeEditModal);
els.editModal.addEventListener('click', (e) => {
  if (e.target === els.editModal) closeEditModal();
});

els.schedulePresets.addEventListener('click', (e) => {
  const btn = e.target.closest('.preset-chip');
  if (!btn || !schedulingTaskId) return;
  const now = new Date();
  const todayStr = toLocalDateString(now);
  const preset = btn.dataset.preset;

  let nextDate = null;
  let label = 'Cleared deadline';
  if (preset === 'today') {
    nextDate = todayStr;
    label = 'Moved to Today';
  } else if (preset === 'tomorrow') {
    nextDate = addDays(todayStr, 1);
    label = 'Moved to Tomorrow';
  } else if (preset === 'plus3') {
    nextDate = addDays(todayStr, 3);
    label = `Moved to ${formatRelativeDate(nextDate, now)}`;
  } else if (preset === 'nextmon') {
    const daysUntilMon = ((1 - now.getDay() + 7) % 7) || 7;
    nextDate = addDays(todayStr, daysUntilMon);
    label = `Moved to ${formatRelativeDate(nextDate, now)}`;
  }

  const currentTask = state.tasks.find((t) => t.id === schedulingTaskId);
  const nextTime = preset === 'clear' ? null : (els.scheduleTime.value || currentTask?.dueTime || null);
  const id = schedulingTaskId;
  closeScheduleModal();
  updateTaskSchedule(id, nextDate, nextTime);
  showToast(label);
});

els.scheduleForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!schedulingTaskId) return;
  const id = schedulingTaskId;
  const nextDate = els.scheduleDate.value || null;
  const nextTime = els.scheduleTime.value || null;
  closeScheduleModal();
  updateTaskSchedule(id, nextDate, nextTime);
  showToast(nextDate ? `Updated deadline to ${formatRelativeDate(nextDate, new Date())}` : 'Updated task schedule');
});

els.closeScheduleModal.addEventListener('click', closeScheduleModal);
els.cancelScheduleBtn.addEventListener('click', closeScheduleModal);
els.scheduleModal.addEventListener('click', (e) => {
  if (e.target === els.scheduleModal) closeScheduleModal();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!els.editModal.hidden) closeEditModal();
    if (!els.scheduleModal.hidden) closeScheduleModal();
  }
});

els.exportBtn.addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `plaintodo-backup-${toLocalDateString(new Date())}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Exported tasks to JSON');
});

els.resetBtn.addEventListener('click', () => {
  if (state.tasks.length === 0 && !state.morningPlan) return;
  const backup = state;
  state = clearAllData(new Date());
  render();
  showToast('Cleared all local tasks', 'Undo', () => {
    state = backup;
    persistAndRender();
  });
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    checkAutoRollover(new Date());
    updateHeaderClock();
  }
});

// Initial boot
checkAutoRollover(new Date());
render();

// Poll every 15s for 10:00 PM rollover & live countdown
setInterval(() => {
  checkAutoRollover(new Date());
  updateHeaderClock();
}, 15000);
