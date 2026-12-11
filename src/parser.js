/**
 * Natural-language task parser for plain-English entries such as:
 *   "call CA Friday 4pm, high"
 *   "submit tax docs tomorrow at 10:30am !high"
 *   "buy groceries tonight, low"
 *   "review PR in 2 days, med"
 */

const WEEKDAYS = {
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
};

const MONTHS = {
  january: 0, jan: 0,
  february: 1, feb: 1,
  march: 2, mar: 2,
  april: 3, apr: 3,
  may: 4,
  june: 5, jun: 5,
  july: 6, jul: 6,
  august: 7, aug: 7,
  september: 8, sep: 8, sept: 8,
  october: 9, oct: 9,
  november: 10, nov: 10,
  december: 11, dec: 11,
};

/**
 * Formats a Date in local calendar YYYY-MM-DD.
 * @param {Date} date
 * @returns {string}
 */
export function toLocalDateString(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Parses a YYYY-MM-DD string into a local Date at midnight.
 * @param {string} dateStr
 * @returns {Date}
 */
export function parseLocalDateString(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

/**
 * Adds N calendar days to a YYYY-MM-DD local date string.
 * @param {string} dateStr
 * @param {number} days
 * @returns {string}
 */
export function addDays(dateStr, days) {
  const dt = parseLocalDateString(dateStr);
  dt.setDate(dt.getDate() + days);
  return toLocalDateString(dt);
}

/**
 * Formats HH:MM (24h) into human-readable 12h time (e.g. "4:00 PM").
 * @param {string|null} timeStr
 * @returns {string}
 */
export function formatTime12h(timeStr) {
  if (!timeStr) return '';
  const [hh, mm] = timeStr.split(':').map(Number);
  const period = hh >= 12 ? 'PM' : 'AM';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${h12}:${String(mm).padStart(2, '0')} ${period}`;
}

/**
 * Formats a YYYY-MM-DD string relative to `now` (Today, Tomorrow, Fri Dec 11, etc.).
 * @param {string|null} dateStr
 * @param {Date} [now]
 * @returns {string}
 */
export function formatRelativeDate(dateStr, now = new Date()) {
  if (!dateStr) return '';
  const todayStr = toLocalDateString(now);
  const tomorrowStr = addDays(todayStr, 1);
  const yesterdayStr = addDays(todayStr, -1);

  if (dateStr === todayStr) return 'Today';
  if (dateStr === tomorrowStr) return 'Tomorrow';
  if (dateStr === yesterdayStr) return 'Yesterday';

  const dt = parseLocalDateString(dateStr);
  const diffDays = Math.round((dt - parseLocalDateString(todayStr)) / 86400000);
  const sameYear = dt.getFullYear() === now.getFullYear();

  if (diffDays > 1 && diffDays < 7) {
    return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

function to24h(hour, minute, meridiem) {
  let h = hour;
  if (meridiem) {
    const m = meridiem.toLowerCase();
    if (m === 'pm' && h < 12) h += 12;
    if (m === 'am' && h === 12) h = 0;
  }
  if (h < 0 || h > 23 || minute < 0 || minute > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function removeSpan(text, start, end) {
  return `${text.slice(0, start)} ${text.slice(end)}`;
}

/**
 * Extracts priority from input text.
 * Supports: ", high", "high priority", "!high", "#high", "p1", "urgent", "asap", "!!!"
 * @param {string} text
 * @returns {{ priority: 'high'|'medium'|'low', priorityExplicit: boolean, rest: string }}
 */
function extractPriority(text) {
  const patterns = [
    // Explicit priority suffix after comma/dash/semicolon or hash/bang or "X priority"
    { regex: /(?:^|[\s,;(-])(?:!high|#high|\bp1\b|\bhigh\s+priority\b|\burgent\b|\basap\b|\bcritical\b|!!!)(?=$|[\s,;)!.-])/i, level: 'high' },
    { regex: /(?:^|[\s,;(-])(?:!med(?:ium)?|#med(?:ium)?|\bp2\b|\bmed(?:ium)?\s+priority\b|!!)(?=$|[\s,;)!.-])/i, level: 'medium' },
    { regex: /(?:^|[\s,;(-])(?:!low|#low|\bp3\b|\blow\s+priority\b)(?=$|[\s,;)!.-])/i, level: 'low' },
    // Trailing bare priority word after delimiter or at end: ", high", "- med", " high"
    { regex: /(?:,\s*|\s+-\s*|\s+)(high|medium|med|low)\s*$/i, level: null },
  ];

  for (const { regex, level } of patterns) {
    const match = regex.exec(text);
    if (match) {
      let resolved = level;
      if (!resolved && match[1]) {
        const token = match[1].toLowerCase();
        resolved = token === 'med' ? 'medium' : token;
      }
      const rest = removeSpan(text, match.index, match.index + match[0].length);
      return { priority: resolved, priorityExplicit: true, rest };
    }
  }

  return { priority: 'medium', priorityExplicit: false, rest: text };
}

/**
 * Extracts time of day (HH:MM) and optional part-of-day hints.
 * @param {string} text
 * @returns {{ dueTime: string|null, partOfDayTime: string|null, rest: string }}
 */
function extractTime(text) {
  // 1. Explicit am/pm time: "at 4pm", "4:30 pm", "12am"
  const ampmRegex = /(?:\b(?:at|by|around|before|@)\s+)?\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)\b/i;
  let match = ampmRegex.exec(text);
  if (match) {
    const dueTime = to24h(Number(match[1]), Number(match[2] || 0), match[3]);
    if (dueTime) {
      return {
        dueTime,
        partOfDayTime: null,
        rest: removeSpan(text, match.index, match.index + match[0].length),
      };
    }
  }

  // 2. Explicit 24h HH:MM time: "at 16:00", "09:30"
  const hhmmRegex = /(?:\b(?:at|by|around|before|@)\s+)?\b([01]?\d|2[0-3]):([0-5]\d)\b/i;
  match = hhmmRegex.exec(text);
  if (match) {
    const dueTime = to24h(Number(match[1]), Number(match[2]), null);
    if (dueTime) {
      return {
        dueTime,
        partOfDayTime: null,
        rest: removeSpan(text, match.index, match.index + match[0].length),
      };
    }
  }

  // 3. "at <hour>" without am/pm: e.g. "at 4" -> infer 16:00 if 1-7, else 24h/morning? Usually 1-7pm if bare "at 4", 8-11am
  const atHourRegex = /\b(?:at|@)\s+(1[0-9]|2[0-3]|[1-9])\b/i;
  match = atHourRegex.exec(text);
  if (match) {
    let h = Number(match[1]);
    if (h >= 1 && h <= 7) h += 12; // "at 4" -> 4pm
    const dueTime = to24h(h, 0, null);
    if (dueTime) {
      return {
        dueTime,
        partOfDayTime: null,
        rest: removeSpan(text, match.index, match.index + match[0].length),
      };
    }
  }

  // 4. Named times: noon, midnight
  const namedRegex = /(?:\b(?:at|by)\s+)?\b(noon|midday|midnight)\b/i;
  match = namedRegex.exec(text);
  if (match) {
    const word = match[1].toLowerCase();
    const dueTime = word === 'midnight' ? '23:59' : '12:00';
    return {
      dueTime,
      partOfDayTime: null,
      rest: removeSpan(text, match.index, match.index + match[0].length),
    };
  }

  // 5. Part-of-day hints (used as fallback if no explicit time): morning, afternoon, evening, night
  const partRegex = /\b(?:in\s+the\s+)?(morning|afternoon|evening)\b/i;
  match = partRegex.exec(text);
  if (match) {
    const word = match[1].toLowerCase();
    const map = { morning: '09:00', afternoon: '14:00', evening: '18:00' };
    return {
      dueTime: null,
      partOfDayTime: map[word],
      rest: removeSpan(text, match.index, match.index + match[0].length),
    };
  }

  return { dueTime: null, partOfDayTime: null, rest: text };
}

/**
 * Extracts date (YYYY-MM-DD) and optional relative time (for "in 2 hours" / "tonight").
 * @param {string} text
 * @param {Date} now
 * @param {string|null} parsedTime
 * @returns {{ dueDate: string|null, impliedTime: string|null, rest: string }}
 */
function extractDate(text, now, parsedTime) {
  const todayStr = toLocalDateString(now);

  // 1. Relative hours / minutes: "in 2 hours", "in 30 mins"
  const relTimeRegex = /\bin\s+(\d+)\s+(hours?|hrs?|minutes?|mins?)\b/i;
  let match = relTimeRegex.exec(text);
  if (match) {
    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();
    const target = new Date(now.getTime());
    if (unit.startsWith('h')) {
      target.setHours(target.getHours() + amount);
    } else {
      target.setMinutes(target.getMinutes() + amount);
    }
    return {
      dueDate: toLocalDateString(target),
      impliedTime: `${String(target.getHours()).padStart(2, '0')}:${String(target.getMinutes()).padStart(2, '0')}`,
      rest: removeSpan(text, match.index, match.index + match[0].length),
    };
  }

  // 2. Relative days / weeks: "in 3 days", "in 1 week"
  const relDayRegex = /\bin\s+(\d+)\s+(days?|weeks?|wks?)\b/i;
  match = relDayRegex.exec(text);
  if (match) {
    const amount = Number(match[1]);
    const mult = match[2].toLowerCase().startsWith('w') ? 7 : 1;
    return {
      dueDate: addDays(todayStr, amount * mult),
      impliedTime: null,
      rest: removeSpan(text, match.index, match.index + match[0].length),
    };
  }

  // 3. Explicit ISO date: YYYY-MM-DD
  const isoRegex = /(?:\b(?:on|by|due|for)\s+)?\b(20\d{2})-(0?[1-9]|1[0-2])-(0?[1-9]|[12]\d|3[01])\b/i;
  match = isoRegex.exec(text);
  if (match) {
    const dt = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return {
      dueDate: toLocalDateString(dt),
      impliedTime: null,
      rest: removeSpan(text, match.index, match.index + match[0].length),
    };
  }

  // 4. Month name + day ("Dec 15", "December 15th") or day + month name ("15 Dec")
  const monthNames = Object.keys(MONTHS).join('|');
  const mdyRegex = new RegExp(`(?:\\b(?:on|by|due|for)\\s+)?\\b(${monthNames})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(20\\d{2}))?\\b`, 'i');
  match = mdyRegex.exec(text);
  if (match) {
    const month = MONTHS[match[1].toLowerCase()];
    const day = Number(match[2]);
    let year = match[3] ? Number(match[3]) : now.getFullYear();
    let candidate = new Date(year, month, day);
    if (!match[3] && toLocalDateString(candidate) < todayStr) {
      candidate = new Date(year + 1, month, day);
    }
    if (candidate.getMonth() === month && candidate.getDate() === day) {
      return {
        dueDate: toLocalDateString(candidate),
        impliedTime: null,
        rest: removeSpan(text, match.index, match.index + match[0].length),
      };
    }
  }

  const dmyRegex = new RegExp(`(?:\\b(?:on|by|due|for)\\s+)?\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthNames})(?:,?\\s*(20\\d{2}))?\\b`, 'i');
  match = dmyRegex.exec(text);
  if (match) {
    const day = Number(match[1]);
    const month = MONTHS[match[2].toLowerCase()];
    const year = match[3] ? Number(match[3]) : now.getFullYear();
    let candidate = new Date(year, month, day);
    if (!match[3] && toLocalDateString(candidate) < todayStr) {
      candidate = new Date(year + 1, month, day);
    }
    if (candidate.getMonth() === month && candidate.getDate() === day) {
      return {
        dueDate: toLocalDateString(candidate),
        impliedTime: null,
        rest: removeSpan(text, match.index, match.index + match[0].length),
      };
    }
  }

  // 5. Numeric MM/DD or MM/DD/YYYY (avoid matching fractions like 1/2 unless clearly a date? Wait: 12/15)
  const slashRegex = /(?:\b(?:on|by|due|for)\s+)?\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])(?:\/(20\d{2}|\d{2}))?\b/i;
  match = slashRegex.exec(text);
  if (match) {
    const month = Number(match[1]) - 1;
    const day = Number(match[2]);
    let year = now.getFullYear();
    if (match[3]) {
      year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
    }
    let candidate = new Date(year, month, day);
    if (!match[3] && toLocalDateString(candidate) < todayStr) {
      candidate = new Date(year + 1, month, day);
    }
    if (candidate.getMonth() === month && candidate.getDate() === day) {
      return {
        dueDate: toLocalDateString(candidate),
        impliedTime: null,
        rest: removeSpan(text, match.index, match.index + match[0].length),
      };
    }
  }

  // 6. Keywords: tonight, today, tomorrow, next week
  const tonightRegex = /\btonight\b/i;
  match = tonightRegex.exec(text);
  if (match) {
    return {
      dueDate: todayStr,
      impliedTime: '20:00',
      rest: removeSpan(text, match.index, match.index + match[0].length),
    };
  }

  const todayRegex = /(?:\b(?:for|by|due)\s+)?\b(?:today|tod)\b/i;
  match = todayRegex.exec(text);
  if (match) {
    return {
      dueDate: todayStr,
      impliedTime: null,
      rest: removeSpan(text, match.index, match.index + match[0].length),
    };
  }

  const tomorrowRegex = /(?:\b(?:for|by|due|on)\s+)?\b(?:tomorrow|tmrw|tmr)\b/i;
  match = tomorrowRegex.exec(text);
  if (match) {
    return {
      dueDate: addDays(todayStr, 1),
      impliedTime: null,
      rest: removeSpan(text, match.index, match.index + match[0].length),
    };
  }

  // 7. Weekday names: "(this|next|on|by) Friday"
  const weekdayKeys = Object.keys(WEEKDAYS).join('|');
  const weekdayRegex = new RegExp(`(?:\\b(?:on|by|due|for)\\s+)?\\b(?:(this|next)\\s+)?(${weekdayKeys})\\b`, 'i');
  match = weekdayRegex.exec(text);
  if (match) {
    const qualifier = match[1] ? match[1].toLowerCase() : null;
    const targetDay = WEEKDAYS[match[2].toLowerCase()];
    const currentDay = now.getDay();
    let offset = (targetDay - currentDay + 7) % 7;

    if (qualifier === 'next') {
      offset = offset === 0 ? 7 : offset + 7;
    } else if (offset === 0 && qualifier !== 'this') {
      // Bare same-weekday: today if explicit future time was provided, otherwise next week
      if (parsedTime) {
        const [hh, mm] = parsedTime.split(':').map(Number);
        const nowMins = now.getHours() * 60 + now.getMinutes();
        const taskMins = hh * 60 + mm;
        if (taskMins <= nowMins) offset = 7;
      } else {
        offset = 7;
      }
    }

    return {
      dueDate: addDays(todayStr, offset),
      impliedTime: null,
      rest: removeSpan(text, match.index, match.index + match[0].length),
    };
  }

  // 8. "next week" (Monday of next week)
  const nextWeekRegex = /\bnext\s+week\b/i;
  match = nextWeekRegex.exec(text);
  if (match) {
    const daysUntilMonday = ((1 - now.getDay() + 7) % 7) || 7;
    return {
      dueDate: addDays(todayStr, daysUntilMonday),
      impliedTime: null,
      rest: removeSpan(text, match.index, match.index + match[0].length),
    };
  }

  return { dueDate: null, impliedTime: null, rest: text };
}

function cleanTitle(rawTitle, originalInput) {
  let title = rawTitle
    .replace(/\s+/g, ' ')
    .replace(/[\s,;-]+$/g, '')
    .replace(/^[\s,;-]+/g, '')
    // Remove dangling trailing prepositions left after removing date/time
    .replace(/\b(?:at|on|by|for|due|in)\s*$/i, '')
    .replace(/[\s,;-]+$/g, '')
    .trim();

  if (!title) {
    return originalInput.trim();
  }
  return title;
}

/**
 * Parses a plain-English task string into structured fields.
 * @param {string} input
 * @param {Date} [now]
 * @returns {{
 *   title: string,
 *   rawText: string,
 *   dueDate: string|null,
 *   dueTime: string|null,
 *   priority: 'high'|'medium'|'low',
 *   priorityExplicit: boolean
 * }}
 */
export function parseTaskInput(input, now = new Date()) {
  const rawText = String(input || '').trim();
  if (!rawText) {
    return {
      title: '',
      rawText: '',
      dueDate: null,
      dueTime: null,
      priority: 'medium',
      priorityExplicit: false,
    };
  }

  // Step 1: Extract priority first so trailing ", high" does not interfere with time/date
  const prioResult = extractPriority(rawText);

  // Step 2: Extract time
  const timeResult = extractTime(prioResult.rest);

  // Step 3: Extract date (knows parsed time for same-weekday disambiguation)
  const dateResult = extractDate(timeResult.rest, now, timeResult.dueTime);

  const dueTime = timeResult.dueTime || dateResult.impliedTime || timeResult.partOfDayTime || null;
  let dueDate = dateResult.dueDate;

  // If user gave a time (e.g., "call mom 6pm") without a date, assign today (or tomorrow if time already passed)
  if (!dueDate && dueTime) {
    const [hh, mm] = dueTime.split(':').map(Number);
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const taskMins = hh * 60 + mm;
    const todayStr = toLocalDateString(now);
    dueDate = taskMins > nowMins ? todayStr : addDays(todayStr, 1);
  }

  const title = cleanTitle(dateResult.rest, rawText);

  return {
    title,
    rawText,
    dueDate,
    dueTime,
    priority: prioResult.priority,
    priorityExplicit: prioResult.priorityExplicit,
  };
}
