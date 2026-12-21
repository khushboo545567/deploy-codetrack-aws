'use strict';

/**
 * Contest core for CodeTrack: credentials, sessions, contest clock, persistence,
 * anti-cheat event log, leaderboard and plagiarism detection.
 *
 * Everything is stored in JSON files under the data directory (default ./data,
 * override with CODETRACK_DATA_DIR). Zero npm dependencies.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { getProblemMeta, getPublicProblems } = require('./problems');

// ---------------------------------------------------------------------------
// Hardcoded credentials (edit here to rotate codes or the organizer password)
// ---------------------------------------------------------------------------

const ADMIN_EMAIL = 'hp15spraveen@gmail.com';
const ADMIN_PASSWORD = 'CT-Finals#9xK4pR2v';

const CONTESTANT_DEFS = [
  { id: '1', name: 'Finalist 1', code: 'CT-7F6B-274B' },
  { id: '2', name: 'Finalist 2', code: 'CT-M95G-2ZR7' },
  { id: '3', name: 'Finalist 3', code: 'CT-EN32-EVEX' },
  { id: '4', name: 'Finalist 4', code: 'CT-ZRCG-V3KH' },
  { id: '5', name: 'Finalist 5', code: 'CT-BWEK-BFDA' },
  { id: '6', name: 'Finalist 6', code: 'CT-YQY4-NN7Q' },
  { id: '7', name: 'Finalist 7', code: 'CT-KGTE-Z9DB' },
  { id: '8', name: 'Finalist 8', code: 'CT-XHEH-Q5P2' },
  { id: '9', name: 'Finalist 9', code: 'CT-JSA3-ZD6Q' },
  { id: '10', name: 'Finalist 10', code: 'CT-H8UE-AV2K' },
];

const CONTESTANT_BY_NORMALIZED = new Map(
  CONTESTANT_DEFS.map((def) => [normalizeCode(def.code), def])
);

const SESSION_COOKIE = 'ct_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_EVENTS = 4000;
const MAX_SUBMISSION_CODE = 100 * 1024;
const CLIENT_EVENT_TYPES = new Set([
  'paste',
  'copy',
  'cut',
  'context_menu',
  'drag_drop',
  'tab_switch',
  'window_blur',
  'fullscreen_exit',
  'multi_tab',
  'devtools_shortcut',
  'screenshot_attempt',
]);
const SIMILARITY_THRESHOLD = 0.85;
const MIN_PLAGIARISM_TOKENS = 30;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fail(statusCode, message, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

function normalizeCode(code) {
  return String(code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function safeStringEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function defaultSettings() {
  return {
    requireFullscreen: true,
    blockPaste: true,
    singleDevice: true,
  };
}

function defaultContestantRecord(def) {
  return {
    id: def.id,
    name: def.name,
    code: def.code,
    blocked: false,
    sessionHash: null,
    firstLoginAt: null,
    lastSeenAt: null,
    lastIp: null,
    lastUserAgent: null,
    loginCount: 0,
  };
}

function defaultState() {
  const contestants = {};
  for (const def of CONTESTANT_DEFS) contestants[def.id] = defaultContestantRecord(def);
  return {
    version: 1,
    contest: {
      title: 'CodeTrack Finals',
      state: 'idle', // idle | running | ended
      startAt: null,
      startedAt: null,
      endsAt: null,
      endedAt: null,
      durationMinutes: 90,
      settings: defaultSettings(),
    },
    contestants,
    submissions: [],
    events: [],
    alerts: [],
    nextSubmissionId: 1,
    nextEventId: 1,
    nextAlertId: 1,
  };
}

function normalizeState(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;

  const rawContest = raw.contest && typeof raw.contest === 'object' ? raw.contest : {};
  const contest = base.contest;
  if (typeof rawContest.title === 'string' && rawContest.title.trim()) contest.title = rawContest.title.trim().slice(0, 120);
  if (['idle', 'running', 'ended'].includes(rawContest.state)) contest.state = rawContest.state;
  for (const key of ['startAt', 'startedAt', 'endsAt', 'endedAt']) {
    if (typeof rawContest[key] === 'number' && Number.isFinite(rawContest[key])) contest[key] = rawContest[key];
  }
  if (Number.isInteger(rawContest.durationMinutes) && rawContest.durationMinutes >= 1 && rawContest.durationMinutes <= 1440) {
    contest.durationMinutes = rawContest.durationMinutes;
  }
  if (rawContest.settings && typeof rawContest.settings === 'object') {
    for (const key of Object.keys(contest.settings)) {
      if (typeof rawContest.settings[key] === 'boolean') contest.settings[key] = rawContest.settings[key];
    }
  }

  if (raw.contestants && typeof raw.contestants === 'object') {
    for (const def of CONTESTANT_DEFS) {
      const stored = raw.contestants[def.id];
      if (!stored || typeof stored !== 'object') continue;
      const rec = base.contestants[def.id];
      if (typeof stored.blocked === 'boolean') rec.blocked = stored.blocked;
      if (typeof stored.sessionHash === 'string') rec.sessionHash = stored.sessionHash;
      for (const key of ['firstLoginAt', 'lastSeenAt']) {
        if (typeof stored[key] === 'number' && Number.isFinite(stored[key])) rec[key] = stored[key];
      }
      if (typeof stored.lastIp === 'string') rec.lastIp = stored.lastIp;
      if (typeof stored.lastUserAgent === 'string') rec.lastUserAgent = stored.lastUserAgent;
      if (Number.isInteger(stored.loginCount) && stored.loginCount >= 0) rec.loginCount = stored.loginCount;
    }
  }

  if (Array.isArray(raw.submissions)) {
    for (const sub of raw.submissions) {
      if (
        sub &&
        typeof sub === 'object' &&
        typeof sub.id === 'number' &&
        typeof sub.contestantId === 'string' &&
        typeof sub.problemId === 'string' &&
        typeof sub.language === 'string' &&
        typeof sub.mode === 'string' &&
        typeof sub.verdict === 'string' &&
        typeof sub.submittedAt === 'number'
      ) {
        base.submissions.push({
          ...sub,
          code: typeof sub.code === 'string' ? sub.code.slice(0, MAX_SUBMISSION_CODE) : '',
        });
      }
    }
  }
  if (Array.isArray(raw.events)) {
    for (const ev of raw.events) {
      if (
        ev &&
        typeof ev === 'object' &&
        typeof ev.id === 'number' &&
        typeof ev.type === 'string' &&
        typeof ev.at === 'number'
      ) {
        base.events.push({
          id: ev.id,
          contestantId: typeof ev.contestantId === 'string' ? ev.contestantId : null,
          actor: typeof ev.actor === 'string' ? ev.actor : 'contestant',
          type: ev.type.slice(0, 60),
          detail: typeof ev.detail === 'string' ? ev.detail.slice(0, 300) : '',
          at: ev.at,
          ip: typeof ev.ip === 'string' ? ev.ip : null,
          userAgent: typeof ev.userAgent === 'string' ? ev.userAgent.slice(0, 300) : null,
        });
      }
    }
  }
  if (Array.isArray(raw.alerts)) {
    for (const alert of raw.alerts) {
      if (
        alert &&
        typeof alert === 'object' &&
        typeof alert.id === 'number' &&
        Array.isArray(alert.contestantIds) &&
        alert.contestantIds.length === 2
      ) {
        base.alerts.push(alert);
      }
    }
  }
  const maxId = (list) => list.reduce((max, item) => Math.max(max, item.id), 0);
  base.nextSubmissionId = Math.max(
    Number.isInteger(raw.nextSubmissionId) ? raw.nextSubmissionId : 1,
    maxId(base.submissions) + 1
  );
  base.nextEventId = Math.max(Number.isInteger(raw.nextEventId) ? raw.nextEventId : 1, maxId(base.events) + 1);
  base.nextAlertId = Math.max(Number.isInteger(raw.nextAlertId) ? raw.nextAlertId : 1, maxId(base.alerts) + 1);
  base.submissions.sort((a, b) => a.id - b.id);
  base.events.sort((a, b) => a.id - b.id);
  if (base.events.length > MAX_EVENTS) base.events.splice(0, base.events.length - MAX_EVENTS);
  return base;
}

function writeJsonAtomic(filePath, data) {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

function createStore(options = {}) {
  const dataDir =
    options.dataDir || process.env.CODETRACK_DATA_DIR || path.join(__dirname, 'data');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  const stateFile = path.join(dataDir, 'state.json');
  const sessionsFile = path.join(dataDir, 'sessions.json');

  let rawState = null;
  try {
    if (fs.existsSync(stateFile)) rawState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  } catch (err) {
    console.warn(`[codetrack] Could not read ${stateFile}; starting with fresh contest state: ${err.message}`);
  }

  let rawSessions = {};
  try {
    if (fs.existsSync(sessionsFile)) {
      const parsed = JSON.parse(fs.readFileSync(sessionsFile, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.sessions && typeof parsed.sessions === 'object') {
        rawSessions = parsed.sessions;
      }
    }
  } catch (err) {
    console.warn(`[codetrack] Could not read ${sessionsFile}; starting with no sessions: ${err.message}`);
  }

  const now = Date.now();
  const sessions = {};
  for (const [hash, session] of Object.entries(rawSessions)) {
    if (
      session &&
      typeof session === 'object' &&
      (session.role === 'contestant' || session.role === 'admin') &&
      typeof session.expiresAt === 'number' &&
      session.expiresAt > now
    ) {
      sessions[hash] = session;
    }
  }

  const store = {
    dataDir,
    stateFile,
    sessionsFile,
    state: normalizeState(rawState),
    sessions,
  };

  // Drop contestant session pointers that no longer have a live session.
  for (const c of Object.values(store.state.contestants)) {
    if (c.sessionHash && !store.sessions[c.sessionHash]) c.sessionHash = null;
  }
  saveState(store);
  saveSessions(store);
  refreshContest(store);
  return store;
}

function saveState(store) {
  writeJsonAtomic(store.stateFile, store.state);
}

function saveSessions(store) {
  writeJsonAtomic(store.sessionsFile, { version: 1, sessions: store.sessions });
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

function createSession(store, { role, contestantId = null, ip = null, userAgent = null, now = Date.now() }) {
  const token = crypto.randomBytes(32).toString('hex');
  const hash = hashToken(token);
  const session = {
    role,
    contestantId,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: now + SESSION_TTL_MS,
    ip,
    userAgent: userAgent ? userAgent.slice(0, 300) : null,
  };
  if (contestantId !== null) session.contestantId = String(contestantId);
  store.sessions[hash] = session;
  return { token, hash, session };
}

function getSession(store, token, now = Date.now()) {
  if (!token || typeof token !== 'string') return null;
  const hash = hashToken(token);
  const session = store.sessions[hash];
  if (!session) return null;
  if (session.expiresAt <= now) {
    delete store.sessions[hash];
    const c = session.role === 'contestant' ? store.state.contestants[session.contestantId] : null;
    if (c && c.sessionHash === hash) {
      c.sessionHash = null;
      saveState(store);
    }
    saveSessions(store);
    return null;
  }
  return { hash, ...session };
}

function touchSession(store, session, now = Date.now()) {
  const live = store.sessions[session.hash];
  if (live) live.lastSeenAt = now;
  if (session.role === 'contestant') {
    const c = store.state.contestants[session.contestantId];
    if (c && c.sessionHash === session.hash) c.lastSeenAt = now;
  }
}

function destroySessionByHash(store, hash) {
  if (!hash) return false;
  const session = store.sessions[hash];
  if (!session) return false;
  delete store.sessions[hash];
  if (session.role === 'contestant') {
    const c = store.state.contestants[session.contestantId];
    if (c && c.sessionHash === hash) {
      c.sessionHash = null;
      saveState(store);
    }
  }
  saveSessions(store);
  return true;
}

function destroySessionByToken(store, token) {
  if (!token) return false;
  return destroySessionByHash(store, hashToken(token));
}

function loginContestant(store, { code, ip = null, userAgent = null, existingToken = null, now = Date.now() }) {
  const def = CONTESTANT_BY_NORMALIZED.get(normalizeCode(code));
  if (!def) throw fail(401, 'Invalid access code. Check the code and try again.', 'invalid_code');

  const contestant = store.state.contestants[def.id];

  if (existingToken) {
    const existing = getSession(store, existingToken, now);
    if (existing && existing.role === 'contestant') {
      if (existing.contestantId === def.id) {
        if (contestant.blocked) throw fail(403, 'This access code has been locked by the organizer.', 'blocked');
        touchSession(store, existing, now);
        return { token: null, contestant, reused: true };
      }
      // Signing in with a different code on the same browser replaces the old session.
      destroySessionByHash(store, existing.hash);
    }
  }

  if (contestant.blocked) throw fail(403, 'This access code has been locked by the organizer.', 'blocked');

  const current = contestant.sessionHash ? store.sessions[contestant.sessionHash] : null;
  if (current && current.expiresAt > now) {
    if (store.state.contest.settings.singleDevice) {
      throw fail(
        409,
        'This access code is already signed in on another device. Ask the organizer to reset your session.',
        'already_signed_in'
      );
    }
    delete store.sessions[contestant.sessionHash];
    addEvent(store, {
      contestantId: contestant.id,
      actor: 'system',
      type: 'session_replaced',
      detail: 'A new sign-in replaced the previous session.',
      ip,
      userAgent,
      at: now,
      save: false,
    });
  }

  const { token, hash } = createSession(store, {
    role: 'contestant',
    contestantId: contestant.id,
    ip,
    userAgent,
    now,
  });
  contestant.sessionHash = hash;
  contestant.loginCount += 1;
  contestant.firstLoginAt = contestant.firstLoginAt || now;
  contestant.lastSeenAt = now;
  contestant.lastIp = ip;
  contestant.lastUserAgent = userAgent ? userAgent.slice(0, 300) : null;
  saveState(store);
  saveSessions(store);
  return { token, contestant, reused: false };
}

function loginAdmin(store, { email, password, ip = null, userAgent = null, now = Date.now() }) {
  const emailOk = typeof email === 'string' && email.trim().toLowerCase() === ADMIN_EMAIL;
  const passOk = typeof password === 'string' && safeStringEqual(password, ADMIN_PASSWORD);
  if (!emailOk || !passOk) throw fail(401, 'Invalid email or password.', 'invalid_credentials');
  const { token } = createSession(store, { role: 'admin', ip, userAgent, now });
  saveSessions(store);
  return { token, email: ADMIN_EMAIL };
}

function logout(store, token) {
  return destroySessionByToken(store, token);
}

// ---------------------------------------------------------------------------
// Contest clock
// ---------------------------------------------------------------------------

function getContestInfo(store, now = Date.now()) {
  const c = store.state.contest;
  const phase = c.state === 'idle' ? (c.startAt != null ? 'scheduled' : 'idle') : c.state;
  let remainingMs = 0;
  if (phase === 'running') remainingMs = Math.max(0, c.endsAt - now);
  else if (phase === 'scheduled') remainingMs = Math.max(0, c.startAt - now);
  return {
    title: c.title,
    phase,
    startAt: c.startAt,
    startedAt: c.startedAt,
    endsAt: c.endsAt,
    endedAt: c.endedAt,
    durationMinutes: c.durationMinutes,
    remainingMs,
    settings: { ...c.settings },
    serverNow: now,
  };
}

function refreshContest(store, now = Date.now()) {
  const c = store.state.contest;
  let changed = false;

  if (c.state === 'idle' && c.startAt != null && now >= c.startAt) {
    c.state = 'running';
    c.startedAt = c.startAt;
    c.endsAt = c.startAt + c.durationMinutes * 60 * 1000;
    c.endedAt = null;
    addEvent(store, {
      actor: 'system',
      type: 'contest_start',
      detail: `Contest started automatically at the scheduled time (${new Date(c.startedAt).toISOString()}).`,
      at: now,
      save: false,
    });
    changed = true;
  }
  if (c.state === 'running' && c.endsAt != null && now >= c.endsAt) {
    c.state = 'ended';
    c.endedAt = c.endsAt;
    addEvent(store, {
      actor: 'system',
      type: 'contest_end',
      detail: 'Contest ended automatically: time limit reached.',
      at: c.endedAt,
      save: false,
    });
    changed = true;
  }
  if (changed) saveState(store);
  return getContestInfo(store, now);
}

function parseStartAt(value) {
  let ms = null;
  if (typeof value === 'number') ms = value;
  else if (typeof value === 'string' && value.trim()) ms = Date.parse(value);
  if (ms === null || !Number.isFinite(ms) || ms <= 0) {
    throw fail(400, 'startAt must be a valid ISO date/time or millisecond timestamp.', 'invalid_start');
  }
  return Math.round(ms);
}

function parseDurationMinutes(value, fieldName = 'durationMinutes') {
  const num = Number(value);
  if (!Number.isInteger(num) || num < 1 || num > 1440) {
    throw fail(400, `${fieldName} must be an integer between 1 and 1440.`, 'invalid_duration');
  }
  return num;
}

function scheduleContest(store, { startAt, durationMinutes }, now = Date.now()) {
  refreshContest(store, now);
  const c = store.state.contest;
  if (c.state === 'running') {
    throw fail(409, 'End the running contest before changing the schedule.', 'contest_running');
  }
  const start = parseStartAt(startAt);
  const duration = durationMinutes === undefined ? c.durationMinutes : parseDurationMinutes(durationMinutes);
  c.state = 'idle';
  c.startAt = start;
  c.startedAt = null;
  c.endsAt = null;
  c.endedAt = null;
  c.durationMinutes = duration;
  addEvent(store, {
    actor: 'admin',
    type: 'contest_schedule',
    detail: `Scheduled for ${new Date(start).toISOString()} with a ${duration} minute limit.`,
    at: now,
    save: false,
  });
  saveState(store);
  return refreshContest(store, now);
}

function startContestNow(store, { durationMinutes } = {}, now = Date.now()) {
  refreshContest(store, now);
  const c = store.state.contest;
  if (c.state === 'running') throw fail(409, 'Contest is already running.', 'contest_running');
  const duration =
    durationMinutes === undefined || durationMinutes === null
      ? c.durationMinutes
      : parseDurationMinutes(durationMinutes);
  c.state = 'running';
  c.startAt = now;
  c.startedAt = now;
  c.endsAt = now + duration * 60 * 1000;
  c.endedAt = null;
  c.durationMinutes = duration;
  addEvent(store, {
    actor: 'admin',
    type: 'contest_start',
    detail: `Contest started with a ${duration} minute limit.`,
    at: now,
    save: false,
  });
  saveState(store);
  return getContestInfo(store, now);
}

function endContest(store, now = Date.now()) {
  refreshContest(store, now);
  const c = store.state.contest;
  if (c.state !== 'running') throw fail(409, 'Contest is not running.', 'contest_not_running');
  c.state = 'ended';
  c.endedAt = now;
  if (c.endsAt === null || c.endsAt > now) c.endsAt = now;
  addEvent(store, {
    actor: 'admin',
    type: 'contest_end',
    detail: 'Contest ended early by the organizer.',
    at: now,
    save: false,
  });
  saveState(store);
  return getContestInfo(store, now);
}

function extendContest(store, { minutes }, now = Date.now()) {
  refreshContest(store, now);
  const c = store.state.contest;
  if (c.state !== 'running') throw fail(409, 'Contest is not running.', 'contest_not_running');
  const num = Number(minutes);
  if (!Number.isInteger(num) || num < 1 || num > 600) {
    throw fail(400, 'minutes must be an integer between 1 and 600.', 'invalid_extension');
  }
  c.endsAt += num * 60 * 1000;
  c.durationMinutes = Math.min(1440, Math.round((c.endsAt - c.startedAt) / 60000));
  addEvent(store, {
    actor: 'admin',
    type: 'contest_extend',
    detail: `Contest extended by ${num} minute${num === 1 ? '' : 's'}; new end ${new Date(c.endsAt).toISOString()}.`,
    at: now,
    save: false,
  });
  saveState(store);
  return getContestInfo(store, now);
}

function updateSettings(store, body, now = Date.now()) {
  const settings = store.state.contest.settings;
  let changed = false;
  for (const key of Object.keys(settings)) {
    if (!(key in body)) continue;
    if (typeof body[key] !== 'boolean') {
      throw fail(400, `${key} must be true or false.`, 'invalid_setting');
    }
    if (settings[key] !== body[key]) {
      settings[key] = body[key];
      changed = true;
    }
  }
  if (changed) {
    addEvent(store, {
      actor: 'admin',
      type: 'settings_update',
      detail: `Anti-cheat settings: ${JSON.stringify(settings)}`,
      at: now,
      save: false,
    });
    saveState(store);
  }
  return getContestInfo(store, now);
}

function resetContest(store, { confirm } = {}, now = Date.now()) {
  if (confirm !== true) {
    throw fail(400, 'Send { "confirm": true } to reset the contest.', 'confirm_required');
  }
  const adminSessions = {};
  for (const [hash, session] of Object.entries(store.sessions)) {
    if (session.role === 'admin') adminSessions[hash] = session;
  }
  store.state = defaultState();
  store.sessions = adminSessions;
  saveSessions(store);
  addEvent(store, {
    actor: 'admin',
    type: 'contest_reset',
    detail: 'All contest data was reset by the organizer.',
    at: now,
    save: false,
  });
  saveState(store);
  return getContestInfo(store, now);
}

// ---------------------------------------------------------------------------
// Events, blocking, sessions control
// ---------------------------------------------------------------------------

function addEvent(store, { contestantId = null, actor = 'contestant', type, detail = '', at = Date.now(), ip = null, userAgent = null, save = true }) {
  const state = store.state;
  const event = {
    id: state.nextEventId++,
    contestantId: contestantId !== null && contestantId !== undefined ? String(contestantId) : null,
    actor,
    type: String(type).slice(0, 60),
    detail: String(detail || '').slice(0, 300),
    at,
    ip: ip ? String(ip).slice(0, 80) : null,
    userAgent: userAgent ? String(userAgent).slice(0, 300) : null,
  };
  state.events.push(event);
  if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
  if (save) saveState(store);
  return event;
}

function recordClientEvent(store, contestantId, { type, detail = '', ip = null, userAgent = null }, now = Date.now()) {
  if (!CLIENT_EVENT_TYPES.has(type)) {
    throw fail(400, `Unknown event type: ${String(type).slice(0, 40)}`, 'invalid_event');
  }
  const event = addEvent(store, {
    contestantId,
    actor: 'contestant',
    type,
    detail: typeof detail === 'string' ? detail : '',
    ip,
    userAgent,
    at: now,
    save: true,
  });
  return { event, violations: countViolations(store.state, String(contestantId)) };
}

function countViolations(state, contestantId) {
  const byType = {};
  let total = 0;
  for (const ev of state.events) {
    if (ev.contestantId === contestantId && ev.actor === 'contestant') {
      total += 1;
      byType[ev.type] = (byType[ev.type] || 0) + 1;
    }
  }
  return { total, byType };
}

function setContestantBlocked(store, contestantId, blocked, now = Date.now()) {
  const c = store.state.contestants[String(contestantId)];
  if (!c) throw fail(404, 'Unknown contestant.', 'unknown_contestant');
  if (typeof blocked !== 'boolean') throw fail(400, 'blocked must be true or false.', 'invalid_block');
  c.blocked = blocked;
  addEvent(store, {
    contestantId: c.id,
    actor: 'admin',
    type: blocked ? 'contestant_locked' : 'contestant_unlocked',
    detail: blocked ? 'Access locked by the organizer.' : 'Access unlocked by the organizer.',
    at: now,
    save: false,
  });
  saveState(store);
  return c;
}

function resetContestantSession(store, contestantId, now = Date.now()) {
  const c = store.state.contestants[String(contestantId)];
  if (!c) throw fail(404, 'Unknown contestant.', 'unknown_contestant');
  const hadSession = Boolean(c.sessionHash && store.sessions[c.sessionHash]);
  if (c.sessionHash && store.sessions[c.sessionHash]) delete store.sessions[c.sessionHash];
  c.sessionHash = null;
  addEvent(store, {
    contestantId: c.id,
    actor: 'admin',
    type: 'session_reset',
    detail: hadSession ? 'Active sign-in reset by the organizer.' : 'Sign-in lock cleared by the organizer.',
    at: now,
    save: false,
  });
  saveSessions(store);
  saveState(store);
  return { hadSession };
}

// ---------------------------------------------------------------------------
// Plagiarism detection
// ---------------------------------------------------------------------------

function tokenizeCode(code) {
  const stripped = String(code || '')
    .replace(/"(\\.|[^"\\])*"|'(\\.|[^'\\])*'/g, ' STR ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n\r]*/g, ' ')
    .replace(/#[^\n\r]*/g, ' ');
  return stripped.toLowerCase().match(/[a-z_][a-z0-9_]*|\d+|[{}[\]();,.+\-*/%=<>!&|^~?:]/g) || [];
}

