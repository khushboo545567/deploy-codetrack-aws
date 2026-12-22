# CodeTrack — Finals Contest Platform

A local, LeetCode-style coding contest platform: 10 finalists compete on 3 problems with a live
timer, a sandboxed subprocess judge, an organizer control room and an anti-cheating suite. Zero npm
dependencies — just Node.js 18+, Python 3, `g++` (for C++) and a JDK (for Java).

## Quick start

```bash
npm start          # serves http://localhost:3000 (127.0.0.1 by default)
npm test           # judge suite (18 tests) + contest suite (14 tests)
npm run setup:jdk  # optional: fetch Temurin JDK 21 into .tools/jdk if Java is missing

# Expose on the LAN so finalists can connect:
HOST=0.0.0.0 PORT=3000 npm start
```

- Contestant page: `http://<host>:3000/`
- Organizer panel: `http://<host>:3000/admin`

Environment variables: `PORT` (default `3000`), `HOST` (default `127.0.0.1`),
`CODETRACK_DATA_DIR` (default `./data`), and `TRUST_PROXY=1` if you run behind a reverse proxy and
want `X-Forwarded-For` used for client IP logging.

## Credentials

All credentials are hardcoded server-side in `contest.js` and never sent to non-admin clients.

**Organizer panel** (`/admin`)

| Field | Value |
| --- | --- |
| Email | `hp15spraveen@gmail.com` |
| Password | `CT-Finals#9xK4pR2v` |

**Contestant access codes** (10 finalists, one code each)

| Finalist | Access code |
| --- | --- |
| Finalist 1 | `CT-7F6B-274B` |
| Finalist 2 | `CT-M95G-2ZR7` |
| Finalist 3 | `CT-EN32-EVEX` |
| Finalist 4 | `CT-ZRCG-V3KH` |
| Finalist 5 | `CT-BWEK-BFDA` |
| Finalist 6 | `CT-YQY4-NN7Q` |
| Finalist 7 | `CT-KGTE-Z9DB` |
| Finalist 8 | `CT-XHEH-Q5P2` |
| Finalist 9 | `CT-JSA3-ZD6Q` |
| Finalist 10 | `CT-H8UE-AV2K` |

Sign-in normalizes codes: case is ignored and dashes/spaces are optional
(`ct 7f6b 274b` works). To rotate codes or the admin password, edit
`ADMIN_PASSWORD` / `CONTESTANT_DEFS` at the top of `contest.js`, restart the server and use
**Reset contest** in the admin panel (or delete `data/`).

## How the contest works

1. **Organizer signs in** at `/admin` and schedules a start time + duration (minutes), or clicks
   **Start now**. Scheduled contests start automatically on the server clock; when time runs out the
   contest ends automatically. The organizer can **Extend**, **End now**, or **Reset** the contest at
   any time.
2. **Finalists sign in** at `/` with their access code. Before the contest starts, between schedule
   and start, and after it ends, the workspace is locked behind an overlay showing the countdown.
   When the contest starts, the overlay unlocks automatically.
3. **The workspace** has three problem tabs (Count Dominant Elements, Assign Umbrella on Rainy Days,
   Number of Operations to Make Network Connected),
   rendered statements, four languages (Python 3, JavaScript/Node.js, C++17, Java), and Run samples /
   Submit buttons. Code is saved per finalist, problem and language in `localStorage`.
4. **Scoring** uses an ICPC-style leaderboard: most problems solved first, then lowest penalty
   (time from contest start to acceptance + 20 minutes per wrong submission before acceptance).
5. **Plagiarism detection** compares every submission against other finalists' latest submission for
   the same problem and language using 5-token shingle Jaccard similarity (comments/strings
   stripped, threshold 85%, minimum 30 tokens). Alerts appear in the organizer panel with the two
   finalists, problem, language, similarity and submission IDs; deduplicated per pair/problem.

### Problems

| # | Title | Difficulty | Summary |
| --- | --- | --- | --- |
| 1 | Count Dominant Elements | Easy | Count elements greater than or equal to the average of their immediate neighbors |
| 2 | Assign Umbrella on Rainy Days | Easy | Simulate who receives the shared umbrella each day (`Alice`, `Bob`, or `None`) |
| 3 | Number of Operations to Make Network Connected | Medium | Minimum cable moves to connect `n` computers using union-find, or `-1` |

