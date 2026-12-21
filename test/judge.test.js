'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createAppServer } = require('../server');
const { ADMIN_EMAIL, ADMIN_PASSWORD, CONTESTANT_DEFS } = require('../contest');
const { availableLanguages } = require('../judge');

function hasLanguage(id) {
  return availableLanguages().some((language) => language.id === id);
}

const PYTHON_CORRECT = `import sys


def solve():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    intervals = []
    for i in range(n):
        intervals.append((int(data[1 + 2 * i]), int(data[2 + 2 * i])))
    intervals.sort()
    merged = []
    for l, r in intervals:
        if merged and l <= merged[-1][1]:
            if r > merged[-1][1]:
                merged[-1][1] = r
        else:
            merged.append([l, r])
    out = [str(len(merged))]
    out.extend(f"{l} {r}" for l, r in merged)
    sys.stdout.write("\\n".join(out) + "\\n")


if __name__ == "__main__":
    solve()
`;

const JS_CORRECT = `'use strict';
const fs = require('fs');

function solve() {
  const data = fs.readFileSync(0, 'utf8').trim().split(/\\s+/);
  const n = Number(data[0]);
  const intervals = [];
  for (let i = 0; i < n; i += 1) {
    intervals.push([Number(data[1 + 2 * i]), Number(data[2 + 2 * i])]);
  }
  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const [l, r] of intervals) {
    const last = merged[merged.length - 1];
    if (last && l <= last[1]) {
      if (r > last[1]) last[1] = r;
    } else {
      merged.push([l, r]);
    }
  }
  let out = String(merged.length);
  for (const [l, r] of merged) out += \`\\n\${l} \${r}\`;
  process.stdout.write(out + '\\n');
}

solve();
`;

const CPP_CORRECT = `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    int n;
    if (!(cin >> n)) return 0;
    vector<pair<long long, long long>> intervals(n);
    for (int i = 0; i < n; i++) {
        cin >> intervals[i].first >> intervals[i].second;
    }
    sort(intervals.begin(), intervals.end());

    vector<pair<long long, long long>> merged;
    for (auto [l, r] : intervals) {
        if (!merged.empty() && l <= merged.back().second) {
            merged.back().second = max(merged.back().second, r);
        } else {
            merged.push_back({l, r});
        }
    }

    cout << merged.size() << '\\n';
    for (auto [l, r] : merged) cout << l << ' ' << r << '\\n';
    return 0;
}
`;

const JAVA_CORRECT = `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws IOException {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        StringBuilder sb = new StringBuilder();

        int n = -1;
        String line;
        while (n < 0 && (line = in.readLine()) != null) {
            line = line.trim();
            if (!line.isEmpty()) n = Integer.parseInt(line);
        }

        long[][] intervals = new long[n][2];
        int count = 0;
        while (count < n && (line = in.readLine()) != null) {
            line = line.trim();
            if (line.isEmpty()) continue;
            StringTokenizer st = new StringTokenizer(line);
            intervals[count][0] = Long.parseLong(st.nextToken());
            intervals[count][1] = Long.parseLong(st.nextToken());
            count++;
        }

        Arrays.sort(intervals, (a, b) -> a[0] != b[0] ? Long.compare(a[0], b[0]) : Long.compare(a[1], b[1]));

        long[][] merged = new long[n][2];
        int m = 0;
        for (long[] iv : intervals) {
            if (m > 0 && iv[0] <= merged[m - 1][1]) {
                if (iv[1] > merged[m - 1][1]) merged[m - 1][1] = iv[1];
            } else {
                merged[m][0] = iv[0];
                merged[m][1] = iv[1];
                m++;
            }
        }

        sb.append(m).append('\\n');
        for (int i = 0; i < m; i++) {
            sb.append(merged[i][0]).append(' ').append(merged[i][1]).append('\\n');
        }
        System.out.print(sb);
    }
}
`;

let server;
let baseUrl;
let dataDir;
let contestantCookie;
let adminCookie;

