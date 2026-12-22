'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createAppServer } = require('../server');
const { ADMIN_EMAIL, ADMIN_PASSWORD, CONTESTANT_DEFS } = require('../contest');
const { availableLanguages } = require('../judge');

const FIRST_PROBLEM = 'count-dominant-elements';
const SECOND_PROBLEM = 'assign-umbrella';
const THIRD_PROBLEM = 'make-network-connected';
const PROBLEM_IDS = [FIRST_PROBLEM, SECOND_PROBLEM, THIRD_PROBLEM];
const TOTAL_TESTS = 20;

function hasLanguage(id) {
  return availableLanguages().some((language) => language.id === id);
}

const DOMINANT_PY = `import sys


def solve():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    nums = list(map(int, data[1:1 + n]))
    if n == 1:
        print(1)
        return
    answer = 0
    for i in range(n):
        if i == 0:
            if nums[0] >= nums[1]:
                answer += 1
        elif i == n - 1:
            if nums[n - 1] >= nums[n - 2]:
                answer += 1
        elif 2 * nums[i] >= nums[i - 1] + nums[i + 1]:
            answer += 1
    print(answer)


if __name__ == "__main__":
    solve()
`;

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


if __name__ == "__main__":
    solve()
`;

const NETWORK_PY = `import sys


def solve():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    m = int(data[1])
    if m < n - 1:
        print(-1)
        return
    parent = list(range(n))
    size = [1] * n
    components = n

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for i in range(m):
        a = int(data[2 + 2 * i])
        b = int(data[3 + 2 * i])
        ra = find(a)
        rb = find(b)
        if ra != rb:
            if size[ra] < size[rb]:
                ra, rb = rb, ra
            parent[rb] = ra
            size[ra] += size[rb]
            components -= 1
    print(components - 1)


if __name__ == "__main__":
    solve()
`;

const DOMINANT_JS = `'use strict';
const fs = require('fs');

function solve() {
  const data = fs.readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);
  const n = data[0];
  const nums = data.slice(1, 1 + n);
  if (n === 1) {
    console.log(1);
    return;
  }
  let answer = 0;
  for (let i = 0; i < n; i += 1) {
    if (i === 0) {
      if (nums[0] >= nums[1]) answer += 1;
    } else if (i === n - 1) {
      if (nums[n - 1] >= nums[n - 2]) answer += 1;
    } else if (2 * nums[i] >= nums[i - 1] + nums[i + 1]) {
      answer += 1;
    }
  }
  console.log(answer);
}

solve();
`;

const DOMINANT_CPP = `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    int n;
    if (!(cin >> n)) return 0;
    vector<int> nums(n);
    for (int &x : nums) cin >> x;
    if (n == 1) {
        cout << 1 << '\\n';
        return 0;
    }
    int answer = 0;
    for (int i = 0; i < n; i++) {
        if (i == 0) {
            if (nums[0] >= nums[1]) answer++;
        } else if (i == n - 1) {
            if (nums[n - 1] >= nums[n - 2]) answer++;
        } else if (2 * nums[i] >= nums[i - 1] + nums[i + 1]) {
            answer++;
        }
    }
    cout << answer << '\\n';
    return 0;
}
`;

const DOMINANT_JAVA = `import java.util.*;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int n = sc.nextInt();
        int[] nums = new int[n];
        for (int i = 0; i < n; i++) nums[i] = sc.nextInt();
        if (n == 1) {
            System.out.println(1);
            return;
        }
        int answer = 0;
        for (int i = 0; i < n; i++) {
            if (i == 0) {
                if (nums[0] >= nums[1]) answer++;
            } else if (i == n - 1) {
                if (nums[n - 1] >= nums[n - 2]) answer++;
            } else if (2 * nums[i] >= nums[i - 1] + nums[i + 1]) {
                answer++;
            }
        }
        System.out.println(answer);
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

function assertAcceptedOnAllTests(json, sampleCount) {
  const hiddenCount = TOTAL_TESTS - sampleCount;
  assert.equal(json.verdict, 'accepted');
  assert.equal(json.passed, TOTAL_TESTS);
  assert.equal(json.executed, TOTAL_TESTS);
  assert.equal(json.total, TOTAL_TESTS);
  assert.equal(json.stoppedEarly, false);
  assert.equal(json.results.length, TOTAL_TESTS);
  const hiddenPassed = json.results.filter((r) => !r.sample);
  assert.equal(hiddenPassed.length, hiddenCount);
  for (const r of hiddenPassed) {
    assert.equal(r.status, 'accepted');
    assert.equal(r.input, undefined);
    assert.equal(r.expected, undefined);
  }
  const samples = json.results.filter((r) => r.sample);
  assert.equal(samples.length, sampleCount);
  assert.ok(samples.every((r) => typeof r.input === 'string' && typeof r.expected === 'string'));
}