Each problem has 20 tests: 3 public samples for problems 1 and 3 (2 for problem 2) and hidden tests
covering edge cases plus large performance cases (e.g. 100,000-computer networks with 100,000
cables). Passing hidden tests never leak their inputs or expected outputs; failing tests reveal
details to help debugging.

## Anti-cheating suite

Everything is enabled by default (`requireFullscreen`, `blockPaste`, `singleDevice` are all `true`).

| Area | Behaviour |
| --- | --- |
| Contest window enforcement | `/api/judge` is rejected (403 `contest_not_started` / `contest_ended`) outside the running window and logged as `rejected_outside_window` |
| Clipboard blocking | Paste, copy, cut, drag-start/drop and right-click are blocked during the contest and reported (`paste`, `copy`, `cut`, `drag_drop`, `context_menu`); can be disabled with the `blockPaste` admin toggle |
| Tab / focus monitoring | `visibilitychange` → `tab_switch`; window blur → `window_blur`; fullscreen exit → `fullscreen_exit`; all sent to `/api/events` with IP and User-Agent |
| Fullscreen enforcement | While `requireFullscreen` is on, leaving fullscreen locks the workspace with an overlay until fullscreen is restored; exit is recorded |
| One device per code | While `singleDevice` is on, a second browser signing in with the same code gets HTTP 409 `already_signed_in` until the organizer uses **Reset session** (or the contest is reset) |
| Multi-tab detection | `BroadcastChannel` per contestant detects a second tab; the second tab locks itself and reports `multi_tab` |
| Devtools / screenshot shortcuts | `F12`, `Ctrl/Cmd+Shift+I/J/C/K`, `Ctrl/Cmd+U/S/P` are blocked and logged (`devtools_shortcut`); `PrintScreen` logs `screenshot_attempt` |
| Rate limits | Per-contestant judge cooldown (run 1.5 s, submit 10 s → HTTP 429 with `retryAfterMs` / `Retry-After`), one in-flight judge job per contestant (409 `judge_in_progress`), and login throttling (20 failures per IP per scope per 5 minutes → 429 `too_many_attempts`) |
| Hidden-test protection | Public problem payloads contain statements/starters only; hidden test inputs/expected outputs stay on the server |
| Cross-contestant similarity | Automatic plagiarism alerts on submit (see above) |
| Organizer controls | Lock/unlock a contestant (403 `blocked` on all contestant APIs), reset a contestant's session/device lock, reset the whole contest, toggle anti-cheat policy |
| Audit trail | Events (violations, admin actions, contest clock changes, rejected submissions) logged with timestamps, IP and User-Agent; visible in the admin activity log |
| Server-side sessions | Random 32-byte token in an `HttpOnly; SameSite=Lax` cookie (`ct_session`, 24 h TTL); only its SHA-256 hash is stored on disk |
| Watermark | Browser displays a tiled watermark with the contestant's name and ID over the workspace |

When `singleDevice` is turned off, signing in on a second device replaces the previous session and
logs `session_replaced`.

### Organizer panel

`/admin` provides:

- **Contest control** — schedule start (local date/time input) + duration, Start now, End now,
  Extend by N minutes, Reset contest (requires confirmation; wipes submissions, violations, alerts
  and sessions).
- **Anti-cheat policy** — fullscreen enforcement, clipboard blocking, one-device lock toggles.
- **Leaderboard** — live ranks, solved, penalty, last accepted, submissions, violations, online
  status.
- **Contestants** — code, live session/online state, last IP/User-Agent, submit/run counts, flags,
  reset-session and lock/unlock buttons.
- **Plagiarism alerts**, **Submissions** (metadata; click **View code** to open the code modal), and
  **Activity & violation log**.
- Auto-refreshes every 5 seconds and ticks the contest countdown locally using the server clock.

## Judge