function cookieFrom(response) {
  const header = response.headers.get('set-cookie');
  assert.ok(header, 'expected a Set-Cookie header');
  return header.split(';')[0];
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codetrack-judge-'));
  server = createAppServer({ dataDir, cooldowns: { runMs: 0, submitMs: 0 } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: CONTESTANT_DEFS[0].code }),
  });
  assert.equal(login.status, 200);
  contestantCookie = cookieFrom(login);

  const adminLogin = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  assert.equal(adminLogin.status, 200);
  adminCookie = cookieFrom(adminLogin);

  const startContest = await fetch(`${baseUrl}/api/admin/contest/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ durationMinutes: 90 }),
  });
  assert.equal(startContest.status, 200);
});

after(async () => {
  await new Promise((resolve) => {
    server.close(resolve);
    // fetch() keeps connections alive; drop them so the server can close.
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  });
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function postJudge(body) {
  const response = await fetch(`${baseUrl}/api/judge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: contestantCookie },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const json = await response.json();
  return { status: response.status, json };
}

test('config endpoint exposes problem, languages and test counts', async () => {
  const response = await fetch(`${baseUrl}/api/config`);
  assert.equal(response.status, 200);
  const config = await response.json();
  assert.equal(config.problem.id, 'merge-intervals');
  assert.equal(config.sampleCount, 3);
  assert.equal(config.testCount, 10);
  // Only toolchains that are actually available are advertised, in a stable order.
  assert.deepEqual(
    config.languages.map((l) => l.id),
    availableLanguages().map((l) => l.id)
  );
  const ids = config.languages.map((l) => l.id);
  assert.ok(ids.includes('python'));
  assert.ok(ids.includes('javascript'));
  assert.ok(ids.includes('cpp') || !hasLanguage('cpp'));
  assert.ok(ids.includes('java') || !hasLanguage('java'));
});

test('accepts a correct Python solution on all tests', async () => {
  const { status, json } = await postJudge({
    problemId: 'merge-intervals',
    language: 'python',
    code: PYTHON_CORRECT,
    mode: 'submit',
  });
  assert.equal(status, 200);
  assert.equal(json.verdict, 'accepted');
  assert.equal(json.passed, 10);
  assert.equal(json.executed, 10);
  assert.equal(json.total, 10);
  assert.equal(json.stoppedEarly, false);
  assert.equal(json.results.length, 10);
  // Hidden tests that pass must not leak their inputs in the response.
  const hiddenPassed = json.results.filter((r) => !r.sample);
  assert.equal(hiddenPassed.length, 7);
  for (const r of hiddenPassed) {
    assert.equal(r.status, 'accepted');
    assert.equal(r.input, undefined);
    assert.equal(r.expected, undefined);
  }
  const samples = json.results.filter((r) => r.sample);
  assert.equal(samples.length, 3);
  assert.ok(samples.every((r) => typeof r.input === 'string' && typeof r.expected === 'string'));
});

test('accepts a correct JavaScript solution on all tests', async () => {
  const { status, json } = await postJudge({
    problemId: 'merge-intervals',
    language: 'javascript',
    code: JS_CORRECT,
    mode: 'submit',
  });
  assert.equal(status, 200);
  assert.equal(json.verdict, 'accepted');
  assert.equal(json.passed, 10);
  assert.equal(json.executed, 10);
});

test('accepts a correct C++ solution on all tests', async (t) => {
  if (!hasLanguage('cpp')) {
    t.skip('g++ is not available on this machine');
    return;
  }
  const { status, json } = await postJudge({
    problemId: 'merge-intervals',
    language: 'cpp',
    code: CPP_CORRECT,
    mode: 'submit',
  });
  assert.equal(status, 200);
  assert.equal(json.verdict, 'accepted');
  assert.equal(json.passed, 10);
  assert.equal(json.executed, 10);
  assert.equal(json.total, 10);
});

test('C++ compile errors are reported with compiler diagnostics', async (t) => {
  if (!hasLanguage('cpp')) {
    t.skip('g++ is not available on this machine');
    return;
  }
  const { status, json } = await postJudge({
    problemId: 'merge-intervals',
    language: 'cpp',
    code: 'int main() { return missing_variable; }\n',
    mode: 'run',
  });
  assert.equal(status, 200);
  assert.equal(json.verdict, 'compile_error');
  assert.equal(json.passed, 0);
  assert.equal(json.executed, 0);
  assert.equal(json.total, 3);
  assert.deepEqual(json.results, []);
  assert.match(json.compileError, /missing_variable/);
});

