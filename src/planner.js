import { addDays, parseLocalDateString, toLocalDateString } from './parser.js';

export const PRIORITY_RANK = {
  high: 0,
  medium: 1,
  low: 2,
};

export const ROLLOVER_HOUR = 22; // 10:00 PM local time

/**
 * Returns a sortable deadline key for a task.
 * Tasks with dates sort before undated tasks.
 * Within the same date, timed tasks sort chronologically before untimed tasks.
 * @param {object} task
 * @returns {string}
 */
export function getDeadlineSortKey(task) {
  if (!task.dueDate) return '9999-99-99T99:99';
  const timePart = task.dueTime || '23:59';
  return `${task.dueDate}T${timePart}`;
}

/**
 * Compares two active tasks by:
 *   1. Deadline (earliest dueDate + dueTime first; undated tasks last)
 *   2. Priority (high > medium > low)
 *   3. Rollover count descending (repeatedly slipped tasks surface first at ties)
 *   4. Creation time ascending
 * Completed tasks sort after active tasks, most recently completed first.
 */
export function compareTasks(a, b) {
  if (a.completed !== b.completed) {
    return a.completed ? 1 : -1;
  }

  if (a.completed && b.completed) {
    return (b.completedAt || '').localeCompare(a.completedAt || '');
  }

  const keyA = getDeadlineSortKey(a);
  const keyB = getDeadlineSortKey(b);
  if (keyA !== keyB) {
    return keyA.localeCompare(keyB);
  }

  const prioA = PRIORITY_RANK[a.priority] ?? 1;
  const prioB = PRIORITY_RANK[b.priority] ?? 1;
  if (prioA !== prioB) {
    return prioA - prioB;
  }

  const rollDiff = (b.rollCount || 0) - (a.rollCount || 0);
  if (rollDiff !== 0) return rollDiff;

  return (a.createdAt || '').localeCompare(b.createdAt || '');
}

/**
 * Returns a new sorted array of tasks.
 * @param {Array} tasks
 * @returns {Array}
 */
export function sortTasks(tasks) {
  return [...tasks].sort(compareTasks);
}

/**
 * Returns true if the task's deadline has passed relative to `now`.
 * @param {object} task
 * @param {Date} [now]
 * @returns {boolean}
 */
export function isTaskOverdue(task, now = new Date()) {
  if (task.completed || !task.dueDate) return false;
  const todayStr = toLocalDateString(now);
  if (task.dueDate < todayStr) return true;
  if (task.dueDate > todayStr) return false;
  if (!task.dueTime) return false;
  const nowTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return task.dueTime < nowTime;
}

/**
 * Returns the YYYY-MM-DD identifier of the most recent 10:00 PM rollover cycle
 * that has already occurred as of `now`.
 * - Before 22:00 today: yesterday's date
 * - At or after 22:00 today: today's date
 * @param {Date} [now]
 * @returns {string}
 */
export function getLatestRolloverCycleDate(now = new Date()) {
  const todayStr = toLocalDateString(now);
  if (now.getHours() >= ROLLOVER_HOUR) {
    return todayStr;
  }
  return addDays(todayStr, -1);
}

/**
 * Returns the timestamp (ms) of the next upcoming 10:00 PM local trigger.
 * @param {Date} [now]
 * @returns {number}
 */
