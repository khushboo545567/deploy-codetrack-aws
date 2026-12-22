'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createAppServer } = require('../server');
const contest = require('../contest');
const { CONTESTANT_DEFS, ADMIN_EMAIL, ADMIN_PASSWORD, SESSION_COOKIE } = contest;

const UMBRELLA_PY = `import sys


def solve():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    rain = list(map(int, data[1:1 + n]))
    alice_count = 0
    bob_count = 0
    answer = []
    for i in range(n):
        alice_needs = i < n - 1 and rain[i] == 1 and rain[i + 1] == 1
        bob_needs = rain[i] == 1
        if alice_needs and bob_needs:
            if alice_count <= bob_count:
                answer.append("Alice")
                alice_count += 1
            else:
                answer.append("Bob")
                bob_count += 1
        elif alice_needs:
            answer.append("Alice")
            alice_count += 1
        elif bob_needs:
            answer.append("Bob")
            bob_count += 1
        else:
            answer.append("None")
    print(" ".join(answer))


if __name__ == '__main__':
    solve()
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'codetrack-contest-'));
}

async function startApp(options = {}) {
  const dataDir = options.dataDir || tempDir();
  const server = createAppServer({
    dataDir,
    cooldowns: options.cooldowns || { runMs: 0, submitMs: 0 },
    judgeLimits: options.judgeLimits,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    server,
    baseUrl,
    dataDir,
    async close(removeData = true) {
      await new Promise((resolve) => {
        server.close(resolve);
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      });
      if (removeData) fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

function makeClient(baseUrl) {
  const client = {
    cookie: '',
    async fetch(pathname, { method = 'GET', body, headers = {}, useCookie = true } = {}) {
      const finalHeaders = { Accept: 'application/json', ...headers };
      if (body !== undefined) finalHeaders['Content-Type'] = 'application/json';
      if (useCookie && client.cookie) finalHeaders.Cookie = client.cookie;
      const response = await fetch(`${baseUrl}${pathname}`, {
        method,
        headers: finalHeaders,
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      });
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) {
        const pair = setCookie.split(';')[0];
        const value = pair.slice(pair.indexOf('=') + 1);
        client.cookie = value ? pair : '';
      }
      const text = await response.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      return { status: response.status, headers: response.headers, json, text, setCookie };
    },
    async login(code) {
      return client.fetch('/api/auth/login', { method: 'POST', body: { code } });
    },
    async adminLogin(email = ADMIN_EMAIL, password = ADMIN_PASSWORD) {
      return client.fetch('/api/admin/login', { method: 'POST', body: { email, password } });
    },
  };
  return client;
}

function cookieHeader(setCookie) {
  assert.ok(setCookie, 'expected a Set-Cookie header');
  return setCookie.split(';')[0];
}

// ---------------------------------------------------------------------------
// Unit-level tests for the contest core (no HTTP)
// ---------------------------------------------------------------------------

test('contest clock: scheduled start, automatic end, extension and settings', () => {
  const dir = tempDir();
  try {
    const store = contest.createStore({ dataDir: dir });
    const t0 = 1_700_000_000_000;

    let info = contest.scheduleContest(store, { startAt: t0 + 60_000, durationMinutes: 30 }, t0);
    assert.equal(info.phase, 'scheduled');
    assert.equal(info.startAt, t0 + 60_000);

    info = contest.refreshContest(store, t0 + 59_999);
    assert.equal(info.phase, 'scheduled');

    info = contest.refreshContest(store, t0 + 60_000);
    assert.equal(info.phase, 'running');
    assert.equal(info.startedAt, t0 + 60_000);
    assert.equal(info.endsAt, t0 + 60_000 + 30 * 60_000);
    assert.equal(info.remainingMs, 30 * 60_000);

    const extended = contest.extendContest(store, { minutes: 10 }, t0 + 120_000);
    assert.equal(extended.phase, 'running');
    assert.equal(extended.endsAt, t0 + 60_000 + 40 * 60_000);
    assert.equal(extended.durationMinutes, 40);
    assert.throws(() => contest.extendContest(store, { minutes: 0 }, t0 + 130_000), /minutes/);
    assert.throws(() => contest.extendContest(store, { minutes: 601 }, t0 + 130_000), /minutes/);

    info = contest.refreshContest(store, extended.endsAt - 1);
    assert.equal(info.phase, 'running');
    info = contest.refreshContest(store, extended.endsAt);
    assert.equal(info.phase, 'ended');
    assert.equal(info.endedAt, extended.endsAt);
    assert.ok(
      store.state.events.some(
        (ev) => ev.type === 'contest_start' && ev.actor === 'system'
      )
    );
    assert.ok(store.state.events.some((ev) => ev.type === 'contest_end' && ev.actor === 'system'));

    assert.throws(() => contest.scheduleContest(store, { startAt: 'not-a-date' }, t0), /startAt/);
    assert.throws(() => contest.scheduleContest(store, { startAt: t0 + 1000, durationMinutes: 0 }, t0), /durationMinutes/);
    assert.throws(() => contest.extendContest(store, { minutes: 5 }, t0), /not running/);

    // Default anti-cheat settings are all enabled.
    assert.deepEqual(store.state.contest.settings, {
      requireFullscreen: true,
      blockPaste: true,
      singleDevice: true,
    });
    const updated = contest.updateSettings(store, { requireFullscreen: false }, t0);
    assert.equal(updated.settings.requireFullscreen, false);
    assert.equal(updated.settings.blockPaste, true);
    assert.throws(() => contest.updateSettings(store, { blockPaste: 'yes' }, t0), /blockPaste/);

    // Finished contest can be scheduled again in the past and starts immediately.
    const pastStart = t0 + 24 * 60 * 60 * 1000;
    info = contest.scheduleContest(
      store,
      { startAt: pastStart - 5000, durationMinutes: 5 },
      pastStart
    );
    assert.equal(info.phase, 'running');
    assert.equal(info.startedAt, pastStart - 5000);
    assert.equal(info.endsAt, pastStart - 5000 + 5 * 60_000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('leaderboard ranks by solved count then ICPC penalty (20 min per wrong submit)', () => {
  const dir = tempDir();
  try {
    const store = contest.createStore({ dataDir: dir });
    const t0 = 1_700_000_000_000;
    contest.startContestNow(store, { durationMinutes: 90 }, t0);

    const rec = (contestantId, problemId, verdict, offsetMs, code) => {
      contest.recordSubmission(
        store,
        {
          contestantId,
          problemId,
          language: 'python',
          mode: 'submit',
          code: code || `print(${contestantId}, '${problemId}', ${offsetMs})`,
          verdict,
          passed: verdict === 'accepted' ? 20 : 0,
          total: 20,
          executed: 1,
          stoppedEarly: verdict !== 'accepted',
          timeMs: 5,
          submittedAt: t0 + offsetMs,
          ip: '10.0.0.1',
        },
        t0 + offsetMs
      );
    };

    // Finalist 1: one wrong (20 min penalty) then accepted at +2 min; later wrong ignored;
    // second problem accepted at +4 min => penalty 2 + 20 + 4 = 26 min, 2 solved.
    rec('1', 'count-dominant-elements', 'wrong_answer', 60_000);
    rec('1', 'count-dominant-elements', 'accepted', 120_000);
    rec('1', 'count-dominant-elements', 'wrong_answer', 180_000);
    rec('1', 'assign-umbrella', 'accepted', 240_000);

    // Finalist 2: accepted first problem at +3 min => 1 solved, 3 min penalty.
    rec('2', 'count-dominant-elements', 'accepted', 180_000);

    // Finalist 3: accepted first problem at +5 min => 1 solved, 5 min penalty.
    rec('3', 'count-dominant-elements', 'accepted', 300_000);

    const leaderboard = contest.buildLeaderboard(store, t0 + 360_000);
    assert.equal(leaderboard.length, 10);
    assert.deepEqual(leaderboard.slice(0, 4).map((row) => row.id), ['1', '2', '3', '4']);
    assert.equal(leaderboard[0].solved, 2);
    assert.equal(leaderboard[0].penaltyMinutes, 26);
    assert.equal(leaderboard[0].lastAcceptedAt, t0 + 240_000);
    assert.equal(leaderboard[0].rank, 1);
    assert.equal(leaderboard[1].penaltyMinutes, 3);
    assert.equal(leaderboard[2].penaltyMinutes, 5);
    assert.equal(leaderboard[3].solved, 0);
    assert.equal(leaderboard[3].lastAcceptedAt, null);
    assert.equal(leaderboard[9].id, '10');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('code similarity ignores comments/strings and detects near-identical solutions', () => {
  const a = `// helper comment