function shingleSet(tokens, k = 5) {
  const set = new Set();
  if (tokens.length < k) {
    for (const token of tokens) set.add(token);
    return set;
  }
  for (let i = 0; i + k <= tokens.length; i += 1) {
    set.add(tokens.slice(i, i + k).join('\u0001'));
  }
  return set;
}

function computeSimilarity(codeA, codeB) {
  const tokensA = tokenizeCode(codeA);
  const tokensB = tokenizeCode(codeB);
  if (!tokensA.length || !tokensB.length) return 0;
  const setA = shingleSet(tokensA);
  const setB = shingleSet(tokensB);
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function recordSubmission(store, data, now = Date.now()) {
  const state = store.state;
  const code = typeof data.code === 'string' ? data.code.slice(0, MAX_SUBMISSION_CODE) : '';
  const submission = {
    id: state.nextSubmissionId++,
    contestantId: String(data.contestantId),
    problemId: data.problemId,
    language: data.language,
    mode: data.mode === 'run' ? 'run' : 'submit',
    code,
    verdict: data.verdict,
    passed: Number(data.passed) || 0,
    total: Number(data.total) || 0,
    executed: Number(data.executed) || 0,
    stoppedEarly: Boolean(data.stoppedEarly),
    timeMs: Number(data.timeMs) || 0,
    compileError: typeof data.compileError === 'string' ? data.compileError : undefined,
    submittedAt: data.submittedAt || now,
    ip: data.ip || null,
    userAgent: data.userAgent ? String(data.userAgent).slice(0, 300) : null,
  };
  state.submissions.push(submission);

  let alert = null;
  if (submission.mode === 'submit') {
    alert = checkPlagiarismForSubmission(store, submission);
  }
  saveState(store);
  return { submission, alert };
}

function checkPlagiarismForSubmission(store, submission) {
  const state = store.state;
  const tokensA = tokenizeCode(submission.code);
  if (tokensA.length < MIN_PLAGIARISM_TOKENS) return null;
  const setA = shingleSet(tokensA);

  let best = null;
  for (const c of Object.values(state.contestants)) {
    if (c.id === submission.contestantId) continue;
    let latest = null;
    for (let i = state.submissions.length - 1; i >= 0; i -= 1) {
      const s = state.submissions[i];
      if (
        s.mode === 'submit' &&
        s.contestantId === c.id &&
        s.problemId === submission.problemId &&
        s.language === submission.language
      ) {
        latest = s;
        break;
      }
    }
    if (!latest) continue;
    const tokensB = tokenizeCode(latest.code);
    if (tokensB.length < MIN_PLAGIARISM_TOKENS) continue;
    const setB = shingleSet(tokensB);
    let intersection = 0;
    for (const item of setA) if (setB.has(item)) intersection += 1;
    const union = setA.size + setB.size - intersection;
    const similarity = union === 0 ? 0 : intersection / union;
    if (similarity >= SIMILARITY_THRESHOLD && (!best || similarity > best.similarity)) {
      best = { contestantId: c.id, submissionId: latest.id, similarity };
    }
  }
  if (!best) return null;

  const pair = [submission.contestantId, best.contestantId].sort((a, b) => Number(a) - Number(b));
  const rounded = Math.round(best.similarity * 1000) / 1000;
  let alert = state.alerts.find(
    (item) =>
      item.type === 'code_similarity' &&
      item.problemId === submission.problemId &&
      item.contestantIds[0] === pair[0] &&
      item.contestantIds[1] === pair[1]
  );
  if (alert) {
    alert.similarity = Math.max(alert.similarity || 0, rounded);
    alert.at = submission.submittedAt;
    alert.language = submission.language;
    alert.lastSubmissionIds = [submission.id, best.submissionId];
  } else {
    alert = {
      id: state.nextAlertId++,
      type: 'code_similarity',
      contestantIds: pair,
      problemId: submission.problemId,
      language: submission.language,
      similarity: rounded,
      at: submission.submittedAt,
      submissionIds: [submission.id, best.submissionId],
    };
    state.alerts.push(alert);
  }
  return alert;
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

function buildContestantPayload(store, contestantId, now = Date.now()) {
  const info = refreshContest(store, now);
  const c = store.state.contestants[contestantId];
  const submissions = store.state.submissions
    .filter((s) => s.contestantId === contestantId && s.mode === 'submit')
    .slice()
    .sort((a, b) => b.id - a.id)
    .slice(0, 100)
    .map((s) => ({
      id: s.id,
      problemId: s.problemId,
      language: s.language,
      verdict: s.verdict,
      passed: s.passed,
      total: s.total,
      timeMs: s.timeMs,
      submittedAt: s.submittedAt,
    }));
  return {
    contest: info,
    contestant: { id: c.id, name: c.name },
    problems: getPublicProblems(),
    submissions,
    violations: countViolations(store.state, c.id),
  };
}

function buildLeaderboard(store, now = Date.now()) {
  const state = store.state;
  const contest = state.contest;
  const baseTime = contest.startedAt != null ? contest.startedAt : null;
  const submissionCounts = new Map();
  for (const s of state.submissions) {
    if (s.mode === 'submit') submissionCounts.set(s.contestantId, (submissionCounts.get(s.contestantId) || 0) + 1);
  }

  const rows = Object.values(state.contestants).map((c) => {
    const solvedAt = new Map();
    const wrong = new Map();
    let lastAcceptedAt = null;
    for (const s of state.submissions) {
      if (s.contestantId !== c.id || s.mode !== 'submit') continue;
      if (s.verdict === 'accepted') {
        if (!solvedAt.has(s.problemId)) {
          solvedAt.set(s.problemId, s.submittedAt);
          if (lastAcceptedAt === null || s.submittedAt > lastAcceptedAt) lastAcceptedAt = s.submittedAt;
        }
      } else if (!solvedAt.has(s.problemId)) {
        wrong.set(s.problemId, (wrong.get(s.problemId) || 0) + 1);
      }
    }

    let penaltyMs = 0;
    if (baseTime !== null) {
      for (const [problemId, acceptedAt] of solvedAt) {
        penaltyMs += Math.max(0, acceptedAt - baseTime) + 20 * 60 * 1000 * (wrong.get(problemId) || 0);
      }
    }
    const session = c.sessionHash ? store.sessions[c.sessionHash] : null;
    const online = Boolean(
      session && session.expiresAt > now && now - (session.lastSeenAt || 0) < 45000
    );
    const violations = countViolations(state, c.id);
    return {
      id: c.id,
      name: c.name,
      solved: solvedAt.size,
      solvedProblems: [...solvedAt.keys()],
      penaltyMs,
      penaltyMinutes: Math.round(penaltyMs / 60000),
      lastAcceptedAt,
      submissions: submissionCounts.get(c.id) || 0,
      violations: violations.total,
      blocked: c.blocked,
      online,
    };
  });

  rows.sort(
    (a, b) =>
      b.solved - a.solved ||
      a.penaltyMs - b.penaltyMs ||
      (a.lastAcceptedAt === null ? Infinity : a.lastAcceptedAt) -
        (b.lastAcceptedAt === null ? Infinity : b.lastAcceptedAt) ||
      Number(a.id) - Number(b.id)
  );
  return rows.map((row, index) => ({ rank: index + 1, ...row }));
}

function buildAdminOverview(store, now = Date.now()) {
  const state = store.state;
  const info = refreshContest(store, now);
  const leaderboard = buildLeaderboard(store, now);
  const leaderboardById = new Map(leaderboard.map((row) => [row.id, row]));
  const alertsByContestant = new Map();
  for (const alert of state.alerts) {
    for (const id of alert.contestantIds) {
      alertsByContestant.set(id, (alertsByContestant.get(id) || 0) + 1);
    }
  }

  const contestants = Object.values(state.contestants)
    .slice()
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map((c) => {
      const session = c.sessionHash ? store.sessions[c.sessionHash] : null;
      const online = Boolean(
        session && session.expiresAt > now && now - (session.lastSeenAt || 0) < 45000
      );
      const violations = countViolations(state, c.id);
      const lb = leaderboardById.get(c.id);
      const runs = state.submissions.filter((s) => s.contestantId === c.id && s.mode === 'run').length;
      const submits = state.submissions.filter((s) => s.contestantId === c.id && s.mode === 'submit').length;
      return {
        id: c.id,
        name: c.name,
        code: c.code,
        blocked: c.blocked,
        online,
        sessionActive: Boolean(session),
        signedInAt: session ? session.createdAt : null,
        lastSeenAt: session ? session.lastSeenAt : c.lastSeenAt,
        firstLoginAt: c.firstLoginAt,
        lastIp: c.lastIp,
        lastUserAgent: c.lastUserAgent,
        loginCount: c.loginCount,
        runs,
        submissions: submits,
        solved: lb ? lb.solved : 0,
        solvedProblems: lb ? lb.solvedProblems : [],
        penaltyMinutes: lb ? lb.penaltyMinutes : 0,
        violationCount: violations.total,
        violationsByType: violations.byType,
        plagiarismAlerts: alertsByContestant.get(c.id) || 0,
      };
    });

  const contestantName = (id) => (id && state.contestants[id] ? state.contestants[id].name : null);

  const submissions = state.submissions
    .slice()
    .sort((a, b) => b.id - a.id)
    .slice(0, 300)
    .map((s) => ({
      id: s.id,
      contestantId: s.contestantId,
      contestantName: contestantName(s.contestantId) || `Contestant ${s.contestantId}`,
      problemId: s.problemId,
      language: s.language,
      mode: s.mode,
      verdict: s.verdict,
      passed: s.passed,
      total: s.total,
      executed: s.executed,
      stoppedEarly: s.stoppedEarly,
      timeMs: s.timeMs,
      submittedAt: s.submittedAt,
      ip: s.ip,
      codeLength: s.code.length,
    }));

  const events = state.events
    .slice()
    .sort((a, b) => b.id - a.id)
    .slice(0, 400)
    .map((ev) => ({
      ...ev,
      contestantName: contestantName(ev.contestantId),
    }));

  const alerts = state.alerts
    .slice()
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .map((alert) => ({
      ...alert,
      contestantNames: alert.contestantIds.map((id) => contestantName(id) || `Contestant ${id}`),
    }));

  return {
    serverNow: now,
    contest: info,
    admin: { email: ADMIN_EMAIL },
    problems: getProblemMeta(),
    contestants,
    leaderboard,
    submissions,
    events,
    alerts,
    totals: {
      submissions: state.submissions.length,
      events: state.events.length,
      alerts: state.alerts.length,
    },
  };
}

function getSubmissionDetail(store, id) {
  const num = Number(id);
  if (!Number.isInteger(num)) throw fail(400, 'Invalid submission id.', 'invalid_submission_id');
  const submission = store.state.submissions.find((s) => s.id === num);
  if (!submission) throw fail(404, 'Submission not found.', 'submission_not_found');
  const c = store.state.contestants[submission.contestantId];
  return {
    ...submission,
    contestantName: c ? c.name : `Contestant ${submission.contestantId}`,
    code: submission.code || '',
  };
}

function countContestantViolations(store, contestantId) {
  return countViolations(store.state, String(contestantId));
}

module.exports = {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  CONTESTANT_DEFS,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  CLIENT_EVENT_TYPES,
  SIMILARITY_THRESHOLD,
  normalizeCode,
  hashToken,
  fail,
  createStore,
  saveState,
  saveSessions,
  getSession,
  touchSession,
  destroySessionByHash,
  destroySessionByToken,
  loginContestant,
  loginAdmin,
  logout,
  getContestInfo,
  refreshContest,
  scheduleContest,
  startContestNow,
  endContest,
  extendContest,
  updateSettings,
  resetContest,
  addEvent,
  recordClientEvent,
  countViolations,
  countContestantViolations,
  setContestantBlocked,
  resetContestantSession,
  tokenizeCode,
  computeSimilarity,
  recordSubmission,
  buildContestantPayload,
  buildLeaderboard,
  buildAdminOverview,
  getSubmissionDetail,
};
