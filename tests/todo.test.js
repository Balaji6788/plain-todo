import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTaskInput } from '../src/parser.js';
import {
  buildMorningPlan,
  getLatestRolloverCycleDate,
  runNightlyRollover,
  shouldRunAutoRollover,
  sortTasks,
} from '../src/planner.js';

// Reference time: Thursday, Dec 10, 2026 at 21:37 local time
const NOW_THU_2137 = new Date(2026, 11, 10, 21, 37, 0);

test('parses "call CA Friday 4pm, high" accurately', () => {
  const res = parseTaskInput('call CA Friday 4pm, high', NOW_THU_2137);
  assert.equal(res.title, 'call CA');
  assert.equal(res.dueDate, '2026-12-11');
  assert.equal(res.dueTime, '16:00');
  assert.equal(res.priority, 'high');
});

test('parses tomorrow, explicit 12h time with minutes, and medium shorthand', () => {
  const res = parseTaskInput('Submit tax docs tomorrow at 10:30am, med', NOW_THU_2137);
  assert.equal(res.title, 'Submit tax docs');
  assert.equal(res.dueDate, '2026-12-11');
  assert.equal(res.dueTime, '10:30');
  assert.equal(res.priority, 'medium');
});

test('parses tonight, relative days, and avoids false-positive numbers', () => {
  const tonight = parseTaskInput('read chapter 4 tonight, low', NOW_THU_2137);
  assert.equal(tonight.title, 'read chapter 4');
  assert.equal(tonight.dueDate, '2026-12-10');
  assert.equal(tonight.dueTime, '20:00');
  assert.equal(tonight.priority, 'low');

  const inTwoDays = parseTaskInput('buy 2 apples in 2 days !high', NOW_THU_2137);
  assert.equal(inTwoDays.title, 'buy 2 apples');
  assert.equal(inTwoDays.dueDate, '2026-12-12');
  assert.equal(inTwoDays.priority, 'high');
});

test('sorts tasks by deadline ascending then priority high > medium > low', () => {
  const tasks = [
    { id: '1', title: 'Undated high', dueDate: null, dueTime: null, priority: 'high', completed: false, createdAt: '2026-12-10T10:00:00Z' },
    { id: '2', title: 'Fri 4pm low', dueDate: '2026-12-11', dueTime: '16:00', priority: 'low', completed: false, createdAt: '2026-12-10T10:00:00Z' },
    { id: '3', title: 'Fri 4pm high', dueDate: '2026-12-11', dueTime: '16:00', priority: 'high', completed: false, createdAt: '2026-12-10T10:00:00Z' },
    { id: '4', title: 'Fri 9am med', dueDate: '2026-12-11', dueTime: '09:00', priority: 'medium', completed: false, createdAt: '2026-12-10T10:00:00Z' },
    { id: '5', title: 'Done today', dueDate: '2026-12-10', dueTime: '08:00', priority: 'high', completed: true, completedAt: '2026-12-10T12:00:00Z' },
  ];

  const sorted = sortTasks(tasks).map((t) => t.id);
  assert.deepEqual(sorted, ['4', '3', '2', '1', '5']);
});

test('10pm rollover cycle triggers at 22:00, rolls unfinished tasks to tomorrow, and builds morning plan', () => {
  // Before 10pm: latest cycle is yesterday
  assert.equal(getLatestRolloverCycleDate(NOW_THU_2137), '2026-12-09');

  // At 10:00 PM: latest cycle switches to today
  const tenPm = new Date(2026, 11, 10, 22, 0, 5);
  assert.equal(getLatestRolloverCycleDate(tenPm), '2026-12-10');

  const tasks = [
    { id: 'a', title: 'Unfinished today high', dueDate: '2026-12-10', dueTime: '18:00', priority: 'high', completed: false, rollCount: 0, createdAt: '2026-12-10T09:00:00Z' },
    { id: 'b', title: 'Finished today', dueDate: '2026-12-10', dueTime: '15:00', priority: 'high', completed: true, rollCount: 0, createdAt: '2026-12-10T09:00:00Z' },
    { id: 'c', title: 'Tomorrow low', dueDate: '2026-12-11', dueTime: null, priority: 'low', completed: false, rollCount: 0, createdAt: '2026-12-10T09:00:00Z' },
    { id: 'd', title: 'Tomorrow morning med', dueDate: '2026-12-11', dueTime: '09:30', priority: 'medium', completed: false, rollCount: 0, createdAt: '2026-12-10T09:00:00Z' },
  ];

  assert.equal(
    shouldRunAutoRollover({ tasks, lastRolloverCycle: '2026-12-09' }, tenPm),
    true
  );

  const rolled = runNightlyRollover(tasks, '2026-12-10', { now: tenPm, mode: 'scheduled' });
  assert.deepEqual(rolled.rolledIds, ['a']);

  const taskA = rolled.tasks.find((t) => t.id === 'a');
  const taskB = rolled.tasks.find((t) => t.id === 'b');
  assert.equal(taskA.dueDate, '2026-12-11');
  assert.equal(taskA.rollCount, 1);
  assert.equal(taskA.originalDueDate, '2026-12-10');
  assert.equal(taskB.dueDate, '2026-12-10'); // completed tasks do not roll

  // Idempotency: re-running same cycle does not double-roll taskA
  const secondRun = runNightlyRollover(rolled.tasks, '2026-12-10', { now: tenPm, mode: 'scheduled' });
  assert.deepEqual(secondRun.rolledIds, []);
  assert.equal(secondRun.tasks.find((t) => t.id === 'a').rollCount, 1);

  // Morning Plan prioritization puts rolled high-priority task 'a' and morning task 'd' in Top Focus
  assert.equal(rolled.morningPlan.planDate, '2026-12-11');
  assert.equal(rolled.morningPlan.stats.totalCount, 3);
  assert.equal(rolled.morningPlan.stats.rolledCount, 1);
  assert.equal(rolled.morningPlan.orderedIds[0], 'a');
  assert.ok(rolled.morningPlan.sections.topFocus.includes('a'));
  assert.ok(rolled.morningPlan.sections.topFocus.includes('d'));
});

test('buildMorningPlan includes undated high-priority backlog items', () => {
  const tasks = [
    { id: 'u1', title: 'Urgent undated', dueDate: null, dueTime: null, priority: 'high', completed: false, rollCount: 0, createdAt: '2026-12-10T10:00:00Z' },
    { id: 'u2', title: 'Someday low', dueDate: null, dueTime: null, priority: 'low', completed: false, rollCount: 0, createdAt: '2026-12-10T10:00:00Z' },
  ];
  const plan = buildMorningPlan(tasks, '2026-12-11');
  assert.deepEqual(plan.orderedIds, ['u1']);
});