export function getNextRolloverTimestamp(now = new Date()) {
  const next = new Date(now.getTime());
  next.setHours(ROLLOVER_HOUR, 0, 0, 0);
  if (now.getTime() >= next.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  return next.getTime();
}

/**
 * Formats milliseconds into a compact countdown string (e.g., "22m", "2h 15m", "< 1m").
 * @param {number} ms
 * @returns {string}
 */
export function formatCountdown(ms) {
  if (ms <= 0) return 'now';
  const totalMins = Math.ceil(ms / 60000);
  if (totalMins < 1) return '< 1m';
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

/**
 * Computes a priority/urgency score for Morning Plan ranking.
 * Higher score = higher placement in morning focus.
 */
function morningPlanScore(task) {
  const prioWeights = { high: 100, medium: 50, low: 15 };
  let score = prioWeights[task.priority] ?? 50;

  // Rolled-over tasks gain urgency boost so slipped work gets cleared first
  if (task.rollCount > 0) {
    score += Math.min(task.rollCount * 20, 60);
  }

  // Morning / early timed commitments boost slightly
  if (task.dueTime) {
    const [hh] = task.dueTime.split(':').map(Number);
    if (hh < 12) score += 25;
    else if (hh < 17) score += 10;
  }

  return score;
}

/**
 * Builds a structured, prioritized Morning Plan for `planDate`.
 * Includes all incomplete tasks due on `planDate`, plus optional high-priority undated backlog.
 * @param {Array} tasks
 * @param {string} planDate - YYYY-MM-DD
 * @param {{ rolledIds?: string[], cycleDate?: string, triggeredAt?: string, mode?: 'scheduled'|'manual'|'preview' }} [meta]
 * @returns {object}
 */
export function buildMorningPlan(tasks, planDate, meta = {}) {
  const rolledSet = new Set(meta.rolledIds || []);
  const active = tasks.filter((t) => !t.completed);

  const dueForPlan = active.filter((t) => t.dueDate === planDate);
  const undatedHigh = active.filter((t) => !t.dueDate && t.priority === 'high');

  const candidates = [...dueForPlan, ...undatedHigh].sort((a, b) => {
    const scoreDiff = morningPlanScore(b) - morningPlanScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    return compareTasks(a, b);
  });

  // Top Focus: up to 3 highest-impact tasks (all high-priority or top rolled/urgent items)
  const topFocus = candidates.slice(0, 3);
  const topFocusIds = new Set(topFocus.map((t) => t.id));

  // Remaining items split into timed commitments vs flexible queue
  const remaining = candidates.filter((t) => !topFocusIds.has(t.id));
  const scheduled = remaining
    .filter((t) => Boolean(t.dueTime))
    .sort((a, b) => a.dueTime.localeCompare(b.dueTime));
  const upNext = remaining
    .filter((t) => !t.dueTime)
    .sort(compareTasks);

  const highCount = candidates.filter((t) => t.priority === 'high').length;
  const rolledCount = candidates.filter((t) => rolledSet.has(t.id) || (t.rollCount || 0) > 0).length;

  return {
    planDate,
    cycleDate: meta.cycleDate || addDays(planDate, -1),
    generatedAt: meta.triggeredAt || new Date().toISOString(),
    mode: meta.mode || 'scheduled',
    rolledTaskIds: [...rolledSet],
    stats: {
      totalCount: candidates.length,
      highPriorityCount: highCount,
      rolledCount,
      timedCount: candidates.filter((t) => Boolean(t.dueTime)).length,
    },
    sections: {
      topFocus: topFocus.map((t) => t.id),
      scheduled: scheduled.map((t) => t.id),
      upNext: upNext.map((t) => t.id),
    },
    orderedIds: candidates.map((t) => t.id),
  };
}

/**
 * Checks whether an automatic 10pm rollover cycle should execute now.
 * @param {{ tasks: Array, lastRolloverCycle: string|null }} state
 * @param {Date} [now]
 * @returns {boolean}
 */
export function shouldRunAutoRollover(state, now = new Date()) {
  const latestCycle = getLatestRolloverCycleDate(now);
  if (state.lastRolloverCycle === latestCycle) {
    return false;
  }

  // Run if we have unfinished tasks due on or before the cycle date,
  // or if an earlier cycle was already tracked (10pm crossed while app was running/closed)
  const hasEligibleTasks = state.tasks.some(
    (t) => !t.completed && t.dueDate && t.dueDate <= latestCycle
  );
  return hasEligibleTasks || Boolean(state.lastRolloverCycle);
}

/**
 * Executes the 10:00 PM rollover for `cycleDate`:
 * - Moves all unfinished tasks with `dueDate <= cycleDate` to `targetDate = cycleDate + 1`
 * - Increments `rollCount` and preserves `originalDueDate`
 * - Builds and returns the prioritized Morning Plan for `targetDate`
 *
 * Idempotent for tasks already rolled to `targetDate` or later.
 *
 * @param {Array} tasks
 * @param {string} cycleDate - YYYY-MM-DD representing the 10pm cutoff day
 * @param {{ now?: Date, mode?: 'scheduled'|'manual' }} [options]
 * @returns {{ tasks: Array, rolledIds: string[], morningPlan: object, cycleDate: string }}
 */
export function runNightlyRollover(tasks, cycleDate, options = {}) {
  const now = options.now || new Date();
  const mode = options.mode || 'scheduled';
  const targetDate = addDays(cycleDate, 1);
  const rolledIds = [];

  const updatedTasks = tasks.map((task) => {
    if (task.completed || !task.dueDate || task.dueDate > cycleDate) {
      return task;
    }

    rolledIds.push(task.id);
    return {
      ...task,
      originalDueDate: task.originalDueDate || task.dueDate,
      dueDate: targetDate,
      rollCount: (task.rollCount || 0) + 1,
      lastRolledAt: now.toISOString(),
    };
  });

  const morningPlan = buildMorningPlan(updatedTasks, targetDate, {
    rolledIds,
    cycleDate,
    triggeredAt: now.toISOString(),
    mode,
  });

  return {
    tasks: sortTasks(updatedTasks),
    rolledIds,
    morningPlan,
    cycleDate,
  };
}

/**
 * Formats a YYYY-MM-DD date string for display in the Morning Plan header.
 * @param {string} dateStr
 * @returns {string}
 */
export function formatPlanDateHeading(dateStr) {
  const dt = parseLocalDateString(dateStr);
  return dt.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
}