test('C++ runtime errors (e.g. crash) are reported per test', async (t) => {
  if (!hasLanguage('cpp')) {
    t.skip('g++ is not available on this machine');
    return;
  }
  const { json } = await postJudge({
    problemId: 'merge-intervals',
    language: 'cpp',
    code: 'int main() { int *p = nullptr; *p = 42; return 0; }\n',
    mode: 'run',
  });
  assert.equal(json.verdict, 'runtime_error');
  assert.equal(json.results[0].status, 'runtime_error');
});

test('accepts a correct Java solution on all tests', async (t) => {
  if (!hasLanguage('java')) {
    t.skip('A JDK is not available on this machine');
    return;
  }
  const { status, json } = await postJudge({
    problemId: 'merge-intervals',
    language: 'java',
    code: JAVA_CORRECT,
    mode: 'submit',
  });
  assert.equal(status, 200);
  assert.equal(json.verdict, 'accepted');
  assert.equal(json.passed, 10);
  assert.equal(json.executed, 10);
  assert.equal(json.total, 10);
});

test('Java compile errors are reported with compiler diagnostics', async (t) => {
  if (!hasLanguage('java')) {
    t.skip('A JDK is not available on this machine');
    return;
  }
  const { status, json } = await postJudge({
    problemId: 'merge-intervals',
    language: 'java',
    code: 'public class Main { public static void main(String[] args) { int x = "oops"; } }\n',
    mode: 'run',
  });
  assert.equal(status, 200);
  assert.equal(json.verdict, 'compile_error');
  assert.equal(json.executed, 0);
  assert.deepEqual(json.results, []);
  assert.match(json.compileError, /incompatible types|String/);
});

test('Java runtime errors are reported with stderr', async (t) => {
  if (!hasLanguage('java')) {
    t.skip('A JDK is not available on this machine');
    return;
  }
  const { json } = await postJudge({
    problemId: 'merge-intervals',
    language: 'java',
    code: 'public class Main { public static void main(String[] args) { throw new RuntimeException("java boom"); } }\n',
    mode: 'run',
  });
  assert.equal(json.verdict, 'runtime_error');
  assert.equal(json.results[0].status, 'runtime_error');
  assert.match(json.results[0].stderr, /java boom/);
});

test('run mode only executes the sample tests', async () => {
  const { status, json } = await postJudge({
    problemId: 'merge-intervals',
    language: 'python',
    code: PYTHON_CORRECT,
    mode: 'run',
  });
  assert.equal(status, 200);
  assert.equal(json.mode, 'run');
  assert.equal(json.verdict, 'accepted');
  assert.equal(json.total, 3);
  assert.equal(json.executed, 3);
  assert.equal(json.results.length, 3);
});

test('wrong answer is detected, stops on submit, and exposes failing details', async () => {
  const code = 'print(0)\n';
  const { status, json } = await postJudge({
    problemId: 'merge-intervals',
    language: 'python',
    code,
    mode: 'submit',
  });
  assert.equal(status, 200);
  assert.equal(json.verdict, 'wrong_answer');
  assert.equal(json.passed, 0);
  assert.equal(json.executed, 1);
  assert.equal(json.total, 10);
  assert.equal(json.stoppedEarly, true);
  assert.equal(json.results.length, 1);
  const first = json.results[0];
  assert.equal(first.status, 'wrong_answer');
  assert.equal(first.input, '4\n1 3\n2 6\n8 10\n15 18\n');
  assert.equal(first.expected, '3\n1 6\n8 10\n15 18\n');
  assert.equal(first.actual, '0\n');
});

test('run mode reports every failing sample instead of stopping early', async () => {
  const { json } = await postJudge({
    problemId: 'merge-intervals',
    language: 'python',
    code: 'print(0)\n',
    mode: 'run',
  });
  assert.equal(json.verdict, 'wrong_answer');
  assert.equal(json.executed, 3);
  assert.equal(json.total, 3);
  assert.equal(json.stoppedEarly, false);
  assert.deepEqual(
    json.results.map((r) => r.status),
    ['wrong_answer', 'wrong_answer', 'wrong_answer']
  );
});

