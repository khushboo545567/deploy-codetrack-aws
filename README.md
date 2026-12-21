# CodeTrack

A local, LeetCode-style practice page with everything on one screen:

- **Problem statement** with input/output spec, examples and constraints
- **Code editor** with line numbers, auto-indent, Tab / Shift+Tab, `Ctrl/Cmd + Enter` to run
- **Four languages**: Python 3, JavaScript (Node.js), C++17 (g++) and Java
- **Test cases** (3 public samples + 7 hidden tests, including large performance tests)
- **A real judge** that compiles C++/Java once per submission, then runs each test in an isolated
  subprocess with time, CPU, memory and output limits and compares stdout to the expected answer

Zero npm dependencies — just Node.js 18+, Python 3, `g++` (for C++) and a JDK (for Java).

## Quick start

```bash
npm start          # serves http://localhost:3000
npm test           # runs the judge test suite (18 end-to-end tests)
npm run setup:jdk  # optional: if Java isn't installed, fetch Temurin JDK 21 into .tools/jdk
```

Environment variables: `PORT` (default `3000`) and `HOST` (default `127.0.0.1`).

### Java toolchain

The judge looks for Java in this order: `CODETRACK_JAVA_HOME`, `JAVA_HOME`, a project-local JDK at
`.tools/jdk`, then `javac`/`java` on `PATH`. Only languages whose toolchain is actually detected
are offered in the page; C++ and Java simply stay hidden if `g++` or a JDK is missing.

If you don't have root or a JDK installed, run `npm run setup:jdk`. It downloads a Temurin JDK
(Linux/macOS, x64/arm64) into `.tools/jdk` (ignored by git) — no sudo required. Use
`JDK_VERSION=17 npm run setup:jdk` to pick a different major version. Restart the server after
installing.

## Using the page

1. Pick **Python 3**, **JavaScript (Node.js)**, **C++ (g++ 17)** or **Java** in the toolbar.
   C++ submissions are compiled as `main.cpp` (`g++ -std=c++17 -O2`); Java submissions must
   define `public class Main` with a `main` method.
2. Write a program that reads from **stdin** and writes to **stdout**.
3. **Run samples** checks the 3 sample tests and reports each one.
4. **Submit** judges against all 10 tests (including hidden ones) and stops at the first failure.

Your code per language and your last selected language are saved in `localStorage`.

## The problem

**Merge Intervals** (Medium) — given `n` closed intervals, merge every pair of overlapping or
touching intervals and print the disjoint result in increasing start order.

| Input | Output |
| --- | --- |
| First line `n`, then `n` lines of `l r` | First line `m`, then `m` lines of `L R` |

`1 ≤ n ≤ 2 × 10⁵`, `−10⁹ ≤ l ≤ r ≤ 10⁹`. Sample 2 is `1 4 / 4 5 → 1 5` (touching intervals merge).

## Judge behaviour

| Aspect | Details |
| --- | --- |
| Execution | Each test spawns a fresh process in the submission's temporary directory, gets the test input on stdin and is killed after it exits (process group) |
| Languages | Python 3 (`python3 -I main.py`), JavaScript (`node --max-old-space-size=256 main.js`), C++17 (`g++ -std=c++17 -O2 main.cpp` → `./solution`), Java (`javac -d . Main.java` → `java -Xmx256m -cp . Main`) |
| Compilation | C++ and Java are compiled once per submission (15 s limit). A failed compile returns `compile_error` with the compiler diagnostics and runs no tests |
| Time limit | 3 s wall clock and 3 s CPU per test |
| Memory limit | 512 MB for Python/C++ (`ulimit -v`), 256 MB heap for Node.js (`--max-old-space-size`) and Java (`-Xmx`); no `ulimit -v` for JVM/Node since they reserve large virtual address spaces |
| Output limit | 8 MB of stdout per test |
| Comparison | Token by token, so trailing spaces, `\r\n` and blank lines are ignored |
| Verdicts | `accepted`, `wrong_answer`, `compile_error`, `runtime_error`, `time_limit_exceeded`, `memory_limit_exceeded`, `output_limit_exceeded` |
| `run` mode | Runs only the 3 sample tests, reports all of them |
| `submit` mode | Compiles (if needed) and runs the full suite, stopping at the first failing test |
| Details | Input/expected/output/stderr are returned for sample tests and for failing tests; compiler output is returned for `compile_error`; hidden tests that pass do not leak their data |

### API

- `GET /api/config` — problem meta, detected languages, `sampleCount`, `testCount`
- `POST /api/judge` — body `{ "problemId": "merge-intervals", "language": "python" | "javascript" | "cpp" | "java", "code": "...", "mode": "run" | "submit" }`
  - Response includes `verdict`, `passed`, `executed`, `total`, `stoppedEarly`, `timeMs`, `results`, and `compileError` when the verdict is `compile_error`
  - Requests for a language whose toolchain is missing return HTTP 400 with a descriptive message

## Project layout

```
server.js              Zero-dependency HTTP server (static files + /api/config + /api/judge)
judge.js               Language toolchains, compile step, subprocess runner, resource limits,
                       output comparison and verdicts
problems.js            Problem definitions, test cases and the reference solution used to
                       generate expected outputs for the large tests
public/index.html      Page markup and the problem statement
public/styles.css      Dark responsive layout
public/app.js          Editor behaviour, API calls, results rendering
scripts/install-jdk.sh Downloads a Temurin JDK into .tools/jdk when no system Java exists
test/judge.test.js     node:test end-to-end suite for the judge and server
```

`.tools/jdk` (created by `npm run setup:jdk`) is machine-local and git-ignored.

## Adding another problem

1. Add an entry to `problems` in `problems.js` with `id`, `title`, `difficulty`, and a `tests`
   array of `{ name, sample, input, expected }`.
2. Add its statement to `public/index.html` (the page currently renders the first problem in the
   list, and `/api/config` returns its metadata).

## Notes and limitations

- This is a **local practice judge**, not a hardened sandbox. It limits CPU, memory, time and
  output, but submitted code runs as your user with your filesystem access. Don't expose the
  server to untrusted users on a network.
- Resource limits are applied through `bash`'s `ulimit` and process groups, so the server expects a
  Linux/POSIX environment with `bash`, `python3` and `node` on `PATH`. C++ additionally needs
  `g++`; Java needs a JDK (see [Java toolchain](#java-toolchain)). Languages whose toolchain is
  missing are hidden from the UI and rejected by the API with HTTP 400.
- Java is run with `-Xmx256m` and no `ulimit -v` because the JVM reserves large virtual address
  spaces; Node.js is handled the same way. Python and C++ get a hard `ulimit -v` of 512 MB.
- Detected toolchains are cached at server start; restart the server after installing `g++` or a
  JDK.
- Hidden tests are generated deterministically (seeded PRNG) at startup, so results are identical
  across runs.
