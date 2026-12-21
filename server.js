'use strict';

const http = require('node:http');
const fsp = require('node:fs/promises');
const path = require('node:path');

const { LANGUAGES, judgeSubmission, availableLanguages, getLanguageAvailability } = require('./judge');
const { problems, getProblem, getProblemMeta } = require('./problems');
const contest = require('./contest');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY_BYTES = 256 * 1024;
const MAX_CODE_CHARS = 100 * 1024;
const DEFAULT_PORT = 3000;
const DEFAULT_COOLDOWNS = Object.freeze({ runMs: 1500, submitMs: 10000 });
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_FAILURES = 20;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;

    const fail = (statusCode, message) => {
      if (done) return;
      done = true;
      const err = new Error(message);
      err.statusCode = statusCode;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        // Stop buffering but keep the socket alive so the 413 response reaches the client.
        chunks.length = 0;
        fail(413, 'Request body is too large.');
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      let parsed;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        parsed = text ? JSON.parse(text) : {};
      } catch {
        fail(400, 'Request body is not valid JSON.');
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        fail(400, 'Request body must be a JSON object.');
        return;
      }
      done = true;
      resolve(parsed);
    });
    req.on('error', (err) => fail(400, err.message));
  });
}

function parseCookies(req) {
  const cookies = {};
  const header = req.headers.cookie;
  if (!header || typeof header !== 'string') return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    const raw = part.slice(index + 1).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(raw);
    } catch {
      cookies[name] = raw;
    }
  }
  return cookies;
}

function getSessionToken(req) {
  const token = parseCookies(req)[contest.SESSION_COOKIE];
  return typeof token === 'string' && token ? token : null;
}