test('output comparison ignores whitespace differences', async () => {
  // Produces Sample 1's answer with messy spacing/newlines, and wrong answers for Samples 2-3.
  const code = `print("  3  "); print("1   6"); print(""); print("8 10"); print("15 18  ")\n`;
  const { json } = await postJudge({
    problemId: 'merge-intervals',
    language: 'python',
    code,
    mode: 'run',
  });
  assert.equal(json.results[0].status, 'accepted');
  assert.equal(json.results[1].status, 'wrong_answer');
  assert.equal(json.results[2].status, 'wrong_answer');
});

test('runtime errors report stderr', async () => {
  const { json } = await postJudge({
    problemId: 'merge-intervals',
    language: 'javascript',
    code: "throw new Error('boom from js');\n",
    mode: 'run',
  });
  assert.equal(json.verdict, 'runtime_error');
  const first = json.results[0];
  assert.equal(first.status, 'runtime_error');
  assert.match(first.stderr, /boom from js/);
});

test('time limit is enforced', async () => {
  const { json } = await postJudge({
    problemId: 'merge-intervals',
    language: 'python',
    code: 'while True:\n    pass\n',
    mode: 'submit',
  });
  assert.equal(json.verdict, 'time_limit_exceeded');
  const first = json.results[0];
  assert.equal(first.status, 'time_limit_exceeded');
  assert.equal(first.passed, false);
  // Submit stops at the first failing test instead of timing out on every remaining test.
  assert.equal(json.executed, 1);
  assert.equal(json.stoppedEarly, true);
});

test('memory limit is enforced for Python', async () => {
  const { json } = await postJudge({
    problemId: 'merge-intervals',
    language: 'python',
    code: 'x = [0] * (10 ** 9)\nprint(1)\n',
    mode: 'run',
  });
  assert.equal(json.verdict, 'memory_limit_exceeded');
  assert.equal(json.results[0].status, 'memory_limit_exceeded');
  assert.match(json.results[0].stderr, /MemoryError/);
});

test('invalid submissions are rejected with 400', async () => {
  const badLanguage = await postJudge({
    problemId: 'merge-intervals',
    language: 'brainfuck',
    code: 'x',
    mode: 'run',
  });
  assert.equal(badLanguage.status, 400);
  assert.match(badLanguage.json.error, /Unsupported language/);

  const emptyCode = await postJudge({
    problemId: 'merge-intervals',
    language: 'python',
    code: '   \n',
    mode: 'run',
  });
  assert.equal(emptyCode.status, 400);
  assert.match(emptyCode.json.error, /non-empty/);

  const badJson = await postJudge('{not json');
  assert.equal(badJson.status, 400);
  assert.match(badJson.json.error, /valid JSON/);
});

test('static files are served and path traversal is blocked', async () => {
  const page = await fetch(`${baseUrl}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const html = await page.text();
  assert.match(html, /CodeTrack/);
  assert.match(html, /id="access-code"/);
  assert.match(html, /id="code-editor"/);
  assert.match(html, /id="submit-btn"/);

  const adminPage = await fetch(`${baseUrl}/admin`);
  assert.equal(adminPage.status, 200);
  assert.match(adminPage.headers.get('content-type'), /text\/html/);
  const adminHtml = await adminPage.text();
  assert.match(adminHtml, /id="admin-login-form"/);
  assert.match(adminHtml, /id="schedule-start"/);

  const app = await fetch(`${baseUrl}/app.js`);
  assert.equal(app.status, 200);
  assert.match(app.headers.get('content-type'), /javascript/);

  const traversal = await fetch(`${baseUrl}/..%2fserver.js`);
  assert.equal(traversal.status, 403);

  const missing = await fetch(`${baseUrl}/nope.html`);
  assert.equal(missing.status, 404);

  const unknownApi = await fetch(`${baseUrl}/api/unknown`);
  assert.equal(unknownApi.status, 404);
});
