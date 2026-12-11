import { parseTaskInput } from './parser.js';
import { getLatestRolloverCycleDate, sortTasks } from './planner.js';

export const STORAGE_KEY = 'plain_todo_state_v1';

export function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Creates a task object from plain-English input or explicit fields.
 */
export function createTaskFromInput(input, now = new Date()) {
  const parsed = typeof input === 'string' ? parseTaskInput(input, now) : input;
  return {
    id: generateId(),
    title: parsed.title,
    rawText: parsed.rawText || parsed.title,
    dueDate: parsed.dueDate || null,
    dueTime: parsed.dueTime || null,
    priority: parsed.priority || 'medium',
    completed: false,
    completedAt: null,
    createdAt: now.toISOString(),
    originalDueDate: null,
    rollCount: 0,
    lastRolledAt: null,
  };
}

function createInitialSeedState(now = new Date()) {
  const samples = [
    'Review Q4 expense receipts today 6pm, high',
    'Call CA Friday 4pm, high',
    'Prepare weekly sprint notes tomorrow 10am, med',
    'Pick up coffee beans Saturday morning, low',
  ];

  const tasks = sortTasks(samples.map((text, idx) => {
    const dt = new Date(now.getTime() + idx * 1000);
    return createTaskFromInput(text, dt);
  }));

  return {
    version: 1,
    initialized: true,
    tasks,
    lastRolloverCycle: getLatestRolloverCycleDate(now),
    morningPlan: null,
    rolloverHistory: [],
  };
}

export function loadState(now = new Date()) {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = createInitialSeedState(now);
      saveState(seed);
      return seed;
    }

    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.tasks)) {
      const seed = createInitialSeedState(now);
      saveState(seed);
      return seed;
    }

    return {
      version: 1,
      initialized: true,
      tasks: sortTasks(parsed.tasks),
      lastRolloverCycle: parsed.lastRolloverCycle || null,
      morningPlan: parsed.morningPlan || null,
      rolloverHistory: Array.isArray(parsed.rolloverHistory) ? parsed.rolloverHistory : [],
    };
  } catch {
    return createInitialSeedState(now);
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function clearAllData(now = new Date()) {
  const empty = {
    version: 1,
    initialized: true,
    tasks: [],
    lastRolloverCycle: getLatestRolloverCycleDate(now),
    morningPlan: null,
    rolloverHistory: [],
  };
  saveState(empty);
  return empty;
}