int solve(vector<int> v) { return v.size(); }`;
  const b = `/* another comment */
int solve(vector<int> v) { return v.size(); }`;
  const c = `class Different { String go(String s) { return s.trim(); } }`;
  assert.ok(contest.computeSimilarity(a, b) > 0.99);
  assert.ok(contest.computeSimilarity(a, c) < 0.2);
  assert.equal(contest.tokenizeCode('// only a comment').length, 0);
  assert.equal(contest.normalizeCode(' ct-7f6b 274b '), 'CT7F6B274B');
});

// ---------------------------------------------------------------------------
// HTTP tests against the main test server
// ---------------------------------------------------------------------------

let app;
let admin;
let c1;
let c2;
let submissionIdC1Wrong;
let submissionIdC1Accepted;
let submissionIdC2;

before(async () => {
  app = await startApp();
  admin = makeClient(app.baseUrl);
  const login = await admin.adminLogin();
  assert.equal(login.status, 200);
  c1 = makeClient(app.baseUrl);
  c2 = makeClient(app.baseUrl);
});

after(async () => {
  if (app) await app.close();
});

test('server-side secrets are never exposed by public pages, config or API errors', async () => {
  const configRes = await fetch(`${app.baseUrl}/api/config`);
  assert.equal(configRes.status, 200);
  assert.equal(configRes.headers.get('cache-control'), 'no-store');
  assert.equal(configRes.headers.get('x-content-type-options'), 'nosniff');
  const configText = await configRes.text();
  const configJson = JSON.parse(configText);
  assert.equal(configJson.problem.id, 'count-dominant-elements');
  assert.equal(configJson.testCount, 20);
  assert.equal(configJson.sampleCount, 3);
  assert.deepEqual(
    configJson.problems.map((p) => p.id),
    ['count-dominant-elements', 'assign-umbrella', 'make-network-connected']
  );
  assert.ok(configJson.problems.every((p) => p.tests === undefined));

  for (const pathname of ['/', '/admin', '/app.js', '/admin.js', '/index.html', '/api/config']) {
    const res = await fetch(`${app.baseUrl}${pathname}`);
    assert.equal(res.status, 200, `${pathname} should be served`);
    const text = await res.text();
    for (const def of CONTESTANT_DEFS) {
      assert.ok(!text.includes(def.code), `${pathname} must not contain access code ${def.code}`);
      assert.ok(!text.includes(contest.normalizeCode(def.code)), `${pathname} must not contain normalized code`);
    }
    assert.ok(!text.includes(ADMIN_PASSWORD), `${pathname} must not contain the admin password`);
    if (pathname !== '/api/config') {
      assert.match(res.headers.get('content-security-policy') || '', /default-src 'self'/);
    }
  }

  // Unauthenticated access is rejected on every protected endpoint.
  const unauthContest = await fetch(`${app.baseUrl}/api/contest`);
  assert.equal(unauthContest.status, 401);
  assert.equal((await unauthContest.json()).code, 'not_authenticated');
  assert.equal((await fetch(`${app.baseUrl}/api/events`, { method: 'POST', body: '{}' })).status, 401);

  const unauthOverview = await fetch(`${app.baseUrl}/api/admin/overview`);
  assert.equal(unauthOverview.status, 401);
  assert.equal((await unauthOverview.json()).code, 'admin_required');

  const unauthStart = await fetch(`${app.baseUrl}/api/admin/contest/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(unauthStart.status, 401);
});

