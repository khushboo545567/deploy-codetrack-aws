'use strict';

/**
 * CodeTrack judge.
 *
 * Runs a submission against a list of tests. Compiled languages (C++, Java) get a
 * single compile step per submission; every test then runs in its own short-lived
 * process in the submission's temp directory. Resource limits enforced per test:
 *   - wall-clock timeout (whole process group is killed)
 *   - CPU time (ulimit -t / SIGXCPU)
 *   - memory (ulimit -v for Python/C++, heap flags for Node.js/Java)
 *   - stdout size cap (process is killed when exceeded)
 *
 * This is a local practice judge, not a hardened multi-tenant sandbox.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_LIMITS = Object.freeze({
  timeMs: 3000,
  cpuSeconds: 3,
  compileTimeMs: 15000,
  compileCpuSeconds: 15,
  pythonMemoryKb: 512 * 1024,
  cppMemoryKb: 512 * 1024,
  nodeHeapMb: 256,
  javaHeapMb: 256,
  maxStdoutBytes: 8 * 1024 * 1024,
  maxStderrBytes: 64 * 1024,
  detailClipChars: 4000,
});

// ---------- toolchain discovery ----------

function isExecutableFile(filePath) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findOnPath(binary) {
  if (binary.includes(path.sep)) return isExecutableFile(binary) ? binary : null;
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, binary);
    if (isExecutableFile(candidate)) return candidate;
  }
  return null;
}

let cachedJavaTools;
/** Resolve javac/java from CODETRACK_JAVA_HOME, JAVA_HOME, a project-local JDK, or PATH. */
function getJavaTools() {
  if (cachedJavaTools !== undefined) return cachedJavaTools;

  const homes = [];
  if (process.env.CODETRACK_JAVA_HOME) homes.push(process.env.CODETRACK_JAVA_HOME);
  if (process.env.JAVA_HOME) homes.push(process.env.JAVA_HOME);
  homes.push(path.join(__dirname, '.tools', 'jdk'));

  for (const home of homes) {
    const javac = path.join(home, 'bin', 'javac');
    const java = path.join(home, 'bin', 'java');
    if (isExecutableFile(javac) && isExecutableFile(java)) {
      cachedJavaTools = { javac, java, home };
      return cachedJavaTools;
    }
  }

  const javac = findOnPath('javac');
  const java = findOnPath('java');
  cachedJavaTools = javac && java ? { javac, java, home: path.dirname(path.dirname(javac)) } : null;
  return cachedJavaTools;
}

let cachedGxx;
function getGxx() {
  if (cachedGxx === undefined) cachedGxx = findOnPath('g++');
  return cachedGxx;
}

let cachedPython;
function getPython() {
  if (cachedPython === undefined) cachedPython = findOnPath('python3');
  return cachedPython;
}

// ---------- language definitions ----------

const LANGUAGES = Object.freeze({
  python: {
    id: 'python',
    label: 'Python 3',
    sourceFile: 'main.py',
    availability() {
      return getPython() ? null : 'python3 was not found on PATH.';
    },
    compile: null,
    run(limits) {
      return {
        command: 'bash',
        args: [
          '-c',
          'ulimit -t "$1"; ulimit -v "$2"; shift 2; exec "$@"',
          'codetrack-judge',
          String(limits.cpuSeconds),
          String(limits.pythonMemoryKb),
          getPython() || 'python3',
          '-I',
          'main.py',
        ],
      };
    },
  },

  javascript: {
    id: 'javascript',
    label: 'JavaScript (Node.js)',
    sourceFile: 'main.js',
    availability() {
      return null;
    },
    compile: null,
    run(limits) {
      return {
        command: 'bash',
        args: [
          '-c',
          'ulimit -t "$1"; shift; exec "$@"',
          'codetrack-judge',
          String(limits.cpuSeconds),
          process.execPath,
          `--max-old-space-size=${limits.nodeHeapMb}`,
          'main.js',
        ],
      };
    },
  },

  cpp: {
    id: 'cpp',
    label: 'C++ (g++ 17)',
    sourceFile: 'main.cpp',
    availability() {
      return getGxx() ? null : 'g++ was not found on PATH.';
    },
    compile(limits) {
      return {
        command: 'bash',
        args: [
          '-c',
          'ulimit -t "$1"; shift; exec "$@"',
          'codetrack-judge',
          String(limits.compileCpuSeconds),
          getGxx(),
          '-std=c++17',
          '-O2',
          '-pipe',
          '-o',
          'solution',
          'main.cpp',
        ],
        timeoutMs: limits.compileTimeMs,
      };
    },
    run(limits) {
      return {
        command: 'bash',
        args: [
          '-c',
          'ulimit -t "$1"; ulimit -v "$2"; shift 2; exec "$@"',
          'codetrack-judge',
          String(limits.cpuSeconds),
          String(limits.cppMemoryKb),
          './solution',
        ],
      };
    },
  },

  java: {
    id: 'java',
    label: 'Java',
    sourceFile: 'Main.java',
    availability() {
      return getJavaTools() ? null : 'a JDK (javac and java) was not found. Run "npm run setup:jdk" or install one.';
    },
    compile(limits) {
      const tools = getJavaTools();
      return {
        command: 'bash',
        args: [
          '-c',
          'ulimit -t "$1"; shift; exec "$@"',
          'codetrack-judge',
          String(limits.compileCpuSeconds),
          tools.javac,
          `-J-Xmx${limits.javaHeapMb}m`,
          '-encoding',
          'UTF-8',
          '-d',
          '.',
          'Main.java',
        ],
        timeoutMs: limits.compileTimeMs,
      };
    },
    run(limits) {
      const tools = getJavaTools();
      return {
        command: 'bash',
        args: [
          '-c',
          'ulimit -t "$1"; shift; exec "$@"',
          'codetrack-judge',
          String(limits.cpuSeconds),
          tools.java,
          `-Xmx${limits.javaHeapMb}m`,
          '-XX:+UseSerialGC',
          '-cp',
          '.',
          'Main',
        ],
      };
    },
  },
});

