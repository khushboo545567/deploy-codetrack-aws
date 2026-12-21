'use strict';

(() => {
  const PHASE_LABELS = {
    idle: 'Waiting',
    scheduled: 'Scheduled',
    running: 'Live',
    ended: 'Ended',
  };

  const LANGUAGE_LABELS = {
    python: 'Python 3',
    javascript: 'JavaScript',
    cpp: 'C++17',
    java: 'Java',
  };

  const VERDICT_META = {
    accepted: { label: 'Accepted', tone: 'ok' },
    wrong_answer: { label: 'Wrong Answer', tone: 'bad' },
    compile_error: { label: 'Compile Error', tone: 'bad' },
    runtime_error: { label: 'Runtime Error', tone: 'bad' },
    time_limit_exceeded: { label: 'Time Limit Exceeded', tone: 'warn' },
    memory_limit_exceeded: { label: 'Memory Limit Exceeded', tone: 'warn' },
    output_limit_exceeded: { label: 'Output Limit Exceeded', tone: 'warn' },
    internal_error: { label: 'Internal Error', tone: 'bad' },
  };

  const $ = (id) => document.getElementById(id);

  const loginView = $('admin-login-view');
  const loginForm = $('admin-login-form');
  const emailInput = $('admin-email');
  const passwordInput = $('admin-password');
  const loginSubmit = $('admin-login-submit');
  const loginError = $('admin-login-error');

  const dashboard = $('admin-dashboard');
  const adminMsg = $('admin-msg');
  const adminStatusPill = $('admin-status-pill');
  const adminClock = $('admin-clock');
  const adminRefreshBtn = $('admin-refresh-btn');
  const adminLogoutBtn = $('admin-logout-btn');
  const adminTopbarHint = $('admin-topbar-hint');

  const contestStatePill = $('contest-state-pill');
  const contestWindow = $('contest-window');
  const scheduleStart = $('schedule-start');
  const scheduleDuration = $('schedule-duration');
  const scheduleBtn = $('schedule-btn');
  const startNowBtn = $('start-now-btn');
  const endNowBtn = $('end-now-btn');
  const extendMinutes = $('extend-minutes');
  const extendBtn = $('extend-btn');
  const resetBtn = $('reset-btn');

  const settingFullscreen = $('setting-fullscreen');
  const settingPaste = $('setting-paste');
  const settingDevice = $('setting-device');
  const settingsSaveBtn = $('settings-save-btn');

  const leaderboardBody = $('leaderboard-body');
  const contestantsBody = $('contestants-body');
  const alertsList = $('alerts-list');
  const submissionsBody = $('submissions-body');
  const eventsBody = $('events-body');

  const submissionModal = $('submission-modal');
  const submissionModalTitle = $('submission-modal-title');
  const submissionModalMeta = $('submission-modal-meta');
  const submissionModalCode = $('submission-modal-code');
  const submissionModalClose = $('submission-modal-close');

  const toastStack = $('admin-toast-stack');

  const state = {
    overview: null,
    clockOffset: 0,
    pollTimer: null,
    tickTimer: null,
    refreshBusy: false,
    loginBusy: false,
    scheduleDirty: false,
    settingsDirty: false,
    bannerTimer: null,
    lastAutoRefreshAt: 0,
  };

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function td(text) {
    return el('td', '', text === undefined || text === null ? '' : String(text));
  }

  function serverNow() {
    return Date.now() + state.clockOffset;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function fmtTime(ms) {
    if (ms === null || ms === undefined) return '—';
    const d = new Date(ms);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function fmtDateTime(ms) {
    if (ms === null || ms === undefined) return '—';
    try {
      return new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' });
    } catch {
      return new Date(ms).toLocaleString();
    }
  }

  function toLocalInputValue(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function fmtDuration(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
  }

  function shorten(text, max) {
    const str = String(text || '');
    if (str.length <= max) return str;
    return `${str.slice(0, max - 1)}…`;
  }

  function notify(message, tone = 'info') {
    const node = el('div', `toast toast-${tone}`, message);
    toastStack.append(node);
    while (toastStack.children.length > 4) toastStack.firstElementChild.remove();
    window.setTimeout(() => node.remove(), 5200);
  }

  function showBanner(message, tone = 'ok') {
    adminMsg.hidden = false;
    adminMsg.textContent = message;
    adminMsg.className = `admin-msg ${tone === 'bad' ? 'bad' : 'ok'}`;
    if (state.bannerTimer) window.clearTimeout(state.bannerTimer);
    state.bannerTimer = window.setTimeout(() => {
      adminMsg.hidden = true;
    }, 6500);
    notify(message, tone);
  }

  function problemTitle(id) {
    const problems = (state.overview && state.overview.problems) || [];
    const found = problems.find((problem) => problem.id === id);
    return found ? found.title : id;
  }

  function languageLabel(id) {
    return LANGUAGE_LABELS[id] || id;
  }

  function verdictMeta(verdict) {
    return VERDICT_META[verdict] || { label: verdict, tone: 'bad' };
  }

  function addEmptyRow(tbody, colspan, message) {
    const tr = el('tr', 'empty-row');
    const cell = el('td', '', message);
    cell.colSpan = colspan;
    tr.append(cell);
    tbody.append(tr);
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  function stopTimers() {
    if (state.pollTimer) window.clearInterval(state.pollTimer);
    if (state.tickTimer) window.clearInterval(state.tickTimer);
    state.pollTimer = null;
    state.tickTimer = null;
  }

  function startTimers() {
    stopTimers();
    state.pollTimer = window.setInterval(() => {
      if (state.overview) loadOverview(true);
    }, 5000);
    state.tickTimer = window.setInterval(() => {
      if (!state.overview) return;
      updateAdminClock();
      const c = state.overview.contest;
      const now = serverNow();
      if (
        ((c.phase === 'running' && now >= c.endsAt) || (c.phase === 'scheduled' && now >= c.startAt)) &&
        Date.now() - state.lastAutoRefreshAt > 2500
      ) {
        state.lastAutoRefreshAt = Date.now();
        loadOverview(true);
      }
    }, 250);
  }

  function showLoginError(message) {
    loginError.hidden = !message;
    loginError.textContent = message || '';
  }

  function showLogin(message) {
    stopTimers();
    state.overview = null;
    state.refreshBusy = false;
    state.scheduleDirty = false;
    state.settingsDirty = false;
    dashboard.hidden = true;
    submissionModal.hidden = true;
    loginView.hidden = false;
    adminStatusPill.hidden = true;
    adminClock.hidden = true;
    adminRefreshBtn.hidden = true;
    adminLogoutBtn.hidden = true;
    adminTopbarHint.hidden = false;
    showLoginError(message || '');
    passwordInput.value = '';
    window.setTimeout(() => {
      if (emailInput.value.trim()) passwordInput.focus();
      else emailInput.focus();
    }, 0);
  }

  function showDashboard() {
    loginView.hidden = true;
    dashboard.hidden = false;
    adminStatusPill.hidden = false;
    adminClock.hidden = false;
    adminRefreshBtn.hidden = false;
    adminLogoutBtn.hidden = false;
    adminTopbarHint.hidden = true;
    showLoginError('');
    startTimers();
  }

  async function loadOverview(silent = true) {
    if (state.refreshBusy) return;
    state.refreshBusy = true;
    try {
      const response = await fetch('/api/admin/overview', { headers: { Accept: 'application/json' } });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (response.status === 401) {
        showLogin((payload && payload.error) || 'Organizer session expired. Sign in again.');
        return;
      }
      if (!response.ok) {
        if (!silent) showBanner((payload && payload.error) || `Could not load overview (HTTP ${response.status}).`, 'bad');
        return;
      }
      state.overview = payload;
      state.clockOffset = payload.serverNow - Date.now();
      renderAll();
    } catch {
      if (!silent) showBanner('Could not reach the CodeTrack server.', 'bad');
    } finally {
      state.refreshBusy = false;
    }
  }

  async function adminAction(url, body, successMessage, onSuccess) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (response.status === 401) {
        showLogin((payload && payload.error) || 'Organizer session expired. Sign in again.');
        return null;
      }
      if (!response.ok) {
        showBanner((payload && payload.error) || `Request failed (HTTP ${response.status}).`, 'bad');
        await loadOverview(true);
        return null;
      }
      if (typeof onSuccess === 'function') onSuccess(payload);
      if (successMessage) showBanner(successMessage, 'ok');
      await loadOverview(true);
      return payload;
    } catch {
      showBanner('Could not reach the CodeTrack server.', 'bad');
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------

  function syncScheduleInputs() {
    if (!state.overview || state.scheduleDirty) return;
    const contest = state.overview.contest;
    scheduleDuration.value = String(contest.durationMinutes);
    scheduleStart.value = contest.startAt != null ? toLocalInputValue(contest.startAt) : '';
  }

  function syncSettingsInputs() {
    if (!state.overview || state.settingsDirty) return;
    const settings = state.overview.contest.settings || {};
    settingFullscreen.checked = Boolean(settings.requireFullscreen);
    settingPaste.checked = Boolean(settings.blockPaste);
    settingDevice.checked = Boolean(settings.singleDevice);
  }

  function updateAdminClock() {
    if (!state.overview) return;
    const contest = state.overview.contest;
    const now = serverNow();
    adminStatusPill.hidden = false;
    adminClock.hidden = false;
    adminStatusPill.textContent = PHASE_LABELS[contest.phase] || contest.phase;
    adminStatusPill.className = `phase-pill phase-${contest.phase}`;
    if (contest.phase === 'running') {
      const remaining = Math.max(0, contest.endsAt - now);
      adminClock.textContent = `${fmtDuration(remaining)} left`;
      adminClock.classList.toggle('is-urgent', remaining <= 5 * 60 * 1000);
    } else if (contest.phase === 'scheduled') {
      adminClock.textContent = `Starts in ${fmtDuration(Math.max(0, contest.startAt - now))}`;
      adminClock.classList.remove('is-urgent');
    } else if (contest.phase === 'ended') {
      adminClock.textContent = 'Ended';
      adminClock.classList.remove('is-urgent');
    } else {
      adminClock.textContent = 'Not started';
      adminClock.classList.remove('is-urgent');
    }
  }

  function renderContestCard() {
    const contest = state.overview.contest;
    const phase = contest.phase;
    contestStatePill.textContent = PHASE_LABELS[phase] || phase;
    contestStatePill.className = `phase-pill phase-${phase}`;

    let windowText;
    if (phase === 'running') {
      windowText = `Started ${fmtDateTime(contest.startedAt)} · Ends ${fmtDateTime(contest.endsAt)} · ${contest.durationMinutes} min limit`;
    } else if (phase === 'ended') {
      windowText = `Started ${fmtDateTime(contest.startedAt)} · Ended ${fmtDateTime(contest.endedAt)} · ${contest.durationMinutes} min limit`;
    } else if (phase === 'scheduled') {
      windowText = `Scheduled to start ${fmtDateTime(contest.startAt)} · ${contest.durationMinutes} min limit`;
    } else {
      windowText = `Not scheduled · default ${contest.durationMinutes} min limit`;
    }
    contestWindow.textContent = windowText;

    scheduleBtn.disabled = phase === 'running';
    startNowBtn.disabled = phase === 'running';
    scheduleStart.disabled = phase === 'running';
    scheduleDuration.disabled = phase === 'running';
    endNowBtn.disabled = phase !== 'running';
    extendBtn.disabled = phase !== 'running';
  }

  function renderLeaderboard() {
    leaderboardBody.replaceChildren();
    const rows = state.overview.leaderboard || [];
    if (rows.length === 0) {
      addEmptyRow(leaderboardBody, 8, 'No leaderboard data yet.');
      return;
    }
    for (const row of rows) {
      const tr = el('tr');
      tr.append(td(row.rank));
      const nameCell = el('td');
      nameCell.append(el('strong', '', row.name));
      tr.append(nameCell);
      tr.append(td(row.solved));
      tr.append(td(row.solved ? `${row.penaltyMinutes} min` : '—'));
      tr.append(td(row.lastAcceptedAt ? fmtTime(row.lastAcceptedAt) : '—'));
      tr.append(td(row.submissions ?? 0));
      const flagsCell = el('td');
      if ((row.violations || 0) > 0) {
        flagsCell.append(el('span', 'status-pill warn', String(row.violations)));
      } else {
        flagsCell.textContent = '0';
      }
      tr.append(flagsCell);
      const statusCell = el('td');
      if (row.blocked) {
        statusCell.append(el('span', 'status-pill bad', 'Locked'));
      } else {
        const dot = el('span', `online-dot${row.online ? ' is-online' : ''}`);
        statusCell.append(dot, document.createTextNode(row.online ? 'Online' : 'Offline'));
      }
      tr.append(statusCell);
      leaderboardBody.append(tr);
    }
  }

  function renderContestants() {
    contestantsBody.replaceChildren();
    const contestants = state.overview.contestants || [];
    if (contestants.length === 0) {
      addEmptyRow(contestantsBody, 8, 'No contestants configured.');
      return;
    }
    for (const c of contestants) {
      const tr = el('tr');
      const nameCell = el('td');
      nameCell.append(el('strong', '', c.name));
      nameCell.append(el('span', 'cell-sub', `ID ${c.id}`));
      tr.append(nameCell);

      tr.append(el('td', 'mono', c.code));

      const sessionCell = el('td');
      if (c.blocked) {
        sessionCell.append(el('span', 'status-pill bad', 'Locked'));
      } else if (c.online) {
        sessionCell.append(el('span', 'online-dot is-online'), document.createTextNode('Online'));
      } else if (c.sessionActive) {
        sessionCell.append(el('span', 'online-dot'), document.createTextNode('Session idle'));
      } else {
        sessionCell.append(el('span', 'online-dot'), document.createTextNode('No session'));
      }
      if (c.sessionActive && c.signedInAt) {
        sessionCell.append(el('span', 'cell-sub', `Signed in ${fmtTime(c.signedInAt)}`));
      } else if (c.lastSeenAt) {
        sessionCell.append(el('span', 'cell-sub', `Last seen ${fmtTime(c.lastSeenAt)}`));
      }
      tr.append(sessionCell);

      const ipCell = el('td', 'cell-wrap');
      ipCell.append(el('span', 'mono', c.lastIp || '—'));
      if (c.lastUserAgent) {
        const ua = el('span', 'cell-sub', shorten(c.lastUserAgent, 46));
        ua.title = c.lastUserAgent;
        ipCell.append(ua);
      }
      tr.append(ipCell);

      const countCell = el('td');
      countCell.append(document.createTextNode(`${c.submissions} submits`));
      countCell.append(el('span', 'cell-sub', `${c.runs} sample runs`));
      tr.append(countCell);

      tr.append(td(c.solved));

      const flagsCell = el('td');
      if (c.violationCount > 0) {
        flagsCell.append(el('span', 'status-pill warn', String(c.violationCount)));
      } else {
        flagsCell.append(document.createTextNode('0'));
      }
      if (c.plagiarismAlerts > 0) {
        flagsCell.append(el('span', 'cell-sub', `${c.plagiarismAlerts} similarity alert${c.plagiarismAlerts === 1 ? '' : 's'}`));
      }
      tr.append(flagsCell);

      const actionsCell = el('td');
      const actionWrap = el('div', 'btn-row');
      actionWrap.classList.add('admin-row-actions');
      const resetSessionBtn = el('button', 'btn btn-ghost btn-xs', 'Reset session');
      resetSessionBtn.type = 'button';
      resetSessionBtn.dataset.action = 'reset-session';
      resetSessionBtn.dataset.id = c.id;
      resetSessionBtn.title = 'Sign this contestant out and clear their device lock';
      const blockBtn = el('button', `btn btn-xs ${c.blocked ? 'btn-secondary' : 'btn-danger'}`, c.blocked ? 'Unlock' : 'Lock');
      blockBtn.type = 'button';
      blockBtn.dataset.action = 'toggle-block';
      blockBtn.dataset.id = c.id;
      blockBtn.title = c.blocked ? 'Allow this contestant to sign in and submit again' : 'Block this contestant from signing in or submitting';
      actionWrap.append(resetSessionBtn, blockBtn);
      actionsCell.append(actionWrap);
      tr.append(actionsCell);

      contestantsBody.append(tr);
    }
  }

  function renderAlerts() {
    alertsList.replaceChildren();
    const alerts = state.overview.alerts || [];
    if (alerts.length === 0) {
      alertsList.append(el('p', 'muted-line', 'No plagiarism alerts.'));
      return;
    }
    for (const alert of alerts) {
      const item = el('div', 'alert-item');
      const line = el('div', '');
      const names = Array.isArray(alert.contestantNames) ? alert.contestantNames : [];
      line.append(el('strong', '', names.join('  ↔  ') || alert.contestantIds.join(' ↔ ')));
      const percent = typeof alert.similarity === 'number' ? `${(alert.similarity * 100).toFixed(1)}%` : '—';
      line.append(
        document.createTextNode(
          ` · ${problemTitle(alert.problemId)} · ${languageLabel(alert.language)} · similarity ${percent} · ${fmtDateTime(alert.at)}`
        )
      );
      item.append(line);
      const submissionIds = Array.isArray(alert.submissionIds) ? alert.submissionIds : [];
      if (submissionIds.length) {
        item.append(
          el(
            'span',
            'cell-sub',
            `Submissions #${submissionIds.join(' vs #')} — open their code from the Submissions table to compare.`
          )
        );
      }
      alertsList.append(item);
    }
  }

  function renderSubmissions() {
    submissionsBody.replaceChildren();
    const submissions = state.overview.submissions || [];
    if (submissions.length === 0) {
      addEmptyRow(submissionsBody, 10, 'No submissions yet.');
      return;
    }
    for (const s of submissions) {
      const tr = el('tr');
      tr.append(td(fmtTime(s.submittedAt)));
      tr.append(td(s.contestantName));
      tr.append(td(problemTitle(s.problemId)));
      tr.append(td(languageLabel(s.language)));
      tr.append(td(s.mode));
      const verdictCell = el('td');
      const meta = verdictMeta(s.verdict);
      verdictCell.append(el('span', `status-pill ${meta.tone}`, meta.label));
      tr.append(verdictCell);
      tr.append(td(`${s.passed}/${s.total}`));
      tr.append(td(`${s.timeMs} ms`));
      tr.append(td(`${s.codeLength} chars`));
      const actionCell = el('td');
      const viewBtn = el('button', 'btn btn-secondary btn-xs', 'View code');
      viewBtn.type = 'button';
      viewBtn.dataset.submissionId = s.id;
      viewBtn.dataset.action = 'view-submission';
      actionCell.append(viewBtn);
      tr.append(actionCell);
      submissionsBody.append(tr);
    }
  }

  function renderEvents() {
    eventsBody.replaceChildren();
    const events = state.overview.events || [];
    if (events.length === 0) {
      addEmptyRow(eventsBody, 5, 'No activity recorded yet.');
      return;
    }
    for (const event of events) {
      const tr = el('tr');
      tr.append(td(fmtTime(event.at)));

      let who = 'System';
      if (event.actor === 'admin') who = 'Organizer';
      else if (event.contestantName) who = event.contestantName;
      else if (event.contestantId) who = `Contestant ${event.contestantId}`;
      if (event.actor === 'system' && event.contestantName) who = `${event.contestantName} (system)`;
      tr.append(td(who));

      const typeCell = el('td');
      if (event.actor === 'contestant') {
        typeCell.append(el('span', 'status-pill warn', event.type));
      } else {
        typeCell.append(el('span', 'mono', event.type));
      }
      tr.append(typeCell);

      const detailCell = el('td', 'cell-wrap', event.detail || '—');
      tr.append(detailCell);

      const deviceCell = el('td', 'cell-wrap');
      deviceCell.append(el('span', 'mono', event.ip || '—'));
      if (event.userAgent) {
        const ua = el('span', 'cell-sub', shorten(event.userAgent, 46));
        ua.title = event.userAgent;
        deviceCell.append(ua);
      }
      tr.append(deviceCell);
      eventsBody.append(tr);
    }
  }

  function renderAll() {
    if (!state.overview) return;
    updateAdminClock();
    renderContestCard();
    renderLeaderboard();
    renderContestants();
    renderAlerts();
    renderSubmissions();
    renderEvents();
    syncScheduleInputs();
    syncSettingsInputs();
  }

  // ---------------------------------------------------------------------------
  // Submission modal
  // ---------------------------------------------------------------------------

  async function openSubmissionModal(id) {
    try {
      const response = await fetch(`/api/admin/submissions/${encodeURIComponent(id)}`, {
        headers: { Accept: 'application/json' },
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (response.status === 401) {
        showLogin((payload && payload.error) || 'Organizer session expired. Sign in again.');
        return;
      }
      if (!response.ok) {
        showBanner((payload && payload.error) || `Could not load submission (HTTP ${response.status}).`, 'bad');
        return;
      }
      const s = payload.submission;
      submissionModalTitle.textContent = `Submission #${s.id} — ${s.contestantName}`;
      const verdict = verdictMeta(s.verdict);
      submissionModalMeta.textContent =
        `${problemTitle(s.problemId)} · ${languageLabel(s.language)} · ${s.mode} · ${verdict.label} · ` +
        `${s.passed}/${s.total} passed · ${s.timeMs} ms · ${fmtDateTime(s.submittedAt)} · IP ${s.ip || '—'}` +
        (s.compileError ? ` · compile output: ${shorten(s.compileError, 160)}` : '');
      submissionModalCode.textContent = s.code || '(empty)';
      submissionModal.hidden = false;
    } catch {
      showBanner('Could not reach the CodeTrack server.', 'bad');
    }
  }

  function closeSubmissionModal() {
    submissionModal.hidden = true;
    submissionModalCode.textContent = '';
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  async function handleAdminLogin(event) {
    event.preventDefault();
    if (state.loginBusy) return;
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    if (!email || !password) {
      showLoginError('Enter the organizer email and password.');
      return;
    }
    state.loginBusy = true;
    loginSubmit.disabled = true;
    showLoginError('');
    try {
      const response = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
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
      passwordInput.value = '';
      showDashboard();
      await loadOverview(false);
    } catch {
      showLoginError('Could not reach the CodeTrack server. Check that it is running.');
    } finally {
      state.loginBusy = false;
      loginSubmit.disabled = false;
    }
  }

  async function handleAdminLogout() {
    stopTimers();
    try {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
    } catch {
      /* ignore */
    }
    showLogin();
  }

  function validateDurationInput(input, label, min, max) {
    const value = Number(input.value);
    if (!Number.isInteger(value) || value < min || value > max) {
      showBanner(`${label} must be an integer between ${min} and ${max}.`, 'bad');
      return null;
    }
    return value;
  }

  function attachEvents() {
    loginForm.addEventListener('submit', handleAdminLogin);
    adminLogoutBtn.addEventListener('click', handleAdminLogout);
    adminRefreshBtn.addEventListener('click', () => loadOverview(false));

    scheduleStart.addEventListener('input', () => {
      state.scheduleDirty = true;
    });
    scheduleDuration.addEventListener('input', () => {
      state.scheduleDirty = true;
    });
    for (const checkbox of [settingFullscreen, settingPaste, settingDevice]) {
      checkbox.addEventListener('change', () => {
        state.settingsDirty = true;
      });
    }

    scheduleBtn.addEventListener('click', async () => {
      const raw = scheduleStart.value;
      if (!raw) {
        showBanner('Choose a contest start date and time first.', 'bad');
        return;
      }
      const date = new Date(raw);
      if (Number.isNaN(date.getTime())) {
        showBanner('Start time is not a valid date/time.', 'bad');
        return;
      }
      const duration = validateDurationInput(scheduleDuration, 'Duration', 1, 1440);
      if (duration === null) return;
      await adminAction(
        '/api/admin/contest/schedule',
        { startAt: date.toISOString(), durationMinutes: duration },
        'Schedule saved.',
        () => {
          state.scheduleDirty = false;
        }
      );
    });

    startNowBtn.addEventListener('click', async () => {
      const duration = validateDurationInput(scheduleDuration, 'Duration', 1, 1440);
      if (duration === null) return;
      if (
        !window.confirm(
          'Start the contest now? Contestants will be able to read the problems and submit code immediately.'
        )
      ) {
        return;
      }
      await adminAction(
        '/api/admin/contest/start',
        { durationMinutes: duration },
        'Contest started.',
        () => {
          state.scheduleDirty = false;
        }
      );
    });

    endNowBtn.addEventListener('click', async () => {
      if (!window.confirm('End the contest now? All contestant submissions will be closed immediately.')) return;
      await adminAction('/api/admin/contest/end', {}, 'Contest ended.');
    });

    extendBtn.addEventListener('click', async () => {
      const minutes = validateDurationInput(extendMinutes, 'Extension', 1, 600);
      if (minutes === null) return;
      await adminAction(
        '/api/admin/contest/extend',
        { minutes },
        `Contest extended by ${minutes} minute${minutes === 1 ? '' : 's'}.`
      );
    });

    resetBtn.addEventListener('click', async () => {
      const confirmed = window.confirm(
        'Reset the entire contest?\n\nThis deletes ALL submissions, violation logs, plagiarism alerts and device locks, and signs every contestant out. The contest returns to "Not scheduled". This cannot be undone.'
      );
      if (!confirmed) return;
      await adminAction(
        '/api/admin/contest/reset',
        { confirm: true },
        'Contest reset to a clean slate.',
        () => {
          state.scheduleDirty = false;
          state.settingsDirty = false;
        }
      );
    });

    settingsSaveBtn.addEventListener('click', async () => {
      await adminAction(
        '/api/admin/contest/settings',
        {
          requireFullscreen: settingFullscreen.checked,
          blockPaste: settingPaste.checked,
          singleDevice: settingDevice.checked,
        },
        'Anti-cheat policy saved.',
        () => {
          state.settingsDirty = false;
        }
      );
    });

    contestantsBody.addEventListener('click', async (event) => {
      const btn = event.target.closest('button[data-action]');
      if (!btn || !state.overview) return;
      const id = btn.dataset.id;
      const contestant = state.overview.contestants.find((c) => c.id === id);
      if (!contestant) return;
      if (btn.dataset.action === 'reset-session') {
        const confirmed = window.confirm(
          `Reset the active sign-in for ${contestant.name}?\n\nTheir current browser session will end and they can sign in again on a new device.`
        );
        if (!confirmed) return;
        await adminAction(
          `/api/admin/contestants/${encodeURIComponent(id)}/reset-session`,
          {},
          `${contestant.name}: session lock cleared.`
        );
      } else if (btn.dataset.action === 'toggle-block') {
        const block = !contestant.blocked;
        if (block) {
          const confirmed = window.confirm(
            `Lock ${contestant.name} out of the contest?\n\nThey will be unable to access the workspace or submit until you unlock them.`
          );
          if (!confirmed) return;
        }
        await adminAction(
          `/api/admin/contestants/${encodeURIComponent(id)}/block`,
          { blocked: block },
          `${contestant.name} ${block ? 'locked' : 'unlocked'}.`
        );
      }
    });

    submissionsBody.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-action="view-submission"]');
      if (!btn) return;
      openSubmissionModal(btn.dataset.submissionId);
    });

    submissionModalClose.addEventListener('click', closeSubmissionModal);
    submissionModal.addEventListener('click', (event) => {
      if (event.target === submissionModal) closeSubmissionModal();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !submissionModal.hidden) closeSubmissionModal();
    });
  }

  async function boot() {
    attachEvents();
    try {
      const response = await fetch('/api/session', { headers: { Accept: 'application/json' } });
      const payload = await response.json();
      if (payload && payload.authenticated && payload.role === 'admin') {
        showDashboard();
        await loadOverview(false);
        return;
      }
      if (payload && payload.authenticated && payload.role === 'contestant') {
        showLogin(
          'This browser is signed in as a contestant. Sign in as the organizer to continue (this will end the contestant session).'
        );
      } else {
        showLogin();
      }
    } catch {
      showLogin('Could not reach the CodeTrack server. Start it with "npm start" and reload the page.');
    }
  }

  boot();
})();