test('sign-in validates codes, normalizes formatting, locks one device per code and supports admin reset', async () => {
  const bad = makeClient(app.baseUrl);
  const badLogin = await bad.login('CT-NOPE-NOPE');
  assert.equal(badLogin.status, 401);
  assert.equal(badLogin.json.code, 'invalid_code');
  assert.equal(bad.cookie, '');

  const wrongPass = makeClient(app.baseUrl);
  const w1 = await wrongPass.adminLogin(ADMIN_EMAIL, 'definitely-wrong');
  assert.equal(w1.status, 401);
  assert.equal(w1.json.code, 'invalid_credentials');
  const w2 = await wrongPass.adminLogin('someone@example.com', ADMIN_PASSWORD);
  assert.equal(w2.status, 401);

  // Messy formatting still logs in: lowercase, spaces instead of dashes.
  const deviceA = makeClient(app.baseUrl);
  const loginA = await deviceA.login(' ct h8ue  av2k ');
  assert.equal(loginA.status, 200);
  assert.equal(loginA.json.ok, true);
  assert.deepEqual(loginA.json.contestant, { id: '10', name: 'Finalist 10' });
  assert.ok(!loginA.text.includes(CONTESTANT_DEFS[9].code));
  const cookie = loginA.setCookie || '';
  assert.match(cookie, new RegExp(`^${SESSION_COOKIE}=`));
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Path=\//);

  const session = await deviceA.fetch('/api/session');
  assert.equal(session.status, 200);
  assert.equal(session.json.authenticated, true);
  assert.equal(session.json.role, 'contestant');
  assert.equal(session.json.contestant.id, '10');

  // Second device with the same code is rejected while the first session is live.
  const deviceB = makeClient(app.baseUrl);
  const loginB = await deviceB.login(CONTESTANT_DEFS[9].code);
  assert.equal(loginB.status, 409);
  assert.equal(loginB.json.code, 'already_signed_in');
  assert.equal(deviceB.cookie, '');

  // Signing in again on the same browser/device reuses the live session.
  const reuse = await deviceA.login(CONTESTANT_DEFS[9].code);
  assert.equal(reuse.status, 200);
  assert.equal(reuse.json.contestant.id, '10');
  assert.equal(reuse.setCookie, null);

  // Contestants cannot use organizer endpoints.
  const contestantOnAdmin = await deviceA.fetch('/api/admin/overview');
  assert.equal(contestantOnAdmin.status, 401);
  assert.equal(contestantOnAdmin.json.code, 'admin_required');

  // Admin session can see the overview including all 10 codes, but only via admin auth.
  const adminSession = await admin.fetch('/api/session');
  assert.equal(adminSession.json.role, 'admin');
  const overview = await admin.fetch('/api/admin/overview');
  assert.equal(overview.status, 200);
  assert.equal(overview.json.contest.phase, 'idle');
  assert.equal(overview.json.admin.email, ADMIN_EMAIL);
  assert.equal(overview.json.contestants.length, 10);
  assert.equal(overview.json.contestants[9].code, CONTESTANT_DEFS[9].code);
  assert.equal(overview.json.contestants[9].sessionActive, true);

  // Admin resets the session lock: old cookie dies and a new device can sign in.
  const reset = await admin.fetch('/api/admin/contestants/10/reset-session', {
    method: 'POST',
    body: {},
  });
  assert.equal(reset.status, 200);
  assert.equal(reset.json.hadSession, true);

  const stale = await deviceA.fetch('/api/contest');
  assert.equal(stale.status, 401);
  assert.equal(stale.json.code, 'session_ended');

  const loginB2 = await deviceB.login(CONTESTANT_DEFS[9].code);
  assert.equal(loginB2.status, 200);
  assert.equal(loginB2.json.contestant.id, '10');

  // Explicit sign-out invalidates the session cookie.
  const savedCookie = deviceB.cookie;
  const logout = await deviceB.fetch('/api/auth/logout', { method: 'POST', body: {} });
  assert.equal(logout.status, 200);
  assert.match(logout.setCookie || '', /Max-Age=0/);
  deviceB.cookie = savedCookie;
  const afterLogout = await deviceB.fetch('/api/contest');
  assert.equal(afterLogout.status, 401);
  assert.equal(afterLogout.json.code, 'session_ended');

  // Clean up contestant 10's cookie state.
  deviceB.cookie = '';
});