/** Returns null when the language can be judged, or a human-readable reason why not. */
function getLanguageAvailability(id) {
  const def = LANGUAGES[id];
  if (!def) {
    return `Unsupported language. Choose one of: ${Object.keys(LANGUAGES).join(', ')}.`;
  }
  return def.availability();
}

function availableLanguages() {
  return Object.values(LANGUAGES).filter((def) => !def.availability());
}

// ---------- output comparison ----------

function normalizeTokens(text) {
  return text.replace(/\r\n?/g, '\n').split(/\s+/).filter(Boolean);
}

function outputsMatch(actual, expected) {
  const a = normalizeTokens(actual);
  const e = normalizeTokens(expected);
  if (a.length !== e.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== e[i]) return false;
  }
  return true;
}

function clip(text, max) {
  if (typeof text !== 'string' || text.length <= max) return text || '';
  return `${text.slice(0, max)}\n… (${text.length - max} more characters truncated)`;
}

// ---------- process execution ----------

/**
 * Spawn one command and resolve with its raw outcome.
 */
function runProcess({ command, args, cwd, input, timeoutMs, limits }) {
  return new Promise((resolve) => {
    const startedAt = process.hrtime.bigint();

    let child;
    try {
      child = spawn(command, args, {
        cwd,
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
          HOME: cwd,
          LANG: 'C.UTF-8',
          LC_ALL: 'C.UTF-8',
          PYTHONDONTWRITEBYTECODE: '1',
        },
      });
    } catch (err) {
      resolve({
        status: 'internal_error',
        timeMs: 0,
        stdout: '',
        stderr: `Failed to start process: ${err && err.message ? err.message : err}`,
      });
      return;
    }

    const stdoutChunks = [];
    let stdoutBytes = 0;
    let stderrText = '';
    let stderrBytes = 0;
    let timedOut = false;
    let outputLimitExceeded = false;
    let spawnError = null;
    let finished = false;

    const killGroup = () => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        /* group already gone */
      }
      try {
        child.kill('SIGKILL');
      } catch {
        /* already dead */
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
    }, timeoutMs);

    const finish = (outcome) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      resolve({
        timeMs: Math.max(0, Math.round(elapsedMs)),
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        ...outcome,
      });
    };

    child.stdout.on('data', (chunk) => {
      if (outputLimitExceeded) return;
      stdoutBytes += chunk.length;
      if (stdoutBytes > limits.maxStdoutBytes) {
        outputLimitExceeded = true;
        killGroup();
        return;
      }
      stdoutChunks.push(chunk);
    });

    child.stderr.on('data', (chunk) => {
      if (stderrBytes >= limits.maxStderrBytes) return;
      const remaining = limits.maxStderrBytes - stderrBytes;
      const piece = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      stderrText += piece.toString('utf8');
      stderrBytes += piece.length;
    });

    child.on('error', (err) => {
      spawnError = err;
      finish({
        status: 'internal_error',
        stdout: '',
        stderr: `Failed to run process: ${err.message}`,
      });
    });

    child.stdin.on('error', () => {
      /* the program may exit before reading all of stdin */
    });
    child.stdin.end(input);

    child.on('close', (code, signal) => {
      if (spawnError) return;
      finish(describeOutcome({ code, signal, stderr: stderrText, timedOut, outputLimitExceeded }));
    });
  });
}

function describeOutcome({ code, signal, stderr, timedOut, outputLimitExceeded }) {
  if (timedOut) return { status: 'time_limit_exceeded', stderr };
  if (outputLimitExceeded) return { status: 'output_limit_exceeded', stderr };
  if (signal === 'SIGXCPU') return { status: 'time_limit_exceeded', stderr };

  const memoryHit = /MemoryError|OutOfMemoryError|out of memory|heap limit|Allocation failed|cannot allocate memory|std::bad_alloc/i.test(
    stderr
  );
  if (memoryHit) return { status: 'memory_limit_exceeded', stderr };
  if (signal === 'SIGKILL' || code === 137) return { status: 'time_limit_exceeded', stderr };
  if (code !== 0) return { status: 'runtime_error', stderr };

  return { status: 'accepted', stderr };
}

