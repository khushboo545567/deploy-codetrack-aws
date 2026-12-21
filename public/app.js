'use strict';

(() => {
  const FALLBACK_LANGUAGES = [
    { id: 'python', label: 'Python 3' },
    { id: 'javascript', label: 'JavaScript (Node.js)' },
    { id: 'cpp', label: 'C++ (g++ 17)' },
    { id: 'java', label: 'Java' },
  ];

  const GENERIC_STARTERS = {
    python: `import sys\n\n\ndef solve():\n    data = sys.stdin.buffer.read().split()\n    # TODO: implement your solution\n\n\nif __name__ == "__main__":\n    solve()\n`,
    javascript: `'use strict';\nconst fs = require('fs');\n\nfunction solve() {\n  const data = fs.readFileSync(0, 'utf8').split(/\\s+/).filter(Boolean);\n  // TODO: implement your solution\n}\n\nsolve();\n`,
    cpp: `#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n\n    // TODO: implement your solution\n    return 0;\n}\n`,
    java: `import java.io.*;\nimport java.util.*;\n\npublic class Main {\n    public static void main(String[] args) throws IOException {\n        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));\n        // TODO: implement your solution\n    }\n}\n`,
  };

  const STATUS_META = {
    accepted: { label: 'Accepted', tone: 'ok', icon: '✓', dot: 'ok' },
    wrong_answer: { label: 'Wrong Answer', tone: 'bad', icon: '✕', dot: 'bad' },
    compile_error: { label: 'Compile Error', tone: 'bad', icon: '✕', dot: 'bad' },
    runtime_error: { label: 'Runtime Error', tone: 'bad', icon: '✕', dot: 'bad' },
    time_limit_exceeded: { label: 'Time Limit Exceeded', tone: 'warn', icon: '!', dot: 'warn' },
    memory_limit_exceeded: { label: 'Memory Limit Exceeded', tone: 'warn', icon: '!', dot: 'warn' },
    output_limit_exceeded: { label: 'Output Limit Exceeded', tone: 'warn', icon: '!', dot: 'warn' },
    internal_error: { label: 'Internal Error', tone: 'bad', icon: '✕', dot: 'bad' },
  };

  const PHASE_LABELS = {
    idle: 'Waiting',
    scheduled: 'Scheduled',
    running: 'Live',
    ended: 'Ended',
  };

  const $ = (id) => document.getElementById(id);

  const languageSelect = $('language-select');
  const resetBtn = $('reset-btn');
  const runBtn = $('run-btn');
  const submitBtn = $('submit-btn');
  const editor = $('code-editor');
  const lineNumbers = $('line-numbers');
  const results = $('results');
  const workspace = $('workspace');
  const problemTabs = $('problem-tabs');
  const problemScroll = $('problem-scroll');
  const problemContent = $('problem-content');
  const watermark = $('watermark');

  const loginView = $('login-view');
  const loginForm = $('login-form');
  const accessCodeInput = $('access-code');
  const loginSubmit = $('login-submit');
  const loginError = $('login-error');
  const blockedView = $('blocked-view');
  const blockedMessage = $('blocked-message');
  const blockedLogoutBtn = $('blocked-logout-btn');

  const contestantPill = $('contestant-pill');
  const flagsPill = $('flags-pill');
  const contestPhase = $('contest-phase');
  const contestTimer = $('contest-timer');
  const logoutBtn = $('logout-btn');
  const topbarHint = $('topbar-hint');

  const lockOverlay = $('lock-overlay');
  const lockIcon = $('lock-icon');
  const lockTitle = $('lock-title');
  const lockMessage = $('lock-message');
  const lockDetail = $('lock-detail');
  const lockActions = $('lock-actions');

  const toastStack = $('toast-stack');

  const state = {
    active: false,
    sessionContestant: null,
    contest: null,
    problems: [],
    problemId: null,
    language: 'python',
    availableLanguageIds: [],
    languagesSignature: '',
    codeByKey: {},
    submissions: [],
    violations: { total: 0, byType: {} },
    initializedFor: null,
    runningJudge: false,
    runningMode: null,
    response: null,
    activeResultIndex: 0,
    clockOffset: 0,
    pollTimer: null,
    tickTimer: null,
    refreshing: false,
    loginBusy: false,
    tabId: Math.random().toString(36).slice(2),
    channel: null,
    multiTabLocked: false,
    waitingForTabReply: false,
    overlayType: null,
    fullscreenError: '',
    lastEventAt: {},
    lastAutoRefreshAt: 0,
    tabsSignature: '',
    hadFullscreen: false,
  };

  // ---------------------------------------------------------------------------
  // Storage helpers
  // ---------------------------------------------------------------------------

  function safeGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function safeSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* storage unavailable (private mode, quota) — ignore */
    }
  }

  function languageStorageKey(contestantId) {
    return `codetrack:v2:${contestantId}:language`;
  }

  function currentCodeStorageKey() {
    if (!state.sessionContestant || !state.problemId) return null;
    return `codetrack:v2:${state.sessionContestant.id}:code:${state.problemId}:${state.language}`;
  }

  function currentProblem() {
    return state.problems.find((problem) => problem.id === state.problemId) || null;
  }

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function serverNow() {
    return Date.now() + state.clockOffset;
  }

  function isRunning() {
    return Boolean(
      state.active &&
        state.contest &&
        state.contest.phase === 'running' &&
        state.contest.endsAt != null &&
        serverNow() < state.contest.endsAt
    );
  }

  function canEditNow() {
    return Boolean(isRunning() && !state.overlayType && !state.multiTabLocked);
  }

  function formatDuration(ms) {
    const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }

  function formatDateTime(ms) {
    try {
      return new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    } catch {
      return new Date(ms).toLocaleString();
    }
  }

  function toast(message, tone = 'info', duration = 4500) {
    const node = el('div', `toast toast-${tone}`, message);
    toastStack.append(node);
    while (toastStack.children.length > 4) toastStack.firstElementChild.remove();
    window.setTimeout(() => node.remove(), duration);
  }

  // ---------------------------------------------------------------------------
  // Editor
  // ---------------------------------------------------------------------------

  function refreshLineNumbers() {
    const count = editor.value.split('\n').length;
    if (lineNumbers.dataset.count !== String(count)) {
      lineNumbers.dataset.count = String(count);
      let text = '';
      for (let i = 1; i <= count; i += 1) text += `${i}\n`;
      lineNumbers.textContent = text;
    }
    lineNumbers.scrollTop = editor.scrollTop;
  }

  function currentCode() {
    const key = currentCodeStorageKey();
    if (!key) return;
    const code = editor.value;
    state.codeByKey[key] = code;
    safeSet(key, code);
  }

  function handleEditorChange() {
    if (!state.active) return;
    currentCode();
    refreshLineNumbers();
  }

  function loadCodeForCurrent() {
    if (!state.sessionContestant || !state.problemId) return;
    const key = currentCodeStorageKey();
    const problem = currentProblem();
    let code = state.codeByKey[key];
    if (code === undefined) {
      const stored = safeGet(key);
      if (stored !== null) {
        code = stored;
      } else {
        code =
          (problem && problem.starters && problem.starters[state.language]) ||
          GENERIC_STARTERS[state.language] ||
          '';
      }
    }
    state.codeByKey[key] = code;
    editor.value = code;
    editor.scrollTop = 0;
    editor.scrollLeft = 0;
    editor.selectionStart = 0;
    editor.selectionEnd = 0;
    refreshLineNumbers();
  }

  function handleEditorKeyDown(event) {
    if (!canEditNow()) return;
    const mod = event.ctrlKey || event.metaKey;

    if (mod && event.key === 'Enter') {
      event.preventDefault();
      if (!state.runningJudge) runJudge('run');
      return;
    }

    if (event.key === 'Tab') {
      event.preventDefault();
      const { selectionStart: start, selectionEnd: end, value } = editor;

      if (!event.shiftKey) {
        editor.setRangeText('    ', start, end, 'end');
        handleEditorChange();
        return;
      }

      // Shift+Tab: remove up to 4 leading spaces from the selected line(s).
      const firstLineStart = value.lastIndexOf('\n', start - 1) + 1;
      const spansMultipleLines = value.slice(start, end).includes('\n');

      if (!spansMultipleLines) {
        const leading = value.slice(firstLineStart).match(/^( {1,4}|\t)/);
        if (!leading) return;
        const remove = leading[0].length;
        editor.setRangeText('', firstLineStart, firstLineStart + remove, 'end');
        editor.selectionStart = Math.max(firstLineStart, start - remove);
        editor.selectionEnd = Math.max(firstLineStart, end - remove);
        handleEditorChange();
        return;
      }

      const lastLineEnd = end > start && value[end - 1] === '\n' ? end - 1 : end;
      const nextBreak = value.indexOf('\n', lastLineEnd);
      const blockEnd = nextBreak === -1 ? value.length : nextBreak;
      const block = value.slice(firstLineStart, blockEnd);
      const replacement = block
        .split('\n')
        .map((line) => line.replace(/^( {1,4}|\t)/, ''))
        .join('\n');
      editor.setRangeText(replacement, firstLineStart, blockEnd, 'select');
      handleEditorChange();
      return;
    }

    if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !mod) {
      const { selectionStart: start, selectionEnd: end, value } = editor;
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const linePrefix = value.slice(lineStart, start);
      const leading = linePrefix.match(/^[ \t]*/);
      let indent = leading ? leading[0] : '';
      if (linePrefix.trimEnd().endsWith(':')) indent += '    ';
      if (!indent) return; // let the browser insert a plain newline
      event.preventDefault();
      editor.setRangeText(`\n${indent}`, start, end, 'end');
      handleEditorChange();
    }
  }

  // ---------------------------------------------------------------------------
  // Problem tabs & statement
  // ---------------------------------------------------------------------------

  function acceptedProblemSet() {
    const set = new Set();
    for (const submission of state.submissions || []) {
      if (submission.verdict === 'accepted') set.add(submission.problemId);
    }
    return set;
  }

  function tabsSignature() {
    const accepted = acceptedProblemSet();
    return `${state.problemId}|${state.runningJudge}|${state.problems
      .map((problem) => `${problem.id}:${accepted.has(problem.id) ? 1 : 0}`)
      .join(',')}`;
  }

  function syncProblemTabs(force = false) {
    const signature = tabsSignature();
    if (!force && signature === state.tabsSignature) return;
    state.tabsSignature = signature;

    problemTabs.replaceChildren();
    const accepted = acceptedProblemSet();
    state.problems.forEach((problem, index) => {
      const active = problem.id === state.problemId;
      const tab = el('button', `problem-tab${active ? ' is-active' : ''}`);
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
      tab.disabled = state.runningJudge;
      tab.append(el('span', 'problem-num', String(index + 1)));
      tab.append(el('span', 'problem-tab-title', problem.title));
      const diff = String(problem.difficulty || 'Medium').toLowerCase();
      tab.append(el('span', `tab-diff tab-diff-${diff}`, problem.difficulty || 'Medium'));
      if (accepted.has(problem.id)) tab.append(el('span', 'tab-check', '✓'));
      tab.title = `${problem.title} — ${problem.difficulty || 'Medium'}`;
      tab.addEventListener('click', () => switchProblem(problem.id));
      problemTabs.append(tab);
    });
  }

  function appendSpecSection(root, heading, items) {
    if (!Array.isArray(items) || items.length === 0) return;
    root.append(el('h2', '', heading));
    const list = el('ul', 'spec-list');
    for (const html of items) {
      const li = el('li', '');
      li.innerHTML = html;
      list.append(li);
    }
    root.append(list);
  }

  function renderProblemStatement() {
    problemContent.replaceChildren();
    const problem = currentProblem();
    if (!problem) return;
    const statement = problem.statement || {};

    const head = el('div', 'problem-head');
    head.append(el('h1', '', problem.title));
    const difficulty = problem.difficulty || 'Medium';
    head.append(el('span', `badge badge-${difficulty.toLowerCase()}`, difficulty));
    problemContent.append(head);

    for (const html of statement.intro || []) {
      const p = el('p', 'problem-desc');
      p.innerHTML = html;
      problemContent.append(p);
    }

    appendSpecSection(problemContent, 'Input', statement.input);
    appendSpecSection(problemContent, 'Output', statement.output);

    if (Array.isArray(statement.examples) && statement.examples.length > 0) {
      problemContent.append(el('h2', '', 'Examples'));
      statement.examples.forEach((example, index) => {
        const box = el('div', 'example');
        box.append(el('div', 'example-title', `Example ${index + 1}`));
        const grid = el('div', 'example-grid');
        for (const [label, value] of [
          ['Input', example.input],
          ['Output', example.output],
        ]) {
          const col = el('div', '');
          col.append(el('div', 'code-label', label));
          const pre = el('pre', '');
          pre.textContent = value;
          col.append(pre);
          grid.append(col);
        }
        box.append(grid);
        if (example.note) {
          const note = el('p', 'example-note');
          note.innerHTML = example.note;
          box.append(note);
        }
        problemContent.append(box);
      });
    }

    appendSpecSection(problemContent, 'Constraints', statement.constraints);

    const sampleCount =
      Array.isArray(statement.examples) && statement.examples.length > 0
        ? statement.examples.length
        : 3;
    const note = el('div', 'note');
    note.innerHTML =
      `<strong>How judging works.</strong> Your program must read from standard input and write to standard output. ` +
      `<em>Run samples</em> checks the ${sampleCount} examples above; <em>Submit</em> runs the full test suite ` +
      `(including hidden tests) and stops at the first failure. Output is compared token by token, so extra spaces ` +
      `or blank lines are ignored. C++ and Java are compiled once per submission. Limits per test: 3&nbsp;seconds, ` +
      `8&nbsp;MB of output, and 256&nbsp;MB heap for Node.js/Java or 512&nbsp;MB for Python/C++.`;
    problemContent.append(note);
  }

  function switchProblem(problemId) {
    if (!state.active || state.runningJudge) return;
    if (problemId === state.problemId) return;
    if (!state.problems.some((problem) => problem.id === problemId)) return;
    currentCode();
    state.problemId = problemId;
    state.response = null;
    state.activeResultIndex = 0;
    syncProblemTabs(true);
    renderProblemStatement();
    problemScroll.scrollTop = 0;
    loadCodeForCurrent();
    renderEmpty();
    if (canEditNow()) editor.focus();
  }

  function populateLanguageSelect(languages) {
    state.availableLanguageIds = languages.map((language) => language.id);
    state.languagesSignature = state.availableLanguageIds.join(',');
    languageSelect.replaceChildren();
    for (const language of languages) {
      const option = el('option', '', language.label);
      option.value = language.id;
      languageSelect.append(option);
    }
  }

  // ---------------------------------------------------------------------------
  // Results rendering
  // ---------------------------------------------------------------------------

  function renderEmpty() {
    const problem = currentProblem();
    const sampleCount =
      problem && problem.statement && Array.isArray(problem.statement.examples)
        ? problem.statement.examples.length
        : 3;
    results.replaceChildren();
    const wrap = el('div', 'results-empty');
    wrap.append(el('div', 'empty-icon', '{ }'));
    wrap.append(
      el(
        'p',
        '',
        `Run your code against the ${sampleCount} sample tests, or submit it to be judged against the full hidden test suite.`
      )
    );
    results.append(wrap);
  }

  function renderLoading(mode) {
    results.replaceChildren();
    const wrap = el('div', 'results-loading');
    wrap.append(el('span', 'loading-spinner'));
    wrap.append(
      el(
        'span',
        '',
        mode === 'run'
          ? 'Running your code on the sample tests…'
          : 'Judging your solution against all tests…'
      )
    );
    results.append(wrap);
  }

  function renderErrorBanner(title, message) {
    results.replaceChildren();
    const banner = el('div', 'banner tone-bad');
    banner.append(el('div', 'banner-icon', '✕'));
    const body = el('div', 'banner-body');
    body.append(el('div', 'banner-title', title));
    body.append(el('div', 'banner-sub', message));
    banner.append(body);
    results.append(banner);
  }

  function buildDetailBlock(label, text, extraClass, fullWidth) {
    const block = el('div', `detail-block${fullWidth ? ' full' : ''}${extraClass ? ` ${extraClass}` : ''}`);
    block.append(el('div', 'detail-label', label));
    const pre = el('pre', '');
    if (text) {
      pre.textContent = text;
    } else {
      pre.classList.add('empty-output');
      pre.textContent = '(no output)';
    }
    block.append(pre);
    return block;
  }

  function renderDetail(result) {
    const meta = STATUS_META[result.status] || {
      label: result.status,
      tone: 'bad',
      icon: '?',
      dot: 'bad',
    };

    const detail = el('div', 'detail');
    const head = el('div', 'detail-head');
    head.append(el('span', 'detail-name', result.name));
    head.append(el('span', `status-pill ${meta.tone}`, meta.label));
    head.append(el('span', 'detail-time', `${result.timeMs} ms`));
    detail.append(head);

    const hasDetails = typeof result.input === 'string';
    if (!hasDetails) {
      detail.append(
        el(
          'p',
          'muted-note',
          'Hidden test passed. Its input and expected output are revealed only when a test fails.'
        )
      );
      return detail;
    }

    const grid = el('div', 'detail-grid');
    grid.append(buildDetailBlock('Input', result.input, '', true));
    grid.append(buildDetailBlock('Expected output', result.expected, 'expected', false));

    const actualBlock = el('div', 'detail-block actual');
    actualBlock.append(el('div', 'detail-label', 'Your output'));
    const actualPre = el('pre', result.passed ? 'match' : 'mismatch');
    if (result.actual) {
      actualPre.textContent = result.actual;
    } else {
      actualPre.classList.add('empty-output');
      actualPre.textContent = '(no output)';
    }
    actualBlock.append(actualPre);
    grid.append(actualBlock);

    if (result.stderr) {
      const stderrBlock = el('div', 'detail-block stderr full');
      stderrBlock.append(el('div', 'detail-label', 'Stderr'));
      const stderrPre = el('pre', '');
      stderrPre.textContent = result.stderr;
      stderrBlock.append(stderrPre);
      grid.append(stderrBlock);
    }

    detail.append(grid);
    return detail;
  }

  function renderResponse() {
    const payload = state.response;
    if (!payload) {
      renderEmpty();
      return;
    }

    const meta = STATUS_META[payload.verdict] || {
      label: payload.verdict,
      tone: 'bad',
      icon: '?',
      dot: 'bad',
    };
    const isRun = payload.mode === 'run';

    results.replaceChildren();

    const banner = el('div', `banner tone-${meta.tone}`);
    banner.append(el('div', 'banner-icon', meta.icon));
    const body = el('div', 'banner-body');
    const title =
      payload.verdict === 'accepted' ? (isRun ? 'Sample tests passed' : 'Accepted') : meta.label;
    body.append(el('div', 'banner-title', title));

    const parts = [];
    if (payload.verdict === 'compile_error') {
      parts.push('compilation failed', `${payload.timeMs} ms`);
    } else {
      parts.push(`${payload.passed}/${payload.total} ${isRun ? 'sample tests' : 'tests'} passed`);
      parts.push(`${payload.timeMs} ms total`);
      if (payload.stoppedEarly) parts.push('stopped at the first failing test');
    }
    body.append(el('div', 'banner-sub', parts.join(' · ')));
    banner.append(body);
    results.append(banner);

    if (payload.verdict === 'compile_error') {
      const detail = el('div', 'detail');
      const head = el('div', 'detail-head');
      head.append(el('span', 'detail-name', 'Compiler output'));
      head.append(el('span', 'status-pill bad', 'Compile Error'));
      head.append(el('span', 'detail-time', `${payload.timeMs} ms`));
      detail.append(head);
      const grid = el('div', 'detail-grid');
      grid.append(buildDetailBlock('Messages', payload.compileError || '', 'stderr', true));
      detail.append(grid);
      results.append(detail);
      return;
    }

    if (payload.results.length > 1) {
      const tabs = el('div', 'test-tabs');
      tabs.setAttribute('role', 'tablist');
      tabs.setAttribute('aria-label', 'Test results');
      payload.results.forEach((result, i) => {
        const resultMeta = STATUS_META[result.status] || { dot: 'bad', label: result.status };
        const tab = el('button', `test-tab${i === state.activeResultIndex ? ' is-active' : ''}`);
        tab.type = 'button';
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-selected', i === state.activeResultIndex ? 'true' : 'false');
        tab.append(el('span', `status-dot ${resultMeta.dot}`));
        tab.append(el('span', '', result.sample ? result.name : `Test ${result.index + 1}`));
        tab.title = `${result.name} — ${resultMeta.label}`;
        tab.addEventListener('click', () => {
          state.activeResultIndex = i;
          renderResponse();
        });
        tabs.append(tab);
      });
      results.append(tabs);
    }

    const active = payload.results[state.activeResultIndex] || payload.results[0];
    if (active) results.append(renderDetail(active));
  }

  // ---------------------------------------------------------------------------
  // Anti-cheat: events, fullscreen, tab lock
  // ---------------------------------------------------------------------------

  async function sendEvent(type, detail) {
    try {
      const response = await fetch('/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, detail: String(detail || '').slice(0, 300) }),
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (response.status === 401) {
        handleSessionEnded((payload && payload.error) || 'Your session has ended. Sign in again.');
        return;
      }
      if (response.status === 403) {
        if (payload && payload.code === 'blocked') showBlockedView(payload.error);
        return;
      }
      if (response.ok && payload && payload.violations) {
        state.violations = payload.violations;
        updateTopbar();
      }
    } catch {
      /* network hiccup — event was still blocked client-side */
    }
  }

  function reportViolation(type, detail, message) {
    if (!state.active) return;
    const now = Date.now();
    const minGap =
      type === 'tab_switch' || type === 'window_blur' || type === 'fullscreen_exit' ? 900 : 300;
    const last = state.lastEventAt[type] || 0;
    if (now - last < minGap) return;
    state.lastEventAt[type] = now;
    if (message) toast(message, 'warn');
    sendEvent(type, detail);
  }

  function contestWindowActive() {
    return state.active && isRunning();
  }

  function clipboardGuardsEnabled() {
    return contestWindowActive() && (!state.contest || state.contest.settings.blockPaste !== false);
  }

  function resetLastEvents() {
    state.lastEventAt = {};
  }

  function setupTabChannel() {
    if (typeof BroadcastChannel === 'undefined' || !state.sessionContestant) return;
    state.tabId = Math.random().toString(36).slice(2);
    let channel;
    try {
      channel = new BroadcastChannel(`codetrack-tab-${state.sessionContestant.id}`);
    } catch {
      return;
    }
    state.channel = channel;
    channel.onmessage = (event) => {
      const msg = event.data || {};
      if (!state.active) return;
      if (msg.type === 'hello' && msg.tabId !== state.tabId) {
        if (!state.multiTabLocked) channel.postMessage({ type: 'here', tabId: state.tabId });
      } else if (msg.type === 'here' && state.waitingForTabReply && msg.tabId !== state.tabId) {
        state.waitingForTabReply = false;
        state.multiTabLocked = true;
        reportViolation(
          'multi_tab',
          'A second tab opened the contest with the same access code.',
          'This contest is already open in another tab; this tab has been locked.'
        );
        applyPhaseUi();
      }
    };
    state.waitingForTabReply = true;
    try {
      channel.postMessage({ type: 'hello', tabId: state.tabId });
    } catch {
      /* ignore */
    }
    window.setTimeout(() => {
      state.waitingForTabReply = false;
    }, 600);
  }

  async function enterFullscreen() {
    if (!state.active) return;
    state.fullscreenError = '';
    try {
      if (!document.fullscreenElement) {
        if (typeof document.documentElement.requestFullscreen !== 'function') {
          throw new Error('fullscreen is not supported by this browser');
        }
        await document.documentElement.requestFullscreen();
      }
    } catch (err) {
      state.fullscreenError = `Fullscreen request failed: ${
        err && err.message ? err.message : 'not allowed'
      }. Click "Enter fullscreen" again, or ask the organizer to disable fullscreen enforcement.`;
      if (state.overlayType === 'fullscreen') renderOverlay();
      return;
    }
    applyPhaseUi();
  }

  function handleFullscreenChange() {
    const has = Boolean(document.fullscreenElement);
    const lost = state.hadFullscreen && !has;
    state.hadFullscreen = has;
    if (!state.active) return;
    if (lost && isRunning() && !state.multiTabLocked) {
      reportViolation(
        'fullscreen_exit',
        'Exited fullscreen mode during the contest',
        'Fullscreen exit recorded. Return to fullscreen to continue.'
      );
    }
    applyPhaseUi();
  }

  // ---------------------------------------------------------------------------
  // Overlay & phase UI
  // ---------------------------------------------------------------------------

  function setOverlayDetail(text) {
    if (text) {
      lockDetail.hidden = false;
      lockDetail.textContent = text;
    } else {
      lockDetail.hidden = true;
      lockDetail.textContent = '';
    }
  }

  function addOverlayAction(label, className, handler) {
    const btn = el('button', `btn ${className}`, label);
    btn.type = 'button';
    btn.addEventListener('click', handler);
    lockActions.append(btn);
    return btn;
  }

  function renderOverlay() {
    const type = state.overlayType;
    if (!type) {
      lockOverlay.hidden = true;
      lockActions.replaceChildren();
      return;
    }
    lockOverlay.hidden = false;
    lockActions.replaceChildren();
    lockDetail.hidden = true;
    lockDetail.textContent = '';
    const name = state.sessionContestant ? state.sessionContestant.name : 'contestant';

    if (type === 'multitab') {
      lockIcon.textContent = '!';
      lockTitle.textContent = 'Contest already open';
      lockMessage.textContent =
        'This access code is already open in another tab for this contest. Close this tab and continue in the original one. If you closed the other tab, reload this page.';
      addOverlayAction('Reload', 'btn-secondary', () => window.location.reload());
      addOverlayAction('Sign out', 'btn-ghost', doLogout);
      return;
    }

    if (type === 'fullscreen') {
      lockIcon.textContent = '⛶';
      lockTitle.textContent = 'Fullscreen required';
      lockMessage.textContent =
        'The contest must be taken in fullscreen mode. Leaving fullscreen or switching tabs is recorded and reported to the organizer.';
      if (state.fullscreenError) setOverlayDetail(state.fullscreenError);
      addOverlayAction('Enter fullscreen', 'btn-primary', enterFullscreen);
      addOverlayAction('Sign out', 'btn-ghost', doLogout);
      return;
    }

    if (type === 'prestart') {
      lockIcon.textContent = '◷';
      lockTitle.textContent = 'Contest starts soon';
      const startAt = state.contest && state.contest.startAt;
      lockMessage.textContent = startAt
        ? `The contest is scheduled to start at ${formatDateTime(startAt)}. Keep this page open — the workspace unlocks automatically.`
        : 'The contest is scheduled to start soon. Keep this page open — the workspace unlocks automatically.';
      setOverlayDetail('Starts in --:--:--');
      addOverlayAction('Sign out', 'btn-ghost', doLogout);
      return;
    }

    if (type === 'waiting') {
      lockIcon.textContent = '…';
      lockTitle.textContent = 'Waiting for the organizer';
      lockMessage.textContent =
        'The contest has not been started yet. Keep this page open — the workspace unlocks automatically as soon as the organizer starts the contest.';
      setOverlayDetail(`Signed in as ${name}.`);
      addOverlayAction('Sign out', 'btn-ghost', doLogout);
      return;
    }

    if (type === 'ended') {
      lockIcon.textContent = '✓';
      lockTitle.textContent = 'Contest ended';
      lockMessage.textContent =
        'Time is up — submissions are closed. Thank you for participating. You can sign out now.';
      if (state.contest && state.contest.endedAt) {
        setOverlayDetail(`Ended at ${formatDateTime(state.contest.endedAt)}`);
      }
      addOverlayAction('Sign out', 'btn-primary', doLogout);
      return;
    }
  }

  function setOverlay(type) {
    if (state.overlayType === type) return;
    state.overlayType = type;
    renderOverlay();
  }

  function updateJudgeButtonLabels() {
    for (const [btn, mode] of [
      [runBtn, 'run'],
      [submitBtn, 'submit'],
    ]) {
      const label = btn.querySelector('.btn-label');
      if (!label) continue;
      const loading = state.runningJudge && state.runningMode === mode;
      btn.classList.toggle('is-loading', loading);
      label.textContent = loading
        ? mode === 'run'
          ? 'Running…'
          : 'Judging…'
        : mode === 'run'
          ? 'Run samples'
          : 'Submit';
    }
  }

  function updateControls() {
    if (!state.active) return;
    const editable = canEditNow();
    editor.readOnly = !editable;
    editor.classList.toggle('is-locked', !editable);
    languageSelect.disabled = !editable || state.runningJudge;
    resetBtn.disabled = !editable || state.runningJudge;
    runBtn.disabled = !editable || state.runningJudge;
    submitBtn.disabled = !editable || state.runningJudge;
    updateJudgeButtonLabels();
    syncProblemTabs();
  }

  function applyPhaseUi() {
    if (!state.active) return;
    let type = null;
    if (state.multiTabLocked) {
      type = 'multitab';
    } else if (state.contest) {
      const phase = state.contest.phase;
      if (phase === 'running') {
        if (state.contest.settings.requireFullscreen && !document.fullscreenElement) type = 'fullscreen';
      } else if (phase === 'scheduled') {
        type = 'prestart';
      } else if (phase === 'idle') {
        type = 'waiting';
      } else if (phase === 'ended') {
        type = 'ended';
      }
    }
    if (type !== 'fullscreen') state.fullscreenError = '';
    const wasFullscreenOverlay = state.overlayType === 'fullscreen';
    setOverlay(type);
    if (wasFullscreenOverlay && type === 'fullscreen' && state.fullscreenError) renderOverlay();
    if (state.contest && state.contest.phase !== 'running' && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    updateControls();
    updateTimerDisplay();
  }

  function updateTimerDisplay() {
    if (!state.contest || !state.active) {
      contestTimer.hidden = true;
      contestPhase.hidden = true;
      return;
    }
    const c = state.contest;
    const now = serverNow();
    contestPhase.hidden = false;
    contestTimer.hidden = false;
    contestPhase.textContent = PHASE_LABELS[c.phase] || c.phase;
    contestPhase.className = `phase-pill phase-${c.phase}`;

    if (c.phase === 'running') {
      const remaining = Math.max(0, c.endsAt - now);
      contestTimer.textContent = formatDuration(remaining);
      contestTimer.classList.toggle('is-urgent', remaining <= 5 * 60 * 1000);
      if (remaining <= 0 && Date.now() - state.lastAutoRefreshAt > 3000) {
        state.lastAutoRefreshAt = Date.now();
        refreshContest(true);
      }
    } else if (c.phase === 'scheduled') {
      const remaining = state.contest.startAt != null ? Math.max(0, c.startAt - now) : 0;
      const text = formatDuration(remaining);
      contestTimer.textContent = `Starts in ${text}`;
      contestTimer.classList.remove('is-urgent');
      if (state.overlayType === 'prestart') setOverlayDetail(`Starts in ${text}`);
      if (remaining <= 0 && Date.now() - state.lastAutoRefreshAt > 3000) {
        state.lastAutoRefreshAt = Date.now();
        refreshContest(true);
      }
    } else if (c.phase === 'ended') {
      contestTimer.textContent = 'Ended';
      contestTimer.classList.remove('is-urgent');
    } else {
      contestTimer.textContent = 'Not started';
      contestTimer.classList.remove('is-urgent');
    }
  }

  // ---------------------------------------------------------------------------
  // Topbar, watermark, payload application
  // ---------------------------------------------------------------------------

  function updateTopbar() {
    if (!state.active || !state.sessionContestant) {
      contestantPill.hidden = true;
      flagsPill.hidden = true;
      logoutBtn.hidden = true;
      contestPhase.hidden = true;
      contestTimer.hidden = true;
      topbarHint.hidden = false;
      return;
    }
    contestantPill.hidden = false;
    contestantPill.textContent = state.sessionContestant.name;
    logoutBtn.hidden = false;
    topbarHint.hidden = true;

    const total = (state.violations && state.violations.total) || 0;
    if (total > 0) {
      flagsPill.hidden = false;
      flagsPill.textContent = `Flags: ${total}`;
      const parts = Object.entries((state.violations && state.violations.byType) || {}).map(
        ([type, count]) => `${type} × ${count}`
      );
      flagsPill.title = `Recorded anti-cheat events: ${parts.join(', ')}`;
    } else {
      flagsPill.hidden = true;
    }
  }

  function updateWatermark() {
    if (!state.sessionContestant) {
      watermark.textContent = '';
      return;
    }
    const label = `${state.sessionContestant.name} · ID ${state.sessionContestant.id}`;
    const lines = [];
    for (let row = 0; row < 16; row += 1) {
      const cells = [];
      for (let col = 0; col < 5; col += 1) cells.push(label);
      lines.push(cells.join('      '));
    }
    watermark.textContent = lines.join('\n');
  }

  function applyContestPayload(payload) {
    const prevPhase = state.contest ? state.contest.phase : null;
    state.contest = payload.contest;
    state.clockOffset = payload.contest.serverNow - Date.now();
    state.problems = Array.isArray(payload.problems) ? payload.problems : [];
    state.submissions = Array.isArray(payload.submissions) ? payload.submissions : [];
    state.violations = payload.violations || { total: 0, byType: {} };

    const contestantId = payload.contestant.id;
    if (state.initializedFor !== contestantId) {
      state.initializedFor = contestantId;
      state.sessionContestant = payload.contestant;
      const languages =
        Array.isArray(payload.languages) && payload.languages.length > 0
          ? payload.languages
          : FALLBACK_LANGUAGES;
      populateLanguageSelect(languages);
      const storedLanguage = safeGet(languageStorageKey(contestantId));
      state.language = state.availableLanguageIds.includes(storedLanguage)
        ? storedLanguage
        : state.availableLanguageIds[0] || 'python';
      languageSelect.value = state.language;
      state.problemId = state.problems.length > 0 ? state.problems[0].id : null;
      state.response = null;
      state.activeResultIndex = 0;
      state.tabsSignature = '';
      syncProblemTabs(true);
      renderProblemStatement();
      loadCodeForCurrent();
      renderEmpty();
      updateWatermark();
    } else if (payload.contestant) {
      state.sessionContestant = payload.contestant;
    }

    updateTopbar();
    if (prevPhase !== 'running' && state.contest.phase === 'running') {
      toast('The contest has started. Good luck!', 'info');
    }
    if (prevPhase === 'running' && state.contest.phase === 'ended') {
      toast('Time is up — the contest has ended.', 'warn', 8000);
    }
    applyPhaseUi();
  }

  async function refreshContest(silent = true) {
    if (!state.active || state.refreshing) return;
    state.refreshing = true;
    try {
      const response = await fetch('/api/contest', { headers: { Accept: 'application/json' } });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (response.status === 401) {
        handleSessionEnded(
          (payload && payload.error) || 'Your session has ended. Sign in again with your access code.'
        );
        return;
      }
      if (response.status === 403) {
        const code = payload && payload.code;
        if (code === 'blocked') {
          showBlockedView(payload.error);
          return;
        }
        if (code === 'admin_session') {
          handleSessionEnded(
            'You are signed in as the organizer in this browser. Sign in with a contestant access code.'
          );
          return;
        }
        throw new Error((payload && payload.error) || `HTTP ${response.status}`);
      }
      if (!response.ok) throw new Error((payload && payload.error) || `HTTP ${response.status}`);
      applyContestPayload(payload);
    } catch (err) {
      if (!silent) {
        toast(
          `Could not refresh contest status: ${err instanceof Error ? err.message : String(err)}`,
          'warn'
        );
      }
    } finally {
      state.refreshing = false;
    }
  }

  function startPolling() {
    stopIntervals();
    state.pollTimer = window.setInterval(() => {
      if (state.active) refreshContest(true);
    }, 5000);
    state.tickTimer = window.setInterval(() => {
      if (state.active) updateTimerDisplay();
    }, 250);
  }

  function stopIntervals() {
    if (state.pollTimer) window.clearInterval(state.pollTimer);
    if (state.tickTimer) window.clearInterval(state.tickTimer);
    state.pollTimer = null;
    state.tickTimer = null;
  }

  // ---------------------------------------------------------------------------
  // Session lifecycle
  // ---------------------------------------------------------------------------

  function cleanupSession() {
    state.active = false;
    stopIntervals();
    if (state.channel) {
      try {
        state.channel.close();
      } catch {
        /* ignore */
      }
      state.channel = null;
    }
    state.waitingForTabReply = false;
    state.multiTabLocked = false;
    state.overlayType = null;
    lockOverlay.hidden = true;
    lockActions.replaceChildren();
    state.fullscreenError = '';
    state.hadFullscreen = Boolean(document.fullscreenElement);
    state.sessionContestant = null;
    state.contest = null;
    state.problems = [];
    state.problemId = null;
    state.submissions = [];
    state.violations = { total: 0, byType: {} };
    state.initializedFor = null;
    state.tabsSignature = '';
    state.response = null;
    state.runningJudge = false;
    state.runningMode = null;
    state.refreshing = false;
    state.languagesSignature = '';
    state.availableLanguageIds = [];
    state.codeByKey = {};
    resetLastEvents();
    workspace.hidden = true;
    watermark.textContent = '';
    editor.value = '';
    editor.readOnly = false;
    languageSelect.replaceChildren();
    problemTabs.replaceChildren();
    problemContent.replaceChildren();
    results.replaceChildren();
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    updateTopbar();
  }

  function showLoginError(message) {
    loginError.hidden = !message;
    loginError.textContent = message || '';
  }

  function showLoginView(message) {
    cleanupSession();
    blockedView.hidden = true;
    workspace.hidden = true;
    loginView.hidden = false;
    showLoginError(message || '');
    window.setTimeout(() => accessCodeInput.focus(), 0);
  }

  function showBlockedView(message) {
    cleanupSession();
    loginView.hidden = true;
    workspace.hidden = true;
    blockedView.hidden = false;
    blockedMessage.textContent =
      message || 'This access code has been locked by the organizer. Contact the organizer if you think this is a mistake.';
  }

  function handleSessionEnded(message) {
    if (!state.active && loginView.hidden === false) {
      showLoginView(message);
      return;
    }
    showLoginView(message || 'Your session has ended. Sign in again with your access code.');
  }

  async function enterContestSession() {
    cleanupSession();
    loginView.hidden = true;
    blockedView.hidden = true;
    try {
      const response = await fetch('/api/contest', { headers: { Accept: 'application/json' } });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (response.status === 401) {
        showLoginView((payload && payload.error) || 'Your session has ended. Sign in again.');
        return;
      }
      if (response.status === 403) {
        if (payload && payload.code === 'blocked') {
          showBlockedView(payload.error);
          return;
        }
        showLoginView((payload && payload.error) || 'Could not enter the contest.');
        return;
      }
      if (!response.ok) {
        showLoginView((payload && payload.error) || `Could not load the contest (HTTP ${response.status}).`);
        return;
      }

      state.active = true;
      state.sessionContestant = payload.contestant;
      state.hadFullscreen = Boolean(document.fullscreenElement);
      workspace.hidden = false;
      loginView.hidden = true;
      blockedView.hidden = true;
      setupTabChannel();
      applyContestPayload(payload);
      startPolling();
    } catch {
      showLoginView('Could not reach the CodeTrack server. Make sure it is running and try again.');
    }
  }

  async function doLogout() {
    cleanupSession();
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
    } catch {
      /* ignore */
    }
    showLoginView();
  }

  async function handleLoginSubmit(event) {
    event.preventDefault();
    if (state.loginBusy) return;
    const code = accessCodeInput.value.trim();
    if (!code) {
      showLoginError('Enter your contestant access code.');
      accessCodeInput.focus();
      return;
    }
    state.loginBusy = true;
    loginSubmit.disabled = true;
    showLoginError('');
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) {
        showLoginError((payload && payload.error) || `Sign-in failed (HTTP ${response.status}).`);
        return;
      }
      accessCodeInput.value = '';
      await enterContestSession();
    } catch {
      showLoginError('Could not reach the CodeTrack server. Check that it is running and try again.');
    } finally {
      state.loginBusy = false;
      loginSubmit.disabled = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Judging
  // ---------------------------------------------------------------------------

  async function runJudge(mode) {
    if (state.runningJudge || !canEditNow()) return;
    if (!currentProblem()) {
      renderErrorBanner('No problem selected', 'Choose a problem first.');
      return;
    }
    if (!editor.value.trim()) {
      renderErrorBanner('Nothing to judge', 'Write some code in the editor first, then try again.');
      return;
    }

    const problemId = state.problemId;
    const language = state.language;
    const code = editor.value;

    state.activeResultIndex = 0;
    state.runningJudge = true;
    state.runningMode = mode;
    updateControls();
    renderLoading(mode);

    try {
      const response = await fetch('/api/judge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ problemId, language, code, mode }),
      });

      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }

      if (response.status === 401) {
        handleSessionEnded((payload && payload.error) || 'Your session has ended. Sign in again.');
        return;
      }
      if (response.status === 403) {
        if (payload && payload.code === 'blocked') {
          showBlockedView(payload.error);
          return;
        }
        state.response = null;
        renderErrorBanner(
          payload && payload.code === 'contest_ended' ? 'Contest ended' : 'Submissions are closed',
          (payload && payload.error) || 'The contest is not running right now.'
        );
        if (payload && payload.error) toast(payload.error, 'warn');
        refreshContest(true);
        return;
      }
      if (!response.ok) {
        throw new Error((payload && payload.error) || `The judge returned HTTP ${response.status}.`);
      }

      state.response = payload;
      const firstFailure = payload.results.findIndex((result) => !result.passed);
      state.activeResultIndex = firstFailure === -1 ? 0 : firstFailure;
      renderResponse();
      refreshContest(true);
    } catch (err) {
      state.response = null;
      const message = err instanceof Error ? err.message : String(err);
      renderErrorBanner(
        'Could not judge your code',
        `${message} Make sure the CodeTrack server is running and try again.`
      );
    } finally {
      state.runningJudge = false;
      state.runningMode = null;
      if (state.active) updateControls();
    }
  }

  // ---------------------------------------------------------------------------
  // Event wiring
  // ---------------------------------------------------------------------------

  function attachEvents() {
    editor.addEventListener('input', handleEditorChange);
    editor.addEventListener('scroll', () => {
      lineNumbers.scrollTop = editor.scrollTop;
    });
    editor.addEventListener('keydown', handleEditorKeyDown);

    languageSelect.addEventListener('change', () => {
      if (!state.active || state.runningJudge || !canEditNow()) {
        languageSelect.value = state.language;
        return;
      }
      const nextLanguage = languageSelect.value;
      if (!state.availableLanguageIds.includes(nextLanguage) || nextLanguage === state.language) {
        languageSelect.value = state.language;
        return;
      }
      currentCode();
      state.language = nextLanguage;
      safeSet(languageStorageKey(state.sessionContestant.id), nextLanguage);
      state.response = null;
      state.activeResultIndex = 0;
      loadCodeForCurrent();
      renderEmpty();
      editor.focus();
    });

    resetBtn.addEventListener('click', () => {
      if (!state.active || state.runningJudge || !canEditNow()) return;
      const problem = currentProblem();
      const starter =
        (problem && problem.starters && problem.starters[state.language]) ||
        GENERIC_STARTERS[state.language] ||
        '';
      if (editor.value === starter) return;
      const confirmed = window.confirm('Reset the editor to the starter template for this language?');
      if (!confirmed) return;
      editor.value = starter;
      editor.selectionStart = 0;
      editor.selectionEnd = 0;
      handleEditorChange();
      editor.focus();
    });

    runBtn.addEventListener('click', () => runJudge('run'));
    submitBtn.addEventListener('click', () => runJudge('submit'));
    window.addEventListener('resize', refreshLineNumbers);

    loginForm.addEventListener('submit', handleLoginSubmit);
    logoutBtn.addEventListener('click', doLogout);
    blockedLogoutBtn.addEventListener('click', doLogout);

    // --- Anti-cheat listeners (active only while the contest is running) ---

    document.addEventListener(
      'contextmenu',
      (event) => {
        if (!clipboardGuardsEnabled()) return;
        event.preventDefault();
        reportViolation(
          'context_menu',
          `Right-click on ${event.target && event.target.tagName ? event.target.tagName : 'page'}`,
          'Right-click is disabled during the contest and was reported.'
        );
      },
      true
    );

    document.addEventListener(
      'copy',
      (event) => {
        if (!clipboardGuardsEnabled()) return;
        event.preventDefault();
        let length = 0;
        try {
          length = window.getSelection ? String(window.getSelection()).length : 0;
        } catch {
          length = 0;
        }
        reportViolation(
          'copy',
          `Copied ${length} character(s)`,
          'Copy is blocked during the contest and was reported.'
        );
      },
      true
    );

    document.addEventListener(
      'cut',
      (event) => {
        if (!clipboardGuardsEnabled()) return;
        event.preventDefault();
        reportViolation('cut', 'Cut attempted', 'Cut is blocked during the contest and was reported.');
      },
      true
    );

    document.addEventListener(
      'paste',
      (event) => {
        if (!clipboardGuardsEnabled()) return;
        event.preventDefault();
        let length = 0;
        try {
          length = event.clipboardData ? event.clipboardData.getData('text').length : 0;
        } catch {
          length = 0;
        }
        reportViolation(
          'paste',
          `Pasted ${length} character(s)`,
          'Paste is blocked during the contest and was reported.'
        );
      },
      true
    );

    document.addEventListener(
      'dragstart',
      (event) => {
        if (!clipboardGuardsEnabled()) return;
        event.preventDefault();
        reportViolation('drag_drop', 'Drag started', 'Drag and drop is disabled during the contest.');
      },
      true
    );
    document.addEventListener(
      'dragover',
      (event) => {
        if (clipboardGuardsEnabled()) event.preventDefault();
      },
      true
    );
    document.addEventListener(
      'drop',
      (event) => {
        if (!clipboardGuardsEnabled()) return;
        event.preventDefault();
        reportViolation('drag_drop', 'Drop attempted', 'Drag and drop is disabled during the contest and was reported.');
      },
      true
    );

    document.addEventListener(
      'keydown',
      (event) => {
        if (!contestWindowActive()) return;
        const key = String(event.key || '');
        const upper = key.toUpperCase();
        const mod = event.ctrlKey || event.metaKey;
        if (key === 'F12') {
          event.preventDefault();
          reportViolation(
            'devtools_shortcut',
            'F12',
            'Developer tools are disabled and the attempt was recorded.'
          );
          return;
        }
        if (mod && event.shiftKey && ['I', 'J', 'C', 'K'].includes(upper)) {
          event.preventDefault();
          reportViolation(
            'devtools_shortcut',
            `${event.ctrlKey ? 'Ctrl' : 'Cmd'}+Shift+${upper}`,
            'Developer-tools shortcut blocked and recorded.'
          );
          return;
        }
        if (mod && !event.shiftKey && ['U', 'S', 'P'].includes(upper)) {
          event.preventDefault();
          reportViolation(
            'devtools_shortcut',
            `${event.ctrlKey ? 'Ctrl' : 'Cmd'}+${upper}`,
            'Shortcut blocked and recorded.'
          );
          return;
        }
        if (key === 'PrintScreen') {
          reportViolation('screenshot_attempt', 'PrintScreen pressed', 'Screenshot key recorded.');
        }
      },
      true
    );

    document.addEventListener('visibilitychange', () => {
      if (!state.active) return;
      if (document.hidden) {
        if (isRunning()) {
          reportViolation(
            'tab_switch',
            'Page became hidden (tab switch or minimized window)',
            'Tab switch detected and recorded.'
          );
        }
      } else {
        if (state.contest) refreshContest(true);
        applyPhaseUi();
      }
    });

    window.addEventListener('blur', () => {
      if (!state.active || !isRunning() || document.hidden) return;
      reportViolation('window_blur', 'Browser window lost focus', 'Window focus lost and recorded.');
    });

    document.addEventListener('fullscreenchange', handleFullscreenChange);
  }

  async function boot() {
    attachEvents();
    try {
      const response = await fetch('/api/session', { headers: { Accept: 'application/json' } });
      const payload = await response.json();
      if (payload && payload.authenticated && payload.role === 'contestant') {
        await enterContestSession();
        return;
      }
      if (payload && payload.authenticated && payload.role === 'admin') {
        showLoginView(
          'You are signed in as the organizer in this browser. Enter a contestant access code here, or open the admin panel.'
        );
        return;
      }
      if (payload && payload.expired) {
        showLoginView('Your previous session ended. Sign in again with your access code.');
      } else {
        showLoginView();
      }
    } catch {
      showLoginView('Could not reach the CodeTrack server. Start it with "npm start" and reload the page.');
    }
  }

  boot();
})();