test('contest schedule, auto-start, pre-start enforcement and extension', async () => {
  const c1Login = await c1.login(CONTESTANT_DEFS[0].code);
  assert.equal(c1Login.status, 200);

  // Judge requests are rejected outside the contest window.
  const preStart = await c1.fetch('/api/judge', {
    method: 'POST',
    body: { problemId: 'assign-umbrella', language: 'python', code: UMBRELLA_PY, mode: 'submit' },
  });
  assert.equal(preStart.status, 403);
  assert.equal(preStart.json.code, 'contest_not_started');

  let events = (await admin.fetch('/api/admin/overview')).json.events;
  assert.ok(
    events.some(
      (ev) => ev.type === 'rejected_outside_window' && ev.contestantId === '1' && ev.actor === 'system'
    )
  );

  // Validation errors on admin mutations.
  const badStart = await admin.fetch('/api/admin/contest/schedule', {
    method: 'POST',
    body: { startAt: 'not-a-date', durationMinutes: 30 },
  });
  assert.equal(badStart.status, 400);
  const badDuration = await admin.fetch('/api/admin/contest/schedule', {
    method: 'POST',
    body: { startAt: new Date(Date.now() + 60_000).toISOString(), durationMinutes: 0 },
  });
  assert.equal(badDuration.status, 400);
  const endNotRunning = await admin.fetch('/api/admin/contest/end', { method: 'POST', body: {} });
  assert.equal(endNotRunning.status, 409);
  assert.equal(endNotRunning.json.code, 'contest_not_running');
  const extendNotRunning = await admin.fetch('/api/admin/contest/extend', {
    method: 'POST',
    body: { minutes: 5 },
  });
  assert.equal(extendNotRunning.status, 409);

  // Schedule a start ~1.2 seconds in the future and watch it auto-start.
  const startAtMs = Date.now() + 1200;
  const scheduled = await admin.fetch('/api/admin/contest/schedule', {
    method: 'POST',
    body: { startAt: new Date(startAtMs).toISOString(), durationMinutes: 5 },
  });
  assert.equal(scheduled.status, 200);
  assert.equal(scheduled.json.contest.phase, 'scheduled');
  assert.equal(scheduled.json.contest.startAt, startAtMs);

  const preStart2 = await c1.fetch('/api/judge', {
    method: 'POST',
    body: { problemId: 'assign-umbrella', language: 'python', code: UMBRELLA_PY, mode: 'run' },
  });
  assert.equal(preStart2.status, 403);
  assert.equal(preStart2.json.code, 'contest_not_started');

  let contestView = await c1.fetch('/api/contest');
  assert.equal(contestView.status, 200);
  assert.equal(contestView.json.contest.phase, 'scheduled');
  assert.equal(contestView.json.contestant.id, '1');
  assert.deepEqual(
    contestView.json.problems.map((p) => p.id),
    ['count-dominant-elements', 'assign-umbrella', 'make-network-connected']
  );
  for (const problem of contestView.json.problems) {
    assert.ok(Array.isArray(problem.statement.intro) && problem.statement.intro.length > 0);
    assert.ok(problem.starters && typeof problem.starters.python === 'string');
    assert.equal(problem.tests, undefined);
    assert.ok(!JSON.stringify(problem).includes('"expected"'));
  }

  let running = null;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const view = await c1.fetch('/api/contest');
    if (view.json.contest.phase === 'running') {
      running = view.json.contest;
      break;
    }
    await sleep(100);
  }
  assert.ok(running, 'scheduled contest should start automatically');
  assert.equal(running.startedAt, startAtMs);
  assert.equal(running.endsAt, startAtMs + 5 * 60_000);
  assert.equal(running.durationMinutes, 5);

  // Scheduling while running is refused.
  const scheduleRunning = await admin.fetch('/api/admin/contest/schedule', {
    method: 'POST',
    body: { startAt: new Date(Date.now() + 60_000).toISOString(), durationMinutes: 5 },
  });
  assert.equal(scheduleRunning.status, 409);
  assert.equal(scheduleRunning.json.code, 'contest_running');

  // Extend by 10 minutes and verify the end time moved.
  const extendBad = await admin.fetch('/api/admin/contest/extend', {
    method: 'POST',
    body: { minutes: 0 },
  });
  assert.equal(extendBad.status, 400);
  const extendBad2 = await admin.fetch('/api/admin/contest/extend', {
    method: 'POST',
    body: { minutes: 601 },
  });
  assert.equal(extendBad2.status, 400);

  const extended = await admin.fetch('/api/admin/contest/extend', {
    method: 'POST',
    body: { minutes: 10 },
  });
  assert.equal(extended.status, 200);
  assert.equal(extended.json.contest.phase, 'running');
  assert.equal(extended.json.contest.endsAt, startAtMs + 15 * 60_000);
  assert.equal(extended.json.contest.durationMinutes, 15);

  const eventsAfter = (await admin.fetch('/api/admin/overview')).json.events;
  assert.ok(eventsAfter.some((ev) => ev.type === 'contest_schedule' && ev.actor === 'admin'));
  assert.ok(eventsAfter.some((ev) => ev.type === 'contest_start'));
  assert.ok(eventsAfter.some((ev) => ev.type === 'contest_extend'));
});