| Aspect | Details |
| --- | --- |
| Execution | Each test spawns a fresh process in the submission's temporary directory, gets the test input on stdin and is killed after it exits (process group) |
| Languages | Python 3 (`python3 -I main.py`), JavaScript (`node --max-old-space-size=256 main.js`), C++17 (`g++ -std=c++17 -O2 main.cpp` → `./solution`), Java (`javac -d . Main.java` → `java -Xmx256m -cp . Main`) |
| Compilation | C++ and Java are compiled once per submission (15 s limit). A failed compile returns `compile_error` with compiler diagnostics and runs no tests |
| Time limit | 3 s wall clock and 3 s CPU per test |
| Memory limit | 512 MB for Python/C++ (`ulimit -v`), 256 MB heap for Node.js (`--max-old-space-size`) and Java (`-Xmx`); no `ulimit -v` for JVM/Node since they reserve large virtual address spaces |
| Output limit | 8 MB of stdout per test |
| Comparison | Token by token, so trailing spaces, `\r\n` and blank lines are ignored |
| Verdicts | `accepted`, `wrong_answer`, `compile_error`, `runtime_error`, `time_limit_exceeded`, `memory_limit_exceeded`, `output_limit_exceeded`, `internal_error` |
| `run` mode | Runs the 3 sample tests, reports all of them |
| `submit` mode | Compiles (if needed) and runs the full 10-test suite, stopping at the first failing test |
| Details | Input/expected/output/stderr returned for sample tests and failing tests; hidden tests that pass do not leak data |

### API

Public:

- `GET /api/config` — first problem (`count-dominant-elements`) meta, `problems` metadata, detected
  `languages`, `sampleCount` (3), `testCount` (20)
- `POST /api/auth/login` — body `{ "code": "CT-..." }`; sets session cookie
- `POST /api/auth/logout`
- `POST /api/admin/login` — body `{ "email", "password" }`; sets admin session cookie
- `POST /api/admin/logout`
- `GET /api/session` — who is signed in on this browser

Contestant (session cookie required):

- `GET /api/contest` — contest phase/clock/settings, contestant info, public problems (statements +
  starters), own submissions, violation counts, available languages
- `POST /api/events` — body `{ "type", "detail" }`; allowed types: `paste`, `copy`, `cut`,
  `context_menu`, `drag_drop`, `tab_switch`, `window_blur`, `fullscreen_exit`, `multi_tab`,
  `devtools_shortcut`, `screenshot_attempt`
- `POST /api/judge` — body `{ "problemId", "language", "code", "mode": "run" | "submit" }`; only
  allowed while the contest is running and the contestant is not locked; returns `verdict`,
  `passed`, `executed`, `total`, `stoppedEarly`, `timeMs`, `results`, `submissionId`, and
  `compileError` on compile errors

Organizer (admin session cookie required):

- `GET /api/admin/overview` — contest state, leaderboard, contestants (IP/UA/session/stats), alerts,
  submission metadata, activity log
- `GET /api/admin/submissions/:id` — full submission including code
- `POST /api/admin/contest/schedule` — `{ "startAt": ISO string or ms, "durationMinutes": 1..1440 }`
- `POST /api/admin/contest/start` — `{ "durationMinutes"? }`
- `POST /api/admin/contest/end`
- `POST /api/admin/contest/extend` — `{ "minutes": 1..600 }`
- `POST /api/admin/contest/settings` — any of `requireFullscreen`, `blockPaste`, `singleDevice`
  (booleans)
- `POST /api/admin/contest/reset` — `{ "confirm": true }`
- `POST /api/admin/contestants/:id/reset-session`
- `POST /api/admin/contestants/:id/block` — `{ "blocked": true | false }`

Errors are JSON `{ "error": "...", "code": "..." }`; notable codes include `not_authenticated`,
`session_ended`, `admin_required`, `blocked`, `already_signed_in`, `contest_not_running`,
`contest_not_started`, `contest_ended`, `judge_in_progress`, `rate_limited`,
`too_many_attempts`, `invalid_event`.

## Persistence

State is stored as JSON under `CODETRACK_DATA_DIR` (default `./data`):