function sessionCookie(token, maxAgeSeconds) {
  return `${contest.SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

function clearSessionCookie() {
  return `${contest.SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function getClientIp(req) {
  if (process.env.TRUST_PROXY === '1') {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim();
  }
  const address = (req.socket && req.socket.remoteAddress) || 'unknown';
  return address.startsWith('::ffff:') ? address.slice(7) : address;
}

function getUserAgent(req) {
  const ua = req.headers['user-agent'];
  return typeof ua === 'string' ? ua.slice(0, 300) : '';
}

async function serveStatic(req, res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }

  let relative = decoded === '/' ? '/index.html' : decoded;
  if (relative === '/admin' || relative === '/admin/') relative = '/admin.html';

  const filePath = path.resolve(PUBLIC_DIR, `.${relative}`);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let data;
  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) throw new Error('not a file');
    data = await fsp.readFile(filePath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const type = MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': data.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'",
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}

function buildConfig() {
  const first = problems[0];
  return {
    problem: {
      id: first.id,
      title: first.title,
      difficulty: first.difficulty,
    },
    problems: getProblemMeta(),
    languages: availableLanguages().map(({ id, label }) => ({ id, label })),
    testCount: first.tests.length,
    sampleCount: first.tests.filter((t) => t.sample).length,
  };
}

function createAppServer(options = {}) {
  const store = contest.createStore({ dataDir: options.dataDir });
  const cooldowns = { ...DEFAULT_COOLDOWNS, ...(options.cooldowns || {}) };
  const inFlight = new Set();
  const loginFailures = new Map();

  function sessionFromRequest(req) {
    const token = getSessionToken(req);
    const session = token ? contest.getSession(store, token) : null;
    return { token, session };
  }

  function requireContestant(req) {
    const { token, session } = sessionFromRequest(req);
    if (!session) {
      throw contest.fail(
        401,
        token ? 'Your session has ended. Sign in again with your access code.' : 'Sign in with your access code to continue.',
        token ? 'session_ended' : 'not_authenticated'
      );
    }
    if (session.role !== 'contestant') {
      throw contest.fail(403, 'This is an organizer session. Use the admin panel instead.', 'admin_session');
    }
    const contestant = store.state.contestants[session.contestantId];
    if (!contestant || contestant.sessionHash !== session.hash) {
      throw contest.fail(401, 'Your session has ended. Sign in again with your access code.', 'session_ended');
    }
    if (contestant.blocked) {
      throw contest.fail(403, 'This access code has been locked by the organizer.', 'blocked');
    }
    contest.touchSession(store, session, Date.now());
    return { token, session, contestant };
  }

  function requireAdmin(req) {
    const { token, session } = sessionFromRequest(req);
    if (!session || session.role !== 'admin') {
      throw contest.fail(401, token ? 'Organizer session expired. Sign in again.' : 'Organizer sign-in required.', 'admin_required');
    }
    contest.touchSession(store, session, Date.now());
    return { token, session };
  }

  function loginAllowed(scope, ip, now) {
    const key = `${scope}:${ip}`;
    const entry = loginFailures.get(key);
    if (!entry) return;
    if (now > entry.resetAt) {
      loginFailures.delete(key);
      return;
    }
    if (entry.count >= LOGIN_MAX_FAILURES) {
      throw contest.fail(429, 'Too many failed sign-in attempts. Wait a few minutes and try again.', 'too_many_attempts');
    }
  }

  function noteLoginFailure(scope, ip, now) {
    const key = `${scope}:${ip}`;
    const entry = loginFailures.get(key);
    if (!entry || now > entry.resetAt) {
      loginFailures.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    } else {
      entry.count += 1;
    }
  }

  function handleLoginFailure(scope, ip, err) {
    if (err && err.statusCode === 401) noteLoginFailure(scope, ip, Date.now());
  }

  async function handleAuthLogin(req, res) {
    const body = await readJsonBody(req);
    const ip = getClientIp(req);
    const userAgent = getUserAgent(req);
    const now = Date.now();
    loginAllowed('contestant', ip, now);
    let result;
    try {
      result = contest.loginContestant(store, {
        code: body.code,
        ip,
        userAgent,
        existingToken: getSessionToken(req),
        now,
      });
    } catch (err) {
      handleLoginFailure('contestant', ip, err);
      throw err;
    }
    loginFailures.delete(`contestant:${ip}`);
    const headers = {};
    if (result.token) headers['Set-Cookie'] = sessionCookie(result.token, Math.floor(contest.SESSION_TTL_MS / 1000));
    sendJson(
      res,
      200,
      { ok: true, contestant: { id: result.contestant.id, name: result.contestant.name } },
      headers
    );
  }

  async function handleAdminLogin(req, res) {
    const body = await readJsonBody(req);
    const ip = getClientIp(req);
    const userAgent = getUserAgent(req);
    const now = Date.now();
    loginAllowed('admin', ip, now);
    let result;
    try {
      result = contest.loginAdmin(store, {
        email: body.email,
        password: body.password,
        ip,
        userAgent,
        now,
      });
    } catch (err) {
      handleLoginFailure('admin', ip, err);
      throw err;
    }
    loginFailures.delete(`admin:${ip}`);
    sendJson(
      res,
      200,
      { ok: true, admin: { email: result.email } },
      { 'Set-Cookie': sessionCookie(result.token, Math.floor(contest.SESSION_TTL_MS / 1000)) }
    );
  }

  function handleLogout(req, res) {
    const token = getSessionToken(req);
    if (token) contest.logout(store, token);
    sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie() });
  }

  async function handleJudge(req, res) {
    const { contestant } = requireContestant(req);
    const body = await readJsonBody(req);
    const ip = getClientIp(req);
    const userAgent = getUserAgent(req);

    const problem = getProblem(body.problemId);
    if (!problem) {
      sendJson(res, 400, { error: 'Unknown problem.' });
      return;
    }

    const availabilityError = getLanguageAvailability(body.language);
    if (availabilityError) {
      sendJson(res, 400, {
        error: LANGUAGES[body.language]
          ? `${LANGUAGES[body.language].label} is not available on this server: ${availabilityError}`
          : availabilityError,
      });
      return;
    }
    if (typeof body.code !== 'string' || body.code.trim().length === 0) {
      sendJson(res, 400, { error: 'Code must be a non-empty string.' });
      return;
    }
    if (body.code.length > MAX_CODE_CHARS) {
      sendJson(res, 400, { error: `Code is too long (limit: ${MAX_CODE_CHARS} characters).` });
      return;
    }

    const mode = body.mode === 'run' ? 'run' : 'submit';
    const requestNow = Date.now();
    const info = contest.refreshContest(store, requestNow);
    if (info.phase !== 'running') {
      contest.addEvent(store, {
        contestantId: contestant.id,
        actor: 'system',
        type: 'rejected_outside_window',
        detail: `Judge request rejected during phase "${info.phase}".`,
        ip,
        userAgent,
        at: requestNow,
      });
      sendJson(res, 403, {
        error:
          info.phase === 'ended'
            ? 'The contest has ended. Submissions are closed.'
            : 'The contest has not started yet. Wait for the organizer to start it.',
        code: info.phase === 'ended' ? 'contest_ended' : 'contest_not_started',
      });
      return;
    }

    if (inFlight.has(contestant.id)) {
      sendJson(res, 409, {
        error: 'Your previous run is still being judged. Wait for it to finish.',
        code: 'judge_in_progress',
      });
      return;
    }

    const cooldownMs = mode === 'run' ? cooldowns.runMs : cooldowns.submitMs;
    if (cooldownMs > 0) {
      let lastSame = null;
      for (let i = store.state.submissions.length - 1; i >= 0; i -= 1) {
        const s = store.state.submissions[i];
        if (s.contestantId === contestant.id && s.mode === mode) {
          lastSame = s;
          break;
        }
      }
      if (lastSame) {
        const elapsed = requestNow - lastSame.submittedAt;
        if (elapsed < cooldownMs) {
          const retryAfterMs = cooldownMs - elapsed;
          sendJson(
            res,
            429,
            {
              error: `Please wait ${Math.ceil(retryAfterMs / 1000)}s before ${
                mode === 'run' ? 'running samples' : 'submitting'
              } again.`,
              code: 'rate_limited',
              retryAfterMs,
            },
            { 'Retry-After': String(Math.ceil(retryAfterMs / 1000)) }
          );
          return;
        }
      }
    }

    const indexed = problem.tests.map((test, index) => ({ ...test, index }));
    const tests = mode === 'run' ? indexed.filter((t) => t.sample) : indexed;

    inFlight.add(contestant.id);
    let result;
    try {
      result = await judgeSubmission({
        language: body.language,
        code: body.code,
        tests,
        limits: options.judgeLimits,
        stopOnFirstFailure: mode === 'submit',
      });
    } finally {
      inFlight.delete(contestant.id);
    }

    const { submission } = contest.recordSubmission(store, {
      contestantId: contestant.id,
      problemId: problem.id,
      language: body.language,
      mode,
      code: body.code,
      verdict: result.verdict,
      passed: result.passed,
      total: result.total,
      executed: result.executed,
      stoppedEarly: result.stoppedEarly,
      timeMs: result.timeMs,
      compileError: result.compileError,
      submittedAt: Date.now(),
      ip,
      userAgent,
    });

    sendJson(res, 200, {
      mode,
      problemId: problem.id,
      ...result,
      submissionId: submission.id,
    });
  }

  async function handleEvents(req, res) {
    const { contestant } = requireContestant(req);
    const body = await readJsonBody(req);
    const type = typeof body.type === 'string' ? body.type : '';
    const detail = typeof body.detail === 'string' ? body.detail.slice(0, 300) : '';
    const result = contest.recordClientEvent(
      store,
      contestant.id,
      { type, detail, ip: getClientIp(req), userAgent: getUserAgent(req) },
      Date.now()
    );
    sendJson(res, 200, { ok: true, eventId: result.event.id, violations: result.violations });
  }

  async function handleAdminMutation(req, res, pathname) {
    requireAdmin(req);

    if (pathname === '/api/admin/contest/schedule') {
      const body = await readJsonBody(req);
      const info = contest.scheduleContest(
        store,
        { startAt: body.startAt, durationMinutes: body.durationMinutes },
        Date.now()
      );
      sendJson(res, 200, { ok: true, contest: info });
      return;
    }
    if (pathname === '/api/admin/contest/start') {
      const body = await readJsonBody(req);
      const info = contest.startContestNow(store, { durationMinutes: body.durationMinutes }, Date.now());
      sendJson(res, 200, { ok: true, contest: info });
      return;
    }
    if (pathname === '/api/admin/contest/end') {
      await readJsonBody(req);
      const info = contest.endContest(store, Date.now());
      sendJson(res, 200, { ok: true, contest: info });
      return;
    }
    if (pathname === '/api/admin/contest/extend') {
      const body = await readJsonBody(req);
      const info = contest.extendContest(store, { minutes: body.minutes }, Date.now());
      sendJson(res, 200, { ok: true, contest: info });
      return;
    }
    if (pathname === '/api/admin/contest/settings') {
      const body = await readJsonBody(req);
      const info = contest.updateSettings(store, body, Date.now());
      sendJson(res, 200, { ok: true, contest: info });
      return;
    }
    if (pathname === '/api/admin/contest/reset') {
      const body = await readJsonBody(req);
      const info = contest.resetContest(store, { confirm: body.confirm }, Date.now());
      sendJson(res, 200, { ok: true, contest: info });
      return;
    }

    const sessionReset = pathname.match(/^\/api\/admin\/contestants\/([^/]+)\/reset-session$/);
    if (sessionReset) {
      await readJsonBody(req);
      const id = decodeURIComponent(sessionReset[1]);
      const result = contest.resetContestantSession(store, id, Date.now());
      sendJson(res, 200, { ok: true, hadSession: result.hadSession });
      return;
    }

    const blockMatch = pathname.match(/^\/api\/admin\/contestants\/([^/]+)\/block$/);
    if (blockMatch) {
      const body = await readJsonBody(req);
      const id = decodeURIComponent(blockMatch[1]);
      const c = contest.setContestantBlocked(store, id, body.blocked, Date.now());
      sendJson(res, 200, { ok: true, contestant: { id: c.id, name: c.name, blocked: c.blocked } });
      return;
    }

    sendJson(res, 404, { error: 'Unknown API endpoint.' });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const { pathname } = url;

      if (req.method === 'GET' && pathname === '/api/config') {
        sendJson(res, 200, buildConfig());
        return;
      }
      if (req.method === 'GET' && pathname === '/api/session') {
        const { token, session } = sessionFromRequest(req);
        if (!session) {
          sendJson(res, 200, { authenticated: false });
          return;
        }
        if (session.role === 'admin') {
          sendJson(res, 200, { authenticated: true, role: 'admin', admin: { email: contest.ADMIN_EMAIL } });
          return;
        }
        const c = store.state.contestants[session.contestantId];
        if (!c || c.sessionHash !== session.hash) {
          sendJson(res, 200, { authenticated: false, expired: Boolean(token) });
          return;
        }
        contest.touchSession(store, session, Date.now());
        sendJson(res, 200, {
          authenticated: true,
          role: 'contestant',
          contestant: { id: c.id, name: c.name, blocked: c.blocked },
        });
        return;
      }
      if (req.method === 'POST' && pathname === '/api/auth/login') {
        await handleAuthLogin(req, res);
        return;
      }
      if (req.method === 'POST' && pathname === '/api/auth/logout') {
        handleLogout(req, res);
        return;
      }
      if (req.method === 'POST' && pathname === '/api/admin/login') {
        await handleAdminLogin(req, res);
        return;
      }
      if (req.method === 'POST' && pathname === '/api/admin/logout') {
        handleLogout(req, res);
        return;
      }
      if (req.method === 'GET' && pathname === '/api/contest') {
        const { contestant } = requireContestant(req);
        const payload = contest.buildContestantPayload(store, contestant.id, Date.now());
        payload.contestant = { id: contestant.id, name: contestant.name };
        payload.languages = availableLanguages().map(({ id, label }) => ({ id, label }));
        sendJson(res, 200, payload);
        return;
      }
      if (req.method === 'POST' && pathname === '/api/events') {
        await handleEvents(req, res);
        return;
      }
      if (req.method === 'POST' && pathname === '/api/judge') {
        await handleJudge(req, res);
        return;
      }
      if (req.method === 'GET' && pathname === '/api/admin/overview') {
        requireAdmin(req);
        sendJson(res, 200, contest.buildAdminOverview(store, Date.now()));
        return;
      }
      if (req.method === 'GET' && /^\/api\/admin\/submissions\/[^/]+$/.test(pathname)) {
        requireAdmin(req);
        const id = decodeURIComponent(pathname.slice('/api/admin/submissions/'.length));
        sendJson(res, 200, { submission: contest.getSubmissionDetail(store, id) });
        return;
      }
      if (req.method === 'POST' && pathname.startsWith('/api/admin/')) {
        await handleAdminMutation(req, res, pathname);
        return;
      }
      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'Unknown API endpoint.' });
        return;
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        await serveStatic(req, res, pathname);
        return;
      }
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD, POST' });
      res.end('Method not allowed');
    } catch (err) {
      const statusCode = Number.isInteger(err && err.statusCode) ? err.statusCode : 500;
      if (statusCode >= 500) console.error('[codetrack] request failed:', err);
      if (!res.headersSent) {
        const payload = { error: statusCode >= 500 ? 'Internal server error.' : err.message };
        if (err && err.code) payload.code = err.code;
        sendJson(res, statusCode, payload);
      } else {
        res.end();
      }
    }
  });

  server.codetrack = { store, cooldowns };
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const host = process.env.HOST || '127.0.0.1';
  const server = createAppServer();
  server.listen(port, host, () => {
    const { store } = server.codetrack;
    console.log(`CodeTrack is running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
    console.log(`Data directory: ${store.dataDir}`);
    for (const problem of problems) {
      console.log(`Loaded problem "${problem.title}" (${problem.tests.length} tests).`);
    }
    console.log('Contestant sign-in: /   Organizer panel: /admin');
  });
}

module.exports = { createAppServer };