test('anti-cheat events are whitelisted, logged with IP/User-Agent and counted', async () => {
  const paste = await c1.fetch('/api/events', {
    method: 'POST',
    headers: { 'User-Agent': 'CodeTrackTestBrowser/1.0' },
    body: { type: 'paste', detail: 'Pasted 123 characters' },
  });
  assert.equal(paste.status, 200);
  assert.equal(paste.json.ok, true);
  assert.equal(paste.json.violations.total, 1);
  assert.deepEqual(paste.json.violations.byType, { paste: 1 });

  const tab = await c1.fetch('/api/events', {
    method: 'POST',
    headers: { 'User-Agent': 'CodeTrackTestBrowser/1.0' },
    body: { type: 'tab_switch', detail: 'Page became hidden' },
  });
  assert.equal(tab.status, 200);
  assert.equal(tab.json.violations.total, 2);
  assert.equal(tab.json.violations.byType.tab_switch, 1);

  const badType = await c1.fetch('/api/events', {
    method: 'POST',
    body: { type: 'not_a_real_event', detail: 'x' },
  });
  assert.equal(badType.status, 400);
  assert.equal(badType.json.code, 'invalid_event');

  const contestView = await c1.fetch('/api/contest');
  assert.equal(contestView.json.violations.total, 2);
  assert.deepEqual(contestView.json.violations.byType, { paste: 1, tab_switch: 1 });

  const overview = await admin.fetch('/api/admin/overview');
  const pasteEvent = overview.json.events.find((ev) => ev.type === 'paste' && ev.contestantId === '1');
  assert.ok(pasteEvent);
  assert.equal(pasteEvent.actor, 'contestant');
  assert.equal(pasteEvent.contestantName, 'Finalist 1');
  assert.equal(pasteEvent.ip, '127.0.0.1');
  assert.equal(pasteEvent.userAgent, 'CodeTrackTestBrowser/1.0');
  assert.equal(pasteEvent.detail, 'Pasted 123 characters');
});