- `state.json` — contest configuration/settings, contestant records, submissions (including code),
  events, alerts; written atomically with mode `0600`.
- `sessions.json` — active admin/contestant sessions keyed by SHA-256 token hash (raw tokens are
  never written to disk); mode `0600`.

Contest phase, submissions, events, alerts, sessions and admin policy survive restarts. Use the
admin **Reset contest** button (or stop the server and remove `data/`) for a clean event. The
`data/` directory is git-ignored and Docker-excluded.

## Docker

```bash
docker compose up -d --build    # http://localhost:3000 and /admin
```

The container runs as an unprivileged `node` user with a read-only root filesystem, dropped
capabilities and a `/tmp` tmpfs. Contest data is kept on the named volume `codetrack-data` mounted
at `/app/data` (writable by `node`), so `docker compose up -d --build` redeploys keep the contest
state.

## Java toolchain

The judge looks for Java in this order: `CODETRACK_JAVA_HOME`, `JAVA_HOME`, a project-local JDK at
`.tools/jdk`, then `javac`/`java` on `PATH`. Only languages whose toolchain is actually detected
are offered in the page; C++ and Java simply stay hidden if `g++` or a JDK is missing.

If you don't have root or a JDK installed, run `npm run setup:jdk`. It downloads a Temurin JDK
(Linux/macOS, x64/arm64) into `.tools/jdk` (ignored by git) — no sudo required. Use
`JDK_VERSION=17 npm run setup:jdk` to pick a different major version. Restart the server after
installing.

## Project layout

```
server.js              Zero-dependency HTTP server, auth, cookies, routes, rate limits, static files
contest.js             Credentials, sessions, contest clock, persistence, events, blocking,
                       plagiarism detection, leaderboard and admin views
judge.js               Language toolchains, compile step, subprocess runner, resource limits,
                       output comparison and verdicts
problems.js            3 problems: statements, starters per language, 20 tests each, references
public/index.html      Contestant page (sign-in gate, tabs, editor, overlays)
public/app.js          Editor, judging UI, anti-cheat listeners, session/contest polling
public/styles.css      Dark responsive layout shared by both pages
public/admin.html      Organizer control room markup
public/admin.js        Organizer dashboard logic and API calls
public/admin.css       Admin dashboard styles
scripts/install-jdk.sh Downloads a Temurin JDK into .tools/jdk when no system Java exists
test/judge.test.js     node:test end-to-end suite for the judge (authenticated, active contest)
test/contest.test.js   node:test suite for contest core, auth, anti-cheat, API, persistence
data/                  Runtime state (git-ignored; created automatically)
```

`.tools/jdk` (created by `npm run setup:jdk`) is machine-local and git-ignored.

## Adding another problem

1. Add an entry to `problems` in `problems.js` with `id`, `title`, `difficulty`, `statement`
   (`intro`, `input`, `output`, `examples`, `constraints`), `starters` for each language, and a
   `tests` array of `{ name, sample, input, expected }`.
2. It automatically appears as a new problem tab for contestants and in `/api/config`'s `problems`
   metadata. The contestant page renders the statement from `statement`.

## Notes and limitations

- This is a **local contest judge**, not a hardened sandbox. It limits CPU, memory, time and output,
  but submitted code runs as your server user with your filesystem access. Only expose it to your
  finalists on a trusted network.
- Anti-cheat runs in the browser and is deterrence + logging, not a security boundary: a determined
  contestant could disable JavaScript, so review the activity log and plagiarism alerts. The server
  does enforce auth, contest windows, locked codes, rate limits, one-device sessions and hidden
  tests.
- Resource limits use `bash`'s `ulimit` and process groups, so the server expects a Linux/POSIX
  environment with `bash`, `python3` and `node` on `PATH`. C++ additionally needs `g++`; Java needs
  a JDK.
- Java is run with `-Xmx256m` and no `ulimit -v`; Node.js is handled the same way. Python and C++
  get a hard `ulimit -v` of 512 MB.
- Detected toolchains are cached at server start; restart the server after installing `g++` or a
  JDK.
- Hidden tests are generated deterministically (seeded PRNG) at startup, so results are identical
  across runs.