test('config endpoint exposes the three new problems, languages and test counts', async () => {
  const response = await fetch(`${baseUrl}/api/config`);
  assert.equal(response.status, 200);
  const config = await response.json();
  assert.equal(config.problem.id, FIRST_PROBLEM);
  assert.equal(config.problem.title, 'Count Dominant Elements');
  assert.equal(config.sampleCount, 3);
  assert.equal(config.testCount, TOTAL_TESTS);
  assert.deepEqual(
    config.problems.map((p) => p.id),
    PROBLEM_IDS
  );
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

test('accepts a correct Python solution for Count Dominant Elements on all tests', async () => {
  const { status, json } = await postJudge({
    problemId: FIRST_PROBLEM,
    language: 'python',
    code: DOMINANT_PY,
    mode: 'submit',
  });
  assert.equal(status, 200);
  assertAcceptedOnAllTests(json, 3);
});

test('accepts a correct Python solution for Assign Umbrella on all tests', async () => {
  const { status, json } = await postJudge({
    problemId: SECOND_PROBLEM,
    language: 'python',
    code: UMBRELLA_PY,
    mode: 'submit',
  });
  assert.equal(status, 200);
  assertAcceptedOnAllTests(json, 2);
});

test('accepts a correct Python solution for Network Connected on all tests', async () => {
  const { status, json } = await postJudge({
    problemId: THIRD_PROBLEM,
    language: 'python',
    code: NETWORK_PY,
    mode: 'submit',
  });
  assert.equal(status, 200);
  assertAcceptedOnAllTests(json, 3);
});

test('accepts a correct JavaScript solution on all tests', async () => {
  const { status, json } = await postJudge({
    problemId: FIRST_PROBLEM,
    language: 'javascript',
    code: DOMINANT_JS,
    mode: 'submit',
  });
  assert.equal(status, 200);
  assertAcceptedOnAllTests(json, 3);
});

test('accepts a correct C++ solution on all tests', async (t) => {
  if (!hasLanguage('cpp')) {
    t.skip('g++ is not available on this machine');
    return;
  }
  const { status, json } = await postJudge({
    problemId: FIRST_PROBLEM,
    language: 'cpp',
    code: DOMINANT_CPP,
    mode: 'submit',
  });
  assert.equal(status, 200);
  assertAcceptedOnAllTests(json, 3);
});

test('C++ compile errors are reported with compiler diagnostics', async (t) => {
  if (!hasLanguage('cpp')) {
    t.skip('g++ is not available on this machine');
    return;
  }
  const { status, json } = await postJudge({
    problemId: FIRST_PROBLEM,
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
    problemId: FIRST_PROBLEM,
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
    problemId: FIRST_PROBLEM,
    language: 'java',
    code: DOMINANT_JAVA,
    mode: 'submit',
  });
  assert.equal(status, 200);
  assertAcceptedOnAllTests(json, 3);
});

test('Java compile errors are reported with compiler diagnostics', async (t) => {
  if (!hasLanguage('java')) {
    t.skip('A JDK is not available on this machine');
    return;
  }
  const { status, json } = await postJudge({
    problemId: FIRST_PROBLEM,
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
    problemId: FIRST_PROBLEM,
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
    problemId: FIRST_PROBLEM,
    language: 'python',
    code: DOMINANT_PY,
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
  const { status, json } = await postJudge({
    problemId: FIRST_PROBLEM,
    language: 'python',
    code: 'print(0)\n',
    mode: 'submit',
  });
  assert.equal(status, 200);
  assert.equal(json.verdict, 'wrong_answer');
  assert.equal(json.passed, 0);
  assert.equal(json.executed, 1);
  assert.equal(json.total, TOTAL_TESTS);
  assert.equal(json.stoppedEarly, true);
  assert.equal(json.results.length, 1);
  const first = json.results[0];
  assert.equal(first.status, 'wrong_answer');
  assert.equal(first.input, '3\n1 10 2\n');
  assert.equal(first.expected, '1\n');
  assert.equal(first.actual, '0\n');
});

test('run mode reports every failing sample instead of stopping early', async () => {
  const { json } = await postJudge({
    problemId: FIRST_PROBLEM,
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
  // Produces Sample 1's answer for Assign Umbrella with messy spacing,
  // and a wrong answer for Sample 2.
  const code = `print("  Alice   Bob ")\nprint("None")\nprint("Alice\\tBob  ")\n`;
  const { json } = await postJudge({
    problemId: SECOND_PROBLEM,
    language: 'python',
    code,
    mode: 'run',
  });
  assert.equal(json.results[0].status, 'accepted');
  assert.equal(json.results[1].status, 'wrong_answer');
});

test('runtime errors report stderr', async () => {
  const { json } = await postJudge({
    problemId: FIRST_PROBLEM,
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
    problemId: FIRST_PROBLEM,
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
    problemId: FIRST_PROBLEM,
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
    problemId: FIRST_PROBLEM,
    language: 'brainfuck',
    code: 'x',
    mode: 'run',
  });
  assert.equal(badLanguage.status, 400);
  assert.match(badLanguage.json.error, /Unsupported language/);

  const emptyCode = await postJudge({
    problemId: FIRST_PROBLEM,
    language: 'python',
    code: '   \n',
    mode: 'run',
  });
  assert.equal(emptyCode.status, 400);
  assert.match(emptyCode.json.error, /non-empty/);

  const badProblem = await postJudge({
    problemId: 'merge-intervals',
    language: 'python',
    code: 'print(1)',
    mode: 'run',
  });
  assert.equal(badProblem.status, 400);
  assert.match(badProblem.json.error, /Unknown problem/);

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