test('judging works while running, hides hidden tests and records submissions', async () => {
  // Wrong submission first, then an accepted one (creates a 20 minute penalty for finalist 1).
  const wrong = await c1.fetch('/api/judge', {
    method: 'POST',
    body: { problemId: 'assign-umbrella', language: 'python', code: 'print("None")\n', mode: 'submit' },
  });
  assert.equal(wrong.status, 200);
  assert.equal(wrong.json.verdict, 'wrong_answer');
  assert.equal(wrong.json.passed, 0);
  assert.equal(wrong.json.stoppedEarly, true);
  assert.equal(wrong.json.problemId, 'assign-umbrella');
  assert.equal(typeof wrong.json.submissionId, 'number');
  submissionIdC1Wrong = wrong.json.submissionId;

  const accepted = await c1.fetch('/api/judge', {
    method: 'POST',
    body: { problemId: 'assign-umbrella', language: 'python', code: UMBRELLA_PY, mode: 'submit' },
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.json.verdict, 'accepted');
  assert.equal(accepted.json.passed, 20);
  assert.equal(accepted.json.executed, 20);
  assert.equal(accepted.json.stoppedEarly, false);
  assert.equal(accepted.json.results.length, 20);
  const hiddenPassed = accepted.json.results.filter((r) => !r.sample);
  assert.equal(hiddenPassed.length, 18);
  for (const r of hiddenPassed) {
    assert.equal(r.status, 'accepted');
    assert.equal(r.input, undefined);
    assert.equal(r.expected, undefined);
  }
  assert.equal(typeof accepted.json.submissionId, 'number');
  submissionIdC1Accepted = accepted.json.submissionId;

  const view = await c1.fetch('/api/contest');
  assert.equal(view.json.submissions.length, 2);
  assert.ok(view.json.submissions.every((s) => s.code === undefined && s.contestantId === undefined));
  assert.deepEqual(
    view.json.submissions.map((s) => s.id).sort((a, b) => a - b),
    [submissionIdC1Wrong, submissionIdC1Accepted].sort((a, b) => a - b)
  );
  assert.ok(view.json.submissions.some((s) => s.verdict === 'accepted'));
  assert.ok(view.json.submissions.some((s) => s.verdict === 'wrong_answer'));

  const badProblem = await c1.fetch('/api/judge', {
    method: 'POST',
    body: { problemId: 'no-such-problem', language: 'python', code: 'print(1)', mode: 'run' },
  });
  assert.equal(badProblem.status, 400);
});

test('cross-contestant plagiarism raises a deduplicated alert; leaderboard and admin detail work', async () => {
  const c2Login = await c2.login(CONTESTANT_DEFS[1].code);
  assert.equal(c2Login.status, 200);

  const submit1 = await c2.fetch('/api/judge', {
    method: 'POST',
    body: { problemId: 'assign-umbrella', language: 'python', code: UMBRELLA_PY, mode: 'submit' },
  });
  assert.equal(submit1.status, 200);
  assert.equal(submit1.json.verdict, 'accepted');
  submissionIdC2 = submit1.json.submissionId;

  let overview = await admin.fetch('/api/admin/overview');
  assert.equal(overview.json.alerts.length, 1);
  const alert = overview.json.alerts[0];
  assert.equal(alert.type, 'code_similarity');
  assert.deepEqual(alert.contestantIds, ['1', '2']);
  assert.deepEqual(alert.contestantNames, ['Finalist 1', 'Finalist 2']);
  assert.equal(alert.problemId, 'assign-umbrella');
  assert.equal(alert.language, 'python');
  assert.ok(alert.similarity >= 0.85 && alert.similarity <= 1);
  assert.equal(alert.submissionIds.length, 2);
  assert.ok(alert.submissionIds.includes(submissionIdC2));

  // A second identical submission updates the existing alert instead of duplicating it.
  const submit2 = await c2.fetch('/api/judge', {
    method: 'POST',
    body: { problemId: 'assign-umbrella', language: 'python', code: UMBRELLA_PY, mode: 'submit' },
  });
  assert.equal(submit2.status, 200);
  assert.equal(submit2.json.verdict, 'accepted');
  overview = await admin.fetch('/api/admin/overview');
  assert.equal(overview.json.alerts.length, 1);
  assert.ok(overview.json.alerts[0].lastSubmissionIds.includes(submit2.json.submissionId));

  // Leaderboard: both solved 1 problem; finalist 2 has no wrong submit so ranks ahead.
  const lb = overview.json.leaderboard;
  assert.equal(lb[0].id, '2');
  assert.equal(lb[0].solved, 1);
  assert.equal(lb[1].id, '1');
  assert.equal(lb[1].solved, 1);
  assert.ok(lb[0].penaltyMinutes < lb[1].penaltyMinutes);
  assert.ok(lb[1].penaltyMinutes >= 20);
  assert.equal(lb[2].solved, 0);

  // Admin submissions list has metadata only; code is only available from detail endpoint.
  const listed = overview.json.submissions.find((s) => s.id === submissionIdC2);
  assert.ok(listed);
  assert.equal(listed.code, undefined);
  assert.equal(listed.contestantName, 'Finalist 2');
  assert.ok(listed.codeLength > 100);

  const detail = await admin.fetch(`/api/admin/submissions/${submissionIdC2}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.json.submission.id, submissionIdC2);
  assert.equal(detail.json.submission.code, UMBRELLA_PY);
  assert.equal(detail.json.submission.contestantName, 'Finalist 2');
  assert.equal(detail.json.submission.verdict, 'accepted');

  // Contestants cannot read admin submission details.
  const denied = await c1.fetch(`/api/admin/submissions/${submissionIdC2}`);
  assert.equal(denied.status, 401);

  const missing = await admin.fetch('/api/admin/submissions/999999');
  assert.equal(missing.status, 404);
  assert.equal(missing.json.code, 'submission_not_found');
  const invalid = await admin.fetch('/api/admin/submissions/not-a-number');
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.code, 'invalid_submission_id');

  // Unknown admin fixtures / routes return descriptive errors.
  const unknownContestant = await admin.fetch('/api/admin/contestants/99/reset-session', {
    method: 'POST',
    body: {},
  });
  assert.equal(unknownContestant.status, 404);
  assert.equal(unknownContestant.json.code, 'unknown_contestant');
  const unknownRoute = await admin.fetch('/api/admin/does-not-exist', { method: 'POST', body: {} });
  assert.equal(unknownRoute.status, 404);
});

test('locking a contestant blocks contest, judging, events and sign-in until unlocked', async () => {
  const block = await admin.fetch('/api/admin/contestants/2/block', {
    method: 'POST',
    body: { blocked: true },
  });
  assert.equal(block.status, 200);
  assert.equal(block.json.contestant.blocked, true);

  const deniedContest = await c2.fetch('/api/contest');
  assert.equal(deniedContest.status, 403);
  assert.equal(deniedContest.json.code, 'blocked');

  const deniedJudge = await c2.fetch('/api/judge', {
    method: 'POST',
    body: { problemId: 'assign-umbrella', language: 'python', code: UMBRELLA_PY, mode: 'run' },
  });
  assert.equal(deniedJudge.status, 403);
  assert.equal(deniedJudge.json.code, 'blocked');

  const deniedEvents = await c2.fetch('/api/events', {
    method: 'POST',
    body: { type: 'paste', detail: 'x' },
  });
  assert.equal(deniedEvents.status, 403);
  assert.equal(deniedEvents.json.code, 'blocked');

  const newDevice = makeClient(app.baseUrl);
  const deniedLogin = await newDevice.login(CONTESTANT_DEFS[1].code);
  assert.equal(deniedLogin.status, 403);
  assert.equal(deniedLogin.json.code, 'blocked');

  const badBlock = await admin.fetch('/api/admin/contestants/2/block', {
    method: 'POST',
    body: { blocked: 'yes' },
  });
  assert.equal(badBlock.status, 400);

  let overview = await admin.fetch('/api/admin/overview');
  assert.equal(overview.json.contestants[1].blocked, true);
  assert.ok(
    overview.json.events.some((ev) => ev.type === 'contestant_locked' && ev.actor === 'admin')
  );

  const unblock = await admin.fetch('/api/admin/contestants/2/block', {
    method: 'POST',
    body: { blocked: false },
  });
  assert.equal(unblock.status, 200);
  assert.equal(unblock.json.contestant.blocked, false);

  const restored = await c2.fetch('/api/contest');
  assert.equal(restored.status, 200);
  assert.equal(restored.json.contestant.id, '2');
  overview = await admin.fetch('/api/admin/overview');
  assert.ok(overview.json.events.some((ev) => ev.type === 'contestant_unlocked'));
});

test('admin can toggle anti-cheat settings and defaults are all enabled', async () => {
  let overview = await admin.fetch('/api/admin/overview');
  assert.deepEqual(overview.json.contest.settings, {
    requireFullscreen: true,
    blockPaste: true,
    singleDevice: true,
  });

  const toggle = await admin.fetch('/api/admin/contest/settings', {
    method: 'POST',
    body: { requireFullscreen: false },
  });
  assert.equal(toggle.status, 200);
  assert.deepEqual(toggle.json.contest.settings, {
    requireFullscreen: false,
    blockPaste: true,
    singleDevice: true,
  });

  const view = await c1.fetch('/api/contest');
  assert.equal(view.json.contest.settings.requireFullscreen, false);

  const invalid = await admin.fetch('/api/admin/contest/settings', {
    method: 'POST',
    body: { blockPaste: 'nope' },
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.code, 'invalid_setting');

  const restore = await admin.fetch('/api/admin/contest/settings', {
    method: 'POST',
    body: { requireFullscreen: true, blockPaste: true, singleDevice: true },
  });
  assert.equal(restore.status, 200);
  assert.equal(restore.json.contest.settings.requireFullscreen, true);

  overview = await admin.fetch('/api/admin/overview');
  assert.ok(overview.json.events.some((ev) => ev.type === 'settings_update' && ev.actor === 'admin'));
});

test('ending, immediate past-start, and full reset lifecycle on a fresh server', async () => {
  const fresh = await startApp();
  try {
    const freshAdmin = makeClient(fresh.baseUrl);
    assert.equal((await freshAdmin.adminLogin()).status, 200);
    const freshC = makeClient(fresh.baseUrl);
    assert.equal((await freshC.login(CONTESTANT_DEFS[4].code)).status, 200);

    const started = await freshAdmin.fetch('/api/admin/contest/start', {
      method: 'POST',
      body: { durationMinutes: 2 },
    });
    assert.equal(started.status, 200);
    assert.equal(started.json.contest.phase, 'running');
    assert.equal(started.json.contest.durationMinutes, 2);
    assert.equal(
      started.json.contest.endsAt - started.json.contest.startedAt,
      2 * 60 * 1000
    );

    const startAgain = await freshAdmin.fetch('/api/admin/contest/start', {
      method: 'POST',
      body: { durationMinutes: 2 },
    });
    assert.equal(startAgain.status, 409);
    assert.equal(startAgain.json.code, 'contest_running');

    const ended = await freshAdmin.fetch('/api/admin/contest/end', {
      method: 'POST',
      body: {},
    });
    assert.equal(ended.status, 200);
    assert.equal(ended.json.contest.phase, 'ended');
    assert.ok(ended.json.contest.endedAt <= ended.json.contest.endsAt);

    const afterEnd = await freshC.fetch('/api/judge', {
      method: 'POST',
      body: { problemId: 'assign-umbrella', language: 'python', code: UMBRELLA_PY, mode: 'submit' },
    });
    assert.equal(afterEnd.status, 403);
    assert.equal(afterEnd.json.code, 'contest_ended');

    const endAgain = await freshAdmin.fetch('/api/admin/contest/end', {
      method: 'POST',
      body: {},
    });
    assert.equal(endAgain.status, 409);

    // Scheduling in the past starts immediately.
    const pastStartMs = Date.now() - 5000;
    const past = await freshAdmin.fetch('/api/admin/contest/schedule', {
      method: 'POST',
      body: { startAt: new Date(pastStartMs).toISOString(), durationMinutes: 1 },
    });
    assert.equal(past.status, 200);
    assert.equal(past.json.contest.phase, 'running');
    assert.equal(past.json.contest.startedAt, pastStartMs);

    await freshC.fetch('/api/events', { method: 'POST', body: { type: 'copy', detail: 'x' } });

    const noConfirm = await freshAdmin.fetch('/api/admin/contest/reset', {
      method: 'POST',
      body: {},
    });
    assert.equal(noConfirm.status, 400);
    assert.equal(noConfirm.json.code, 'confirm_required');

    const reset = await freshAdmin.fetch('/api/admin/contest/reset', {
      method: 'POST',
      body: { confirm: true },
    });
    assert.equal(reset.status, 200);
    assert.equal(reset.json.contest.phase, 'idle');
    assert.equal(reset.json.contest.startAt, null);

    const overview = await freshAdmin.fetch('/api/admin/overview');
    assert.equal(overview.status, 200);
    assert.equal(overview.json.totals.submissions, 0);
    assert.equal(overview.json.totals.alerts, 0);
    assert.equal(overview.json.alerts.length, 0);
    assert.equal(overview.json.contestants.every((c) => !c.sessionActive && !c.blocked), true);
    assert.deepEqual(overview.json.totals.events, 1);
    assert.equal(overview.json.events[0].type, 'contest_reset');

    const oldSession = await freshC.fetch('/api/contest');
    assert.equal(oldSession.status, 401);
    assert.equal(oldSession.json.code, 'session_ended');
  } finally {
    await fresh.close();
  }
});

test('rate limits: judge cooldowns, one in-flight judge, and login failure throttling', async () => {
  const limited = await startApp({ cooldowns: { runMs: 150, submitMs: 350 } });
  try {
    const a = makeClient(limited.baseUrl);
    assert.equal((await a.adminLogin()).status, 200);
    assert.equal(
      (
        await a.fetch('/api/admin/contest/start', {
          method: 'POST',
          body: { durationMinutes: 10 },
        })
      ).status,
      200
    );

    const c = makeClient(limited.baseUrl);
    assert.equal((await c.login(CONTESTANT_DEFS[4].code)).status, 200);

    const runBody = {
      problemId: 'assign-umbrella',
      language: 'python',
      code: UMBRELLA_PY,
      mode: 'run',
    };
    const run1 = await c.fetch('/api/judge', { method: 'POST', body: runBody });
    assert.equal(run1.status, 200);
    assert.equal(run1.json.verdict, 'accepted');
    assert.equal(run1.json.total, 2);

    const run2 = await c.fetch('/api/judge', { method: 'POST', body: runBody });
    assert.equal(run2.status, 429);
    assert.equal(run2.json.code, 'rate_limited');
    assert.ok(run2.json.retryAfterMs > 0 && run2.json.retryAfterMs <= 150);
    assert.ok(Number(run2.headers.get('retry-after')) >= 1);

    await sleep(200);
    const run3 = await c.fetch('/api/judge', { method: 'POST', body: runBody });
    assert.equal(run3.status, 200);

    const submitBody = {
      problemId: 'assign-umbrella',
      language: 'python',
      code: UMBRELLA_PY,
      mode: 'submit',
    };
    const submit1 = await c.fetch('/api/judge', { method: 'POST', body: submitBody });
    assert.equal(submit1.status, 200);
    assert.equal(submit1.json.verdict, 'accepted');

    const submit2 = await c.fetch('/api/judge', { method: 'POST', body: submitBody });
    assert.equal(submit2.status, 429);
    assert.ok(submit2.json.retryAfterMs > 0 && submit2.json.retryAfterMs <= 350);

    await sleep(400);
    const submit3 = await c.fetch('/api/judge', { method: 'POST', body: submitBody });
    assert.equal(submit3.status, 200);

    // Only one judge job per contestant at a time.
    await sleep(400);
    const slow = {
      problemId: 'assign-umbrella',
      language: 'python',
      code: 'import time\ntime.sleep(1.2)\nprint("None")\n',
      mode: 'submit',
    };
    const slowPromise = c.fetch('/api/judge', { method: 'POST', body: slow });
    await sleep(200);
    const concurrent = await c.fetch('/api/judge', { method: 'POST', body: submitBody });
    assert.equal(concurrent.status, 409);
    assert.equal(concurrent.json.code, 'judge_in_progress');
    const slowResult = await slowPromise;
    assert.equal(slowResult.status, 200);
    assert.equal(slowResult.json.verdict, 'wrong_answer');

    // Login failure throttling: 20 bad attempts per IP, even a valid code is then refused.
    const attacker = makeClient(limited.baseUrl);
    for (let i = 0; i < 20; i += 1) {
      const attempt = await attacker.login(`WRONG-${i}`);
      assert.equal(attempt.status, 401);
    }
    const blockedAttempt = await attacker.login(CONTESTANT_DEFS[4].code);
    assert.equal(blockedAttempt.status, 429);
    assert.equal(blockedAttempt.json.code, 'too_many_attempts');

    // Admin logins use a separate throttle bucket.
    const admin2 = makeClient(limited.baseUrl);
    assert.equal((await admin2.adminLogin()).status, 200);
    const adminAttacker = makeClient(limited.baseUrl);
    for (let i = 0; i < 20; i += 1) {
      const attempt = await adminAttacker.adminLogin(ADMIN_EMAIL, `wrong-${i}`);
      assert.equal(attempt.status, 401);
    }
    const adminBlocked = await adminAttacker.adminLogin(ADMIN_EMAIL, ADMIN_PASSWORD);
    assert.equal(adminBlocked.status, 429);
    assert.equal(adminBlocked.json.code, 'too_many_attempts');
  } finally {
    await limited.close();
  }
});

test('contest state, submissions, events and sessions persist across restarts', async () => {
  const dir = tempDir();
  let first = null;
  let second = null;
  try {
    first = await startApp({ dataDir: dir });
    const a1 = makeClient(first.baseUrl);
    assert.equal((await a1.adminLogin()).status, 200);
    const c = makeClient(first.baseUrl);
    assert.equal((await c.login(CONTESTANT_DEFS[5].code)).status, 200);
    const started = await a1.fetch('/api/admin/contest/start', {
      method: 'POST',
      body: { durationMinutes: 30 },
    });
    assert.equal(started.status, 200);
    const contestantCookie = c.cookie;
    const adminCookie = a1.cookie;

    const sub = await c.fetch('/api/judge', {
      method: 'POST',
      body: { problemId: 'assign-umbrella', language: 'python', code: UMBRELLA_PY, mode: 'submit' },
    });
    assert.equal(sub.status, 200);
    assert.equal(sub.json.verdict, 'accepted');
    assert.equal(
      (
        await c.fetch('/api/events', {
          method: 'POST',
          body: { type: 'paste', detail: 'Pasted during restart test' },
        })
      ).status,
      200
    );

    await first.close(false);
    first = null;

    const stateFile = path.join(dir, 'state.json');
    const sessionsFile = path.join(dir, 'sessions.json');
    assert.equal(fs.statSync(stateFile).mode & 0o777, 0o600);
    assert.equal(fs.statSync(sessionsFile).mode & 0o777, 0o600);
    const stateRaw = fs.readFileSync(stateFile, 'utf8');
    const sessionsRaw = fs.readFileSync(sessionsFile, 'utf8');
    assert.ok(!stateRaw.includes(ADMIN_PASSWORD));
    const rawToken = contestantCookie.slice(contestantCookie.indexOf('=') + 1);
    assert.ok(rawToken.length >= 32);
    assert.ok(!sessionsRaw.includes(rawToken), 'sessions file must store hashes, not raw tokens');
    assert.ok(sessionsRaw.includes(contest.hashToken(rawToken)));

    second = await startApp({ dataDir: dir });
    const c2 = makeClient(second.baseUrl);
    c2.cookie = contestantCookie;
    const a2 = makeClient(second.baseUrl);
    a2.cookie = adminCookie;

    const view = await c2.fetch('/api/contest');
    assert.equal(view.status, 200);
    assert.equal(view.json.contest.phase, 'running');
    assert.equal(view.json.contestant.id, '6');
    assert.equal(view.json.submissions.length, 1);
    assert.equal(view.json.submissions[0].verdict, 'accepted');
    assert.equal(view.json.violations.total, 1);

    const overview = await a2.fetch('/api/admin/overview');
    assert.equal(overview.status, 200);
    assert.equal(overview.json.contest.phase, 'running');
    assert.equal(overview.json.contest.durationMinutes, 30);
    assert.equal(overview.json.totals.submissions, 1);
    assert.ok(overview.json.submissions.some((s) => s.contestantId === '6' && s.verdict === 'accepted'));
    assert.ok(overview.json.events.some((ev) => ev.type === 'paste' && ev.contestantId === '6'));
    const row = overview.json.leaderboard.find((r) => r.id === '6');
    assert.equal(row.solved, 1);
    assert.ok(row.penaltyMinutes >= 0);

    const stillRunning = await a2.fetch('/api/admin/contest/start', {
      method: 'POST',
      body: { durationMinutes: 30 },
    });
    assert.equal(stillRunning.status, 409);
    assert.equal(stillRunning.json.code, 'contest_running');
  } finally {
    if (first) {
      await first.close(false).catch(() => {});
    }
    if (second) await second.close(false).catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