// ---------- judging ----------

/**
 * Judge a submission.
 *
 * @param {object} options
 * @param {'python'|'javascript'|'cpp'|'java'} options.language
 * @param {string} options.code
 * @param {Array<{index:number,name:string,sample:boolean,input:string,expected:string}>} options.tests
 * @param {object} [options.limits]
 * @param {boolean} [options.stopOnFirstFailure]
 * @returns {Promise<object>}
 */
async function judgeSubmission({ language, code, tests, limits: overrides, stopOnFirstFailure = false }) {
  const languageDef = LANGUAGES[language];
  if (!languageDef) throw new Error(`Unsupported language: ${language}`);
  const unavailableReason = languageDef.availability();
  if (unavailableReason) {
    throw new Error(`${languageDef.label} is not available on this server: ${unavailableReason}`);
  }

  const limits = { ...DEFAULT_LIMITS, ...(overrides || {}) };
  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'codetrack-'));
  const results = [];
  const startedAt = process.hrtime.bigint();
  let stoppedEarly = false;

  try {
    await fsp.writeFile(path.join(workDir, languageDef.sourceFile), code, 'utf8');

    // Compiled languages: one compile step shared by every test.
    if (languageDef.compile) {
      const compileSpec = languageDef.compile(limits);
      const compiled = await runProcess({
        command: compileSpec.command,
        args: compileSpec.args,
        cwd: workDir,
        input: '',
        timeoutMs: compileSpec.timeoutMs,
        limits,
      });

      if (compiled.status === 'internal_error') {
        throw new Error(compiled.stderr || `Failed to start the ${languageDef.label} compiler.`);
      }
      if (compiled.status !== 'accepted') {
        const compileTimedOut = compiled.status === 'time_limit_exceeded';
        const diagnostics = [compiled.stderr, compiled.stdout]
          .filter((s) => s && s.trim())
          .join('\n')
          .trim();
        const message = compileTimedOut
          ? `Compilation timed out after ${compileSpec.timeoutMs} ms.${diagnostics ? `\n${diagnostics}` : ''}`
          : diagnostics || 'Compilation failed without any diagnostics.';
        return {
          verdict: 'compile_error',
          passed: 0,
          executed: 0,
          total: tests.length,
          stoppedEarly: false,
          timeMs: Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6),
          compileError: clip(message, limits.detailClipChars * 2),
          results: [],
        };
      }
    }

    for (let i = 0; i < tests.length; i += 1) {
      const test = tests[i];
      const runSpec = languageDef.run(limits);
      const outcome = await runProcess({
        command: runSpec.command,
        args: runSpec.args,
        cwd: workDir,
        input: test.input,
        timeoutMs: limits.timeMs,
        limits,
      });

      let status = outcome.status;
      let stderr = outcome.stderr;
      if (status === 'accepted' && !outputsMatch(outcome.stdout, test.expected)) {
        status = 'wrong_answer';
      }
      if (status === 'accepted') stderr = '';

      results.push({
        index: test.index,
        name: test.name,
        sample: Boolean(test.sample),
        status,
        timeMs: outcome.timeMs,
        passed: status === 'accepted',
        input: test.input,
        expected: test.expected,
        actual: outcome.stdout,
        stderr,
      });

      if (status !== 'accepted' && stopOnFirstFailure && i < tests.length - 1) {
        stoppedEarly = true;
        break;
      }
    }
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }

  const passed = results.filter((r) => r.passed).length;
  const firstFailure = results.find((r) => !r.passed);
  const totalTimeMs = Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6);

  // Slim down the payload: details are only sent for sample tests and failures.
  const publicResults = results.map((r) => {
    const includeDetails = r.sample || !r.passed;
    return {
      index: r.index,
      name: r.name,
      sample: r.sample,
      status: r.status,
      passed: r.passed,
      timeMs: r.timeMs,
      ...(includeDetails
        ? {
            input: clip(r.input, limits.detailClipChars),
            expected: clip(r.expected, limits.detailClipChars),
            actual: clip(r.actual, limits.detailClipChars),
            stderr: clip(r.stderr, limits.detailClipChars),
          }
        : {}),
    };
  });

  return {
    verdict: firstFailure ? firstFailure.status : 'accepted',
    passed,
    executed: results.length,
    total: tests.length,
    stoppedEarly,
    timeMs: totalTimeMs,
    results: publicResults,
  };
}

module.exports = {
  LANGUAGES,
  DEFAULT_LIMITS,
  availableLanguages,
  getLanguageAvailability,
  getJavaTools,
  judgeSubmission,
  outputsMatch,
};
