'use strict';

(() => {
  const STARTER_CODE = {
    python: `import sys


def solve():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    # TODO: parse the intervals, merge them and print the answer


if __name__ == "__main__":
    solve()
`,
    javascript: `'use strict';
const fs = require('fs');

function solve() {
  const data = fs.readFileSync(0, 'utf8').split(/\\s+/).filter(Boolean);
  const n = Number(data[0]);
  // TODO: parse the intervals, merge them and print the answer
}

solve();
`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    int n;
    if (!(cin >> n)) return 0;
    // TODO: read the n intervals, merge them and print the answer

    return 0;
}
`,
    java: `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws IOException {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        int n = Integer.parseInt(in.readLine().trim());
        // TODO: read the n intervals, merge them and print the answer
    }
}
`,
  };

  const FALLBACK_LANGUAGES = [
    { id: 'python', label: 'Python 3' },
    { id: 'javascript', label: 'JavaScript (Node.js)' },
    { id: 'cpp', label: 'C++ (g++ 17)' },
    { id: 'java', label: 'Java' },
  ];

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

  const $ = (id) => document.getElementById(id);

  const languageSelect = $('language-select');
  const resetBtn = $('reset-btn');
  const runBtn = $('run-btn');
  const submitBtn = $('submit-btn');
  const editor = $('code-editor');
  const lineNumbers = $('line-numbers');
  const results = $('results');

  const state = {
    config: null,
    problemId: null,
    language: 'python',
    languages: FALLBACK_LANGUAGES.map((l) => l.id),
    codeByLang: {},
    running: false,
    response: null,
    activeResultIndex: 0,
  };

  // ---------- storage helpers ----------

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

  function persistCode(language, code) {
    safeSet(`codetrack:code:${language}`, code);
  }

  // ---------- editor ----------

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

  function handleEditorChange() {
    state.codeByLang[state.language] = editor.value;
    persistCode(state.language, editor.value);
    refreshLineNumbers();
  }

  function loadLanguage(language) {
    state.language = language;
    safeSet('codetrack:language', language);
    languageSelect.value = language;

    const stored = safeGet(`codetrack:code:${language}`);
    const code = stored !== null ? stored : STARTER_CODE[language] || '';
    state.codeByLang[language] = code;

    editor.value = code;
    editor.scrollTop = 0;
    editor.scrollLeft = 0;
    editor.selectionStart = 0;
    editor.selectionEnd = 0;
    refreshLineNumbers();
  }

  function handleEditorKeyDown(event) {
    const mod = event.ctrlKey || event.metaKey;

    if (mod && event.key === 'Enter') {
      event.preventDefault();
      if (!state.running) runJudge('run');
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

  // ---------- rendering helpers ----------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderEmpty() {
    const testCount = state.config ? `all ${state.config.testCount} tests` : 'the full test suite';
    const sampleCount = state.config ? state.config.sampleCount : 3;
    results.replaceChildren();
    const wrap = el('div', 'results-empty');
    wrap.append(el('div', 'empty-icon', '{ }'));
    wrap.append(
      el(
        'p',
        '',
        `Run your code against the ${sampleCount} sample tests, or submit it to be judged against ${testCount}.`
      )
    );
    results.append(wrap);
  }

  function renderLoading(mode) {
    results.replaceChildren();
    const wrap = el('div', 'results-loading');
    wrap.append(el('span', 'loading-spinner'));
    wrap.append(
      el('span', '', mode === 'run' ? 'Running your code on the sample tests…' : 'Judging your solution against all tests…')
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
    const title = payload.verdict === 'accepted' ? (isRun ? 'Sample tests passed' : 'Accepted') : meta.label;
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

  // ---------- judging ----------

  function setRunning(running, mode) {
    state.running = running;
    runBtn.disabled = running;
    submitBtn.disabled = running;
    resetBtn.disabled = running;

    const activeBtn = mode === 'run' ? runBtn : submitBtn;
    const activeLabel = activeBtn.querySelector('.btn-label');
    runBtn.classList.toggle('is-loading', running && mode === 'run');
    submitBtn.classList.toggle('is-loading', running && mode === 'submit');
    if (running) {
      activeBtn.dataset.idleLabel = activeLabel.textContent;
      activeLabel.textContent = mode === 'run' ? 'Running…' : 'Judging…';
    } else {
      const idle = activeBtn.dataset.idleLabel;
      if (idle) {
        activeLabel.textContent = idle;
        delete activeBtn.dataset.idleLabel;
      }
    }
  }

  async function runJudge(mode) {
    if (state.running) return;
    if (!editor.value.trim()) {
      renderErrorBanner('Nothing to judge', 'Write some code in the editor first, then try again.');
      return;
    }

    state.activeResultIndex = 0;
    setRunning(true, mode);
    renderLoading(mode);

    try {
      const response = await fetch('/api/judge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          problemId: state.problemId,
          language: state.language,
          code: editor.value,
          mode,
        }),
      });

      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }

      if (!response.ok) {
        throw new Error((payload && payload.error) || `The judge returned HTTP ${response.status}.`);
      }

      state.response = payload;
      const firstFailure = payload.results.findIndex((r) => !r.passed);
      state.activeResultIndex = firstFailure === -1 ? 0 : firstFailure;
      renderResponse();
    } catch (err) {
      state.response = null;
      const message = err instanceof Error ? err.message : String(err);
      renderErrorBanner(
        'Could not judge your code',
        `${message} Make sure the CodeTrack server is running and reload the page.`
      );
    } finally {
      setRunning(false, mode);
    }
  }

  // ---------- config & boot ----------

  function populateLanguages(languages) {
    state.languages = languages.map((l) => l.id);
    languageSelect.replaceChildren();
    for (const language of languages) {
      const option = el('option', '', language.label);
      option.value = language.id;
      languageSelect.append(option);
    }
  }

  function attachEvents() {
    editor.addEventListener('input', handleEditorChange);
    editor.addEventListener('scroll', () => {
      lineNumbers.scrollTop = editor.scrollTop;
    });
    editor.addEventListener('keydown', handleEditorKeyDown);

    languageSelect.addEventListener('change', () => {
      if (state.running) return;
      loadLanguage(languageSelect.value);
      if (state.response) {
        // Old results belong to the previous language; clear them on switch.
        state.response = null;
        renderEmpty();
      }
    });

    resetBtn.addEventListener('click', () => {
      if (state.running) return;
      const starter = STARTER_CODE[state.language] || '';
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
  }

  async function init() {
    attachEvents();
    renderEmpty();

    let languages = FALLBACK_LANGUAGES;
    try {
      const response = await fetch('/api/config');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const config = await response.json();
      state.config = config;
      state.problemId = config.problem.id;
      if (Array.isArray(config.languages) && config.languages.length > 0) {
        languages = config.languages;
      }
      document.title = `${config.problem.title} — CodeTrack`;
    } catch {
      renderErrorBanner(
        'Could not load the judge configuration',
        'The page is running without a connection to the CodeTrack server. Start it with "npm start" and reload.'
      );
    }

    populateLanguages(languages);

    const storedLanguage = safeGet('codetrack:language');
    const initialLanguage = languages.some((l) => l.id === storedLanguage)
      ? storedLanguage
      : languages[0].id;

    for (const language of languages) {
      const stored = safeGet(`codetrack:code:${language.id}`);
      state.codeByLang[language.id] = stored !== null ? stored : STARTER_CODE[language.id] || '';
    }

    state.language = initialLanguage;
    loadLanguage(initialLanguage);
  }

  init();
})();
