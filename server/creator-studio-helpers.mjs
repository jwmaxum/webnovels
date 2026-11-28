// Stage 42 pure JS helpers: omnibus chapter splitting and recurring schedule slot generation.
// Cloudflare Workers compatible (no node:* imports).

const HEADING_RE = /^(?:#{1,3}\s*)?(?:제\s*\d{1,4}\s*(?:화|장|편|부|회)(?:\s*[:.\-·]?\s*.*)?|\d{1,4}\s*화(?:\s*[:.\-·]?\s*.*)?|프롤로그(?:\s*[:.\-·].*)?|에필로그(?:\s*[:.\-·].*)?|외전(?:\s*\d+)?(?:\s*[:.\-·].*)?|작가의\s*말.*|(?:Chapter|Episode|Prologue|Epilogue)\s+\d{0,4}(?:[:.\-·\s].*)?)$/i;
const SEPARATOR_RE = /^\s*(?:\*{3,}|-{3,}|={3,}|~{3,}|◆{2,})\s*$/;

function cleanTitle(raw, fallbackIndex) {
  const s = String(raw || '').replace(/^#{1,3}\s*/, '').trim().slice(0, 200);
  return s || `${fallbackIndex}화`;
}

function splitByHeadings(lines) {
  const chapters = [];
  let current = null;
  const preface = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed && trimmed.length <= 120 && HEADING_RE.test(trimmed)) {
      if (current) chapters.push(current);
      current = { title: cleanTitle(trimmed, chapters.length + 1), bodyLines: [] };
    } else if (current) {
      current.bodyLines.push(line);
    } else if (trimmed) {
      preface.push(line);
    }
  }
  if (current) chapters.push(current);
  if (chapters.length && preface.length) {
    chapters.unshift({ title: '프롤로그', bodyLines: preface });
  }
  return chapters
    .map((ch, idx) => {
      const content = ch.bodyLines.join('\n').trim();
      return content ? { index: idx + 1, title: ch.title, content, charCount: content.length } : null;
    })
    .filter(Boolean);
}

function splitBySeparators(lines) {
  const sections = [[]];
  for (const line of lines) {
    if (SEPARATOR_RE.test(line)) {
      if (sections[sections.length - 1].some(l => l.trim())) sections.push([]);
    } else {
      sections[sections.length - 1].push(line);
    }
  }
  return sections
    .map(sec => sec.join('\n').trim())
    .filter(Boolean)
    .map((text, idx) => {
      const secLines = text.split('\n');
      const first = secLines[0]?.trim() || '';
      const useFirstAsTitle = secLines.length > 1 && first.length > 0 && first.length <= 80 && HEADING_RE.test(first);
      const title = useFirstAsTitle ? cleanTitle(first, idx + 1) : `${idx + 1}화`;
      const content = (useFirstAsTitle ? secLines.slice(1).join('\n') : text).trim() || text;
      return { index: idx + 1, title, content, charCount: content.length };
    });
}

function splitByLength(normalizedText, targetChars = 4500) {
  const target = Math.max(500, Math.min(50000, Math.floor(Number(targetChars) || 4500)));
  const paras = normalizedText.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  const chunks = [];
  let buf = [];
  let len = 0;

  for (const p of paras) {
    if (len > 0 && len + p.length + 2 > target) {
      chunks.push(buf.join('\n\n'));
      buf = [p];
      len = p.length;
    } else {
      buf.push(p);
      len += (buf.length > 1 ? 2 : 0) + p.length;
    }
  }
  if (buf.length) chunks.push(buf.join('\n\n'));
  return chunks.map((content, idx) => ({
    index: idx + 1,
    title: `${idx + 1}화`,
    content,
    charCount: content.length
  }));
}

export function splitOmnibusManuscript(text, { mode = 'auto', targetChars = 4500, maxChapters = 50 } = {}) {
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) {
    const err = new Error('OMNIBUS_SPLIT_EMPTY');
    err.code = 'OMNIBUS_SPLIT_EMPTY';
    throw err;
  }
  if (!['auto', 'heading', 'separator', 'length'].includes(mode)) {
    const err = new Error('INVALID_OMNIBUS_MODE');
    err.code = 'INVALID_OMNIBUS_MODE';
    throw err;
  }
  const lines = normalized.split('\n');
  let modeUsed = mode;
  let chapters = [];

  if (mode === 'heading') {
    chapters = splitByHeadings(lines);
  } else if (mode === 'separator') {
    chapters = splitBySeparators(lines);
  } else if (mode === 'length') {
    chapters = splitByLength(normalized, targetChars);
  } else {
    const byHead = splitByHeadings(lines);
    if (byHead.length >= 2) {
      modeUsed = 'heading';
      chapters = byHead;
    } else {
      const bySep = splitBySeparators(lines);
      if (bySep.length >= 2) {
        modeUsed = 'separator';
        chapters = bySep;
      } else {
        modeUsed = 'length';
        chapters = splitByLength(normalized, targetChars);
      }
    }
  }

  if (!chapters.length) {
    chapters = [{ index: 1, title: '1화', content: normalized, charCount: normalized.length }];
  }
  const cap = Math.max(1, Math.min(100, Math.floor(Number(maxChapters) || 50)));
  const truncated = chapters.length > cap;
  const trimmed = chapters.slice(0, cap).map((ch, idx) => ({ ...ch, index: idx + 1 }));
  return {
    modeUsed,
    totalChars: normalized.length,
    truncated,
    chapters: trimmed
  };
}

export function computeNextRecurringSlots(schedule, bookedDueAts = [], { nowMs = Date.now(), count = 5 } = {}) {
  if (!schedule || schedule.enabled !== true || !Array.isArray(schedule.weekdays) || !schedule.weekdays.length) {
    return [];
  }
  const hmMatch = String(schedule.publishTimeHm || '').match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!hmMatch) return [];
  const targetHour = Number(hmMatch[1]);
  const targetMin = Number(hmMatch[2]);
  const tz = schedule.displayTimezone === 'UTC' ? 'UTC' : 'Asia/Seoul';
  const offsetMs = tz === 'Asia/Seoul' ? 9 * 3600000 : 0;
  const weekdaySet = new Set(schedule.weekdays.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6));
  if (!weekdaySet.size) return [];

  const bookedMs = (Array.isArray(bookedDueAts) ? bookedDueAts : [])
    .map(v => Date.parse(v))
    .filter(Number.isFinite);
  const minMs = nowMs + 5 * 60000;
  const maxMs = nowMs + 365 * 86400000;
  const limit = Math.max(1, Math.min(20, Math.floor(Number(count) || 5)));

  const localNow = new Date(nowMs + offsetMs);
  const startUtcMidnight = Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate());
  const slots = [];

  for (let dayOffset = 0; dayOffset <= 366 && slots.length < limit; dayOffset++) {
    const dayDate = new Date(startUtcMidnight + dayOffset * 86400000);
    const weekday = dayDate.getUTCDay();
    if (!weekdaySet.has(weekday)) continue;
    const candidateMs = dayDate.getTime() + (targetHour * 60 + targetMin) * 60000 - offsetMs;
    if (candidateMs <= minMs || candidateMs > maxMs) continue;
    if (bookedMs.some(b => Math.abs(b - candidateMs) < 60000)) continue;
    slots.push(new Date(candidateMs).toISOString());
  }
  return slots;
}
