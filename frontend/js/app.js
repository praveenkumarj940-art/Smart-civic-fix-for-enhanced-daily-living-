/* Smart Civic Fix — browser client for the Flask API.
   Location alerts work while this page is open; see README for limits. */
(() => {
  'use strict';

  const API = '/api';
  const DEFAULT_CENTER = [12.9716, 77.5946]; // Initial map view only; not treated as a user's location.
  const state = {
    user: null,
    issues: [],
    myIssues: [],
    notifications: [],
    unread: 0,
    currentLocation: null,
    locationWatchId: null,
    lastLocationCheck: 0,
    reportMap: null,
    reportMarker: null,
    overviewMap: null,
    mainMap: null,
    overviewMarkers: [],
    mainMarkers: [],
    detailMap: null,
    detailMarker: null,
    mapsReady: false,
    mapsConfigured: false,
    mapProvider: 'leaflet',
    googleMapId: 'DEMO_MAP_ID',
    AdvancedMarkerElement: null,
    savedIssueIds: new Set(),
    activeView: 'overview',
    feedFilter: 'all',
    authMode: 'login',
    selectedIssueId: null,
    pollTimer: null,
    refreshTimer: null,
    connectionRetryTimer: null,
    lastLocationIssueRefresh: 0,
    lastModalTrigger: null,
    authSubmitting: false,
    issueLoadInProgress: false,
    issueLoadQueued: false,
    feedVisibleCount: 20,
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  function escapeHTML(value = '') {
    return String(value).replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function prettyStatus(status) {
    return ({ open: 'Open', in_progress: 'In progress', needs_review: 'Needs review', resolved: 'Resolved' })[status] || status;
  }

  function categoryIcon(category = '') {
    const c = category.toLowerCase();
    if (c.includes('road') || c.includes('traffic')) return 'construction';
    if (c.includes('waste')) return 'trash-2';
    if (c.includes('street')) return 'lamp';
    if (c.includes('water') || c.includes('drain')) return 'waves';
    if (c.includes('park')) return 'trees';
    if (c.includes('public')) return 'building-2';
    return 'map-pin';
  }

  function timeAgo(iso) {
    if (!iso) return 'Recently';
    const seconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (seconds < 60) return 'Just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    return `${Math.floor(seconds / 86400)}d ago`;
  }

  function setBackendStatus(status, label) {
    const button = $('#backendStatus');
    const text = $('#backendStatusText');
    if (!button || !text) return;
    button.classList.remove('checking', 'connected', 'disconnected');
    button.classList.add(status);
    text.textContent = label;
    button.title = status === 'connected'
      ? 'Flask backend connected. Click to check again.'
      : 'Backend connection unavailable. Click to retry.';
  }

  function networkHelpMessage(error) {
    if (window.location.protocol === 'file:') {
      return 'The website was opened as a local file. Start Flask with `py run.py`, then open http://127.0.0.1:5000 in your browser.';
    }
    if (window.location.port && window.location.port !== '5000') {
      return 'The page appears to be running on a different server (possibly VS Code Live Server). Stop Live Server, keep `py run.py` running, and open http://127.0.0.1:5000.';
    }
    if (error?.name === 'AbortError') {
      return 'The backend did not respond in time. Check that the VS Code terminal still has `py run.py` running, then retry.';
    }
    return 'Cannot reach the Flask backend. Check that `py run.py` is still running in VS Code, then open or refresh http://127.0.0.1:5000. Do not use Live Server for this full-stack version.';
  }
  let csrfTokenCache = null;
  let csrfTokenFetchedAt = 0;
  let csrfTokenPromise = null;
  
  async function getCsrfToken() {
    if (
        csrfTokenCache &&
        Date.now() - csrfTokenFetchedAt < 50 * 60 * 1000
    ) {
        return csrfTokenCache;
    }

    if (!csrfTokenPromise) {
        csrfTokenPromise = (async () => {
            const response = await fetch('/api/csrf-token', {
                method: 'GET',
                credentials: 'same-origin',
                headers: {
                    'Accept': 'application/json'
                }
            });

            const data = await response.json();

            if (!response.ok || !data.csrfToken) {
                throw new Error('Unable to obtain security token. Refresh the page.');
            }

            csrfTokenCache = data.csrfToken;
            csrfTokenFetchedAt = Date.now();

            return csrfTokenCache;
        })().finally(() => {
            csrfTokenPromise = null;
        });
    }

    return csrfTokenPromise;
 }
  async function api(path, options = {}) {
    const { timeoutMs = 15000, ...requestOptions } = options;
    const opts = { credentials: 'same-origin', ...requestOptions };
    opts.headers = { ...(requestOptions.headers || {}) };
    if (opts.body && !(opts.body instanceof FormData) && typeof opts.body !== 'string') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    const method = (opts.method || 'GET').toUpperCase();
    
    if (!['GET', 'HEAD', 'OPTIONS', 'TRACE'].includes(method)) {
    opts.headers['X-CSRFToken'] = await getCsrfToken();
  }
    const controller = new AbortController();
    const externalSignal = requestOptions.signal;
    const onExternalAbort = () => controller.abort();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort();
      else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    opts.signal = controller.signal;
    let response;
    try {
      response = await fetch(`${API}${path}`, opts);
    } catch (error) {
      setBackendStatus('disconnected', 'Backend offline');
      if (error.name === 'AbortError') throw new Error(networkHelpMessage(error));
      if (error instanceof TypeError) throw new Error(networkHelpMessage(error));
      throw error;
    } finally {
      window.clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      setBackendStatus('disconnected', 'Wrong server');
      throw new Error('The page is not receiving JSON from Flask. Start `py run.py` and open http://127.0.0.1:5000 (not VS Code Live Server).');
    }
    let payload;
    try { payload = await response.json(); } catch { payload = { error: 'The server returned an unreadable response.' }; }
    if (!response.ok || payload.ok === false) {
      const error = new Error(payload.error || `Request failed (${response.status})`);
      error.status = response.status;
      throw error;
    }
    setBackendStatus('connected', 'Backend connected');
    return payload;
  }

  async function checkBackendConnection(showToast = false) {
    try {
      await api('/health', { timeoutMs: 5000 });
      setBackendStatus('connected', 'Backend connected');
      if (showToast) toast('Connection restored', 'Smart Civic Fix is connected to the Flask backend.');
      return true;
    } catch (error) {
      setBackendStatus('disconnected', 'Backend offline');
      if (showToast) toast('Backend not reachable', error.message, 'error');
      return false;
    }
  }

  function toast(title, message = '', type = 'success') {
    const stack = $('#toastStack');
    const node = document.createElement('div');
    node.className = `toast ${type === 'error' ? 'error' : ''}`;
    node.innerHTML = `<span class="toast-icon"><i data-lucide="${type === 'error' ? 'alert-circle' : 'check'}"></i></span><div class="toast-copy"><strong>${escapeHTML(title)}</strong><p>${escapeHTML(message)}</p></div>`;
    stack.appendChild(node);
    if (window.lucide) lucide.createIcons({ root: node });
    window.setTimeout(() => node.remove(), 4300);
  }

  function openModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    state.lastModalTrigger = document.activeElement;
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    if (id === 'reportModal') {
      setTimeout(() => {
        initReportMap();
        if (state.reportMap) resizeMap(state.reportMap);
      }, 150);
    }
  }

  function closeModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    if (!$('.modal-backdrop.open')) document.body.style.overflow = '';
    const trigger = state.lastModalTrigger;
    if (trigger && typeof trigger.focus === 'function') trigger.focus();
  }

  function setAuthMode(mode) {
    state.authMode = mode;
    $$('.auth-tab').forEach(btn => btn.classList.toggle('active', btn.dataset.authTab === mode));
    $$('.register-only').forEach(el => el.classList.toggle('hidden', mode !== 'register'));
    $$('.login-only').forEach(el => el.classList.toggle('hidden', mode !== 'login'));
    $('#authName').required = mode === 'register';
    $('#authConfirmPassword').required = mode === 'register';
    $('#authPassword').autocomplete = mode === 'register' ? 'new-password' : 'current-password';
    setPasswordVisibility('authPassword', true);
    setPasswordVisibility('authConfirmPassword', true);
    $('#authPassword').placeholder = mode === 'register' ? 'Create a strong password' : 'Enter your password';
    $('#authSubmitBtn').innerHTML = mode === 'register' ? 'Create account <i data-lucide="arrow-right"></i>' : 'Sign in <i data-lucide="arrow-right"></i>';
    $('#authTitle').textContent = mode === 'register' ? 'Join your neighbourhood.' : 'Welcome to your community.';
    $('#authMessage').textContent = '';
    $('#authMessage').classList.remove('success');
    updateAuthValidation();
    if (window.lucide) lucide.createIcons({ root: $('#authModal') });
  }

  function setFieldFeedback(id, valid, message, visible = true) {
    const node = $(id);
    if (!node) return;
    node.textContent = visible ? message : '';
    node.classList.toggle('valid', Boolean(valid) && visible);
    node.classList.toggle('invalid', !valid && visible);
  }

  function setPasswordVisibility(inputId, hidden = true) {
    const input = document.getElementById(inputId);
    const button = document.querySelector(`[data-toggle-password="${inputId}"]`);
    if (!input || !button) return;
    input.type = hidden ? 'password' : 'text';
    button.textContent = hidden ? 'Show' : 'Hide';
    button.setAttribute('aria-pressed', String(!hidden));
    const label = input.labels?.[0]?.textContent?.trim() || 'password';
    button.setAttribute('aria-label', `${hidden ? 'Show' : 'Hide'} ${label.toLowerCase()}`);
    button.title = `${hidden ? 'Show' : 'Hide'} password`;
  }

  function togglePasswordVisibility(inputId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const selectionStart = input.selectionStart;
    const selectionEnd = input.selectionEnd;
    const willShow = input.type === 'password';
    setPasswordVisibility(inputId, !willShow);
    input.focus();
    if (typeof selectionStart === 'number' && typeof selectionEnd === 'number') {
      try { input.setSelectionRange(selectionStart, selectionEnd); } catch {}
    }
  }

  function updateCapsLockFeedback(input, event) {
    const wrapper = input?.closest('.password-input-wrap');
    if (!wrapper) return;
    let hint = wrapper.querySelector('.caps-lock-hint');
    if (!hint) {
      hint = document.createElement('small');
      hint.className = 'caps-lock-hint';
      hint.setAttribute('role', 'status');
      hint.textContent = 'Caps Lock is on';
      wrapper.insertAdjacentElement('afterend', hint);
    }
    hint.classList.toggle('visible', Boolean(event?.getModifierState?.('CapsLock')));
  }

  function getPasswordRules(password) {
    return {
      length: password.length >= 8,
      uppercase: /[A-Z]/.test(password),
      lowercase: /[a-z]/.test(password),
      number: /[0-9]/.test(password),
      symbol: /[^A-Za-z0-9]/.test(password),
    };
  }

  function updateAuthValidation() {
    const name = $('#authName');
    const email = $('#authEmail');
    const password = $('#authPassword');
    const confirm = $('#authConfirmPassword');
    const register = state.authMode === 'register';
    const nameValue = name.value.trim();
    const emailValue = email.value.trim();
    const nameValid = nameValue.length >= 2 && nameValue.length <= 80;
    const emailValid = emailValue.length > 0 && email.validity.valid;
    const passwordRules = getPasswordRules(password.value);
    const passwordValid = Object.values(passwordRules).every(Boolean);
    const confirmValid = confirm.value.length > 0 && confirm.value === password.value;

    setFieldFeedback('#nameFeedback', nameValid, nameValid ? '✓ Name looks good' : 'Enter at least 2 characters.', nameValue.length > 0);
    setFieldFeedback('#emailFeedback', emailValid, emailValid ? '✓ Valid email format' : 'Enter a valid email address.', emailValue.length > 0);
    setFieldFeedback('#confirmFeedback', confirmValid, confirmValid ? '✓ Passwords match' : 'Passwords do not match yet.', confirm.value.length > 0);
    name.classList.toggle('valid-state', register && nameValid);
    email.classList.toggle('valid-state', emailValid);
    password.classList.toggle('valid-state', register && passwordValid);
    confirm.classList.toggle('valid-state', register && confirmValid);

    const ruleItems = $$('#passwordRules [data-password-rule]');
    let completed = 0;
    ruleItems.forEach(item => {
      const key = item.dataset.passwordRule;
      const passed = Boolean(passwordRules[key]);
      if (passed) completed += 1;
      item.classList.toggle('passed', passed);
      const icon = $('.rule-check', item);
      if (icon) icon.textContent = passed ? '✓' : '○';
    });
    $('#passwordRuleSummary').textContent = `${completed} of 5 complete`;
    $('#passwordRuleSummary').classList.toggle('all-complete', completed === 5);

    const loginValid = emailValid && password.value.length > 0;
    const registerValid = nameValid && emailValid && passwordValid && confirmValid;
    $('#authSubmitBtn').disabled = state.authSubmitting || !(register ? registerValid : loginValid);
    return register ? registerValid : loginValid;
  }

  function openAuth(mode = 'login') {
    setAuthMode(mode);
    openModal('authModal');
  }

  function updateUserUI() {
    const user = state.user;
    const name = user?.name || 'Guest visitor';
    const initial = user?.name?.trim()?.[0]?.toUpperCase() || 'G';
    $('#sidebarName').textContent = name;
    $('#sidebarRole').textContent = user ? (user.role === 'admin' ? 'Community moderator' : 'Community member') : 'Explore the community';
    $('#sidebarAvatar').textContent = initial;
    $('#topAvatar').textContent = initial;
    $('#topName').textContent = user ? user.name.split(' ')[0] : 'Guest';
    $('#topAccountBtn').title = user
        ? 'Open account menu'
        : 'Sign in or create account';
    $('#sidebarProfileBtn').title = user ? 'Sign out' : 'Sign in';
    $('#settingsName').value = user?.name || '';
    $('#settingsEmail').value = user?.email || '';
    $('#settingsRole').value = user ? (user.role === 'admin' ? 'Administrator' : 'Community member') : 'Guest visitor';
    $('#settingsName').disabled = !user;
    $('#saveProfileBtn').disabled = !user;
    ['currentPassword', 'newPassword', 'confirmNewPassword', 'changePasswordBtn'].forEach(id => {
      const field = document.getElementById(id);
      if (field) field.disabled = !user;
    });
    if (!user) {
      $('#changePasswordForm').reset();
      ['currentPassword', 'newPassword', 'confirmNewPassword'].forEach(id => setPasswordVisibility(id, true));
    }
    updateSettingsPasswordValidation();
    $('#radiusSelect').value = String(user?.notification_radius || 300);
    const preferred = user?.notification_categories || [];
    $$('[data-alert-category]').forEach(input => { input.checked = preferred.includes(input.dataset.alertCategory); });
    $('#settingsAuthBtn').textContent = user ? 'Sign out of Smart Civic Fix' : 'Sign in / create account';
    $$('.admin-only').forEach(el => el.classList.toggle('hidden', user?.role !== 'admin'));
    if (!user && ['my-reports', 'notifications', 'authority'].includes(state.activeView)) {
      // Keep the view open and show its sign-in prompt rather than silently redirecting.
    }
    $('#welcomeTitle').innerHTML = user ? `Good to see you, ${escapeHTML(user.name.split(' ')[0])}<span class="wave">✳</span>` : 'Good evening, neighbour<span class="wave">✳</span>';
  }

  function switchView(view) {
    if (view === 'authority' && state.user?.role !== 'admin') {
      toast('Admin access required', 'Sign in with the demo admin account to open the Authority Desk.', 'error');
      openAuth();
      return;
    }
    state.activeView = view;
    $$('.view-section').forEach(section => section.classList.toggle('active', section.id === `view-${view}`));
    $$('.side-link[data-view]').forEach(btn => btn.classList.toggle('active', btn.dataset.view === view));
    const active = $(`.side-link[data-view="${view}"] span`);
    $('#viewCrumb').textContent = active?.textContent || (view === 'my-reports' ? 'My reports' : view === 'saved' ? 'Saved reports' : view);
    closeBreadcrumbMenu();
    $('#sidebar').classList.remove('open');
    if (view === 'overview' && state.overviewMap) {
      renderMarkers(state.overviewMap, state.overviewMarkers, state.issues);
      setTimeout(() => resizeMap(state.overviewMap), 100);
    }
    if (view === 'explore') {
      initMainMap();
      setTimeout(() => resizeMap(state.mainMap), 100);
      renderMapIssues();
    }
    if (view === 'my-reports') loadMyReports();
    if (view === 'saved') loadSavedReports();
    if (view === 'notifications') loadNotifications();
    if (view === 'leaderboard') loadLeaderboard();
    if (view === 'insights') renderInsights();
    if (view === 'authority') loadAuthorityDesk();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function initIcons(root = document) {
    if (window.lucide) lucide.createIcons({ root });
  }

  // Authentication ----------------------------------------------------------
  async function loadCurrentUser() {
    try {
      const data = await api('/auth/me');
      state.user = data.authenticated ? data.user : null;
      updateUserUI();
    } catch (error) { console.warn('Could not load session:', error); }
  }

  async function submitAuth(event) {
    event.preventDefault();
    const message = $('#authMessage');
    message.textContent = '';
    message.classList.remove('success');
    if (!updateAuthValidation()) {
      message.textContent = state.authMode === 'register'
        ? 'Complete each green-check requirement before creating your account.'
        : 'Enter a valid email address and password.';
      return;
    }
    const modeAtSubmit = state.authMode;
    const body = {
      email: $('#authEmail').value.trim(),
      password: $('#authPassword').value,
      remember: $('#rememberMe').checked,
    };
    const path = modeAtSubmit === 'register' ? '/auth/register' : '/auth/login';
    if (modeAtSubmit === 'register') body.name = $('#authName').value.trim();
    const button = $('#authSubmitBtn');
    state.authSubmitting = true;
    updateAuthValidation();
    button.dataset.originalText = button.textContent;
    button.innerHTML = '<span class="button-spinner"></span> Connecting…';
    try {
      const data = await api(path, { method: 'POST', body });
      state.user = data.user;
      updateUserUI();
      closeModal('authModal');
      $('#authForm').reset();
      setPasswordVisibility('authPassword', true);
      setPasswordVisibility('authConfirmPassword', true);
      toast(modeAtSubmit === 'register' ? 'Welcome to Civic Fix' : 'Signed in successfully', `Hello, ${state.user.name}.`);
      await refreshAll();
      if (state.activeView === 'my-reports') loadMyReports();
      if (state.activeView === 'notifications') loadNotifications();
    } catch (error) {
      message.textContent = error.message;
      message.classList.add('error');
    } finally {
      state.authSubmitting = false;
      button.innerHTML = modeAtSubmit === 'register' ? 'Create account <i data-lucide="arrow-right"></i>' : 'Sign in <i data-lucide="arrow-right"></i>';
      updateAuthValidation();
      if (window.lucide) lucide.createIcons({ root: $('#authModal') });
    }
  }

  async function demoLogin(role) {
    const citizenButton = $('#demoCitizenBtn');
    const adminButton = $('#demoAdminBtn');
    citizenButton.disabled = true; adminButton.disabled = true;
    const credentials = role === 'admin'
      ? { email: 'admin@smartcivicfix.demo', password: 'CivicFixAdmin@123' }
      : { email: 'citizen@smartcivicfix.demo', password: 'CivicFix@123' };
    try {
      const data = await api('/auth/login', { method: 'POST', body: credentials });
      state.user = data.user;
      updateUserUI();
      closeModal('authModal');
      toast('Demo account ready', `Signed in as ${role === 'admin' ? 'Civic Moderator' : 'Demo Citizen'}.`);
      await refreshAll();
    } catch (error) { $('#authMessage').textContent = error.message; $('#authMessage').classList.add('error'); }
    finally { citizenButton.disabled = false; adminButton.disabled = false; }
  }

  async function signOut() {
    if (!state.user) { openAuth(); return; }
    try {
      await api('/auth/logout', { method: 'POST' });
      state.user = null;
      stopLocationWatch();
      updateUserUI();
      toast('Signed out', 'You are now browsing as a guest.');
      switchView('overview');
      await refreshAll();
    } catch (error) { toast('Could not sign out', error.message, 'error'); }
  }

  // Fetch and render data ----------------------------------------------------
  async function loadSummary() {
    const data = await api('/summary');
    const s = data.stats;
    $('#statTotal').textContent = s.total_issues;
    $('#statActive').textContent = s.active_issues;
    $('#statResolved').textContent = s.resolved_issues;
    $('#statChecks').textContent = s.community_checks;
    $('#bannerIssueCount').textContent = `${s.total_issues} reports shared`;
    $('#insightTotal').textContent = `${s.total_issues} total reports`;
    $('#insightResolved').textContent = `${s.resolved_issues} resolved`;
    const ratio = s.total_issues ? Math.round((s.resolved_issues / s.total_issues) * 100) : 0;
    $('#resolutionRate').textContent = `${ratio}%`;
    $('#resolutionProgress').style.width = `${ratio}%`;
    fillCategoryOptions(data.categories);
  }

  function fillCategoryOptions(categories) {
    ['mapCategory', 'feedCategory'].forEach(id => {
      const select = document.getElementById(id);
      if (!select || select.dataset.filled === 'true') return;
      const first = select.options[0].outerHTML;
      select.innerHTML = first + categories.map(c => `<option value="${escapeHTML(c)}">${escapeHTML(c)}</option>`).join('');
      select.dataset.filled = 'true';
    });
  }

  async function loadIssues() {
    if (state.issueLoadInProgress) {
      state.issueLoadQueued = true;
      return;
    }
    state.issueLoadInProgress = true;
    const params = new URLSearchParams();
    const search = $('#globalSearch').value.trim();
    if (search) params.set('q', search);
    if (state.currentLocation) {
      params.set('lat', state.currentLocation.lat);
      params.set('lng', state.currentLocation.lng);
    }
    try {
      const data = await api(`/issues?${params.toString()}`);
      state.issues = data.issues;
      renderOverviewRecent();
      renderFeed();
      if (state.overviewMap && state.activeView === 'overview') renderMarkers(state.overviewMap, state.overviewMarkers, state.issues);
      if (state.mainMap && state.activeView === 'explore') renderMapIssues();
    } finally {
      state.issueLoadInProgress = false;
      if (state.issueLoadQueued) {
        state.issueLoadQueued = false;
        window.setTimeout(() => loadIssues().catch(error => console.warn('Queued issue refresh failed:', error)), 120);
      }
    }
  }

  async function refreshAll() {
    try {
      await Promise.all([loadSummary(), loadIssues()]);
      if (state.user) {
        await Promise.all([loadNotifications(), state.activeView === 'my-reports' ? loadMyReports() : Promise.resolve()]);
      } else {
        $('#navUnread').textContent = '0';
        $('#topUnreadDot').classList.add('hidden');
      }
      if (state.activeView === 'leaderboard') loadLeaderboard();
      if (state.activeView === 'insights') renderInsights();
      if (state.activeView === 'authority' && state.user?.role === 'admin') loadAuthorityDesk();
    } catch (error) { console.error(error); toast('Could not load some data', error.message, 'error'); }
  }

  function renderOverviewRecent() {
    const recent = [...state.issues].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 4);
    const container = $('#recentIssues');
    if (!recent.length) {
      container.innerHTML = '<div class="empty-state compact"><i data-lucide="inbox"></i><span>No reports yet. Be the first to share one.</span></div>';
      initIcons(container); return;
    }
    container.innerHTML = recent.map(issue => `
      <div class="mini-issue" data-issue-id="${issue.id}">
        <span class="issue-category-icon"><i data-lucide="${categoryIcon(issue.category)}"></i></span>
        <span class="mini-issue-copy"><strong>${escapeHTML(issue.title)}</strong><small>${escapeHTML(issue.category)} · ${timeAgo(issue.created_at)}</small></span>
        <span class="mini-issue-distance">${issue.distance_m != null ? `${issue.distance_m}m` : prettyStatus(issue.status)}</span>
      </div>`).join('');
    initIcons(container);
    $$('.mini-issue', container).forEach(el => el.addEventListener('click', () => openIssueDetail(Number(el.dataset.issueId))));
  }

  function feedCard(issue) {
    const own = state.user && issue.reporter_id === state.user.id;
    const myVote = issue.my_vote;
    const dist = issue.distance_m != null ? `${issue.distance_m} m away · ` : '';
    return `<article class="feed-card" data-issue-id="${issue.id}">
      <div class="feed-card-top"><div class="reporter-line"><span class="reporter-avatar">${escapeHTML(issue.reporter?.[0] || 'C')}</span><span><strong>${escapeHTML(issue.reporter || 'Community member')}</strong><br><span>${timeAgo(issue.created_at)} · ${escapeHTML(issue.category)}</span></span></div><div>${issue.is_demo ? '<span class="demo-tag">DEMO DATA</span> ' : ''}<span class="status-pill status-${issue.status}">${prettyStatus(issue.status)}</span></div></div>
      <h3>${escapeHTML(issue.title)}</h3><p class="feed-description">${escapeHTML(issue.description)}</p>
      ${issue.photo_url ? `<img class="feed-photo" src="${escapeHTML(issue.photo_url)}" alt="Photo for ${escapeHTML(issue.title)}" loading="lazy">` : ''}
      <div class="feed-meta"><span><i data-lucide="map-pin"></i>${escapeHTML(issue.address)}</span><span><i data-lucide="clock-3"></i>${dist}${timeAgo(issue.updated_at)}</span><span><i data-lucide="signal"></i>${escapeHTML(issue.severity)} priority</span></div>
      <div class="feed-actions"><div class="vote-actions">
        <button class="vote-button ${myVote === 'exists' ? 'selected' : ''}" data-vote="exists" data-id="${issue.id}" ${own ? 'disabled title="You cannot verify your own report"' : ''}><i data-lucide="eye"></i> Still here · ${issue.votes.exists}</button>
        <button class="vote-button fixed ${myVote === 'fixed' ? 'selected' : ''}" data-vote="fixed" data-id="${issue.id}" ${own ? 'disabled title="You cannot verify your own report"' : ''}><i data-lucide="check"></i> Fixed · ${issue.votes.fixed}</button>
        <button class="vote-button ${myVote === 'incorrect' ? 'selected' : ''}" data-vote="incorrect" data-id="${issue.id}" ${own ? 'disabled title="You cannot verify your own report"' : ''}><i data-lucide="flag"></i> Incorrect · ${issue.votes.incorrect}</button>
      </div><button class="view-report-btn" data-open-issue="${issue.id}">View report <i data-lucide="arrow-up-right"></i></button></div>
    </article>`;
  }

  function renderFeed() {
    const container = $('#feedList');
    const category = $('#feedCategory').value || 'all';
    let list = [...state.issues];
    if (state.feedFilter !== 'all') list = list.filter(i => i.status === state.feedFilter);
    if (category !== 'all') list = list.filter(i => i.category === category);
    list.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const visible = list.slice(0, state.feedVisibleCount);
    const remaining = Math.max(0, list.length - visible.length);
    container.innerHTML = list.length ? visible.map(feedCard).join('') : '<div class="empty-state surface"><i data-lucide="search-x"></i><strong>No matching reports</strong><span>Try another category or status filter.</span></div>';
    if (remaining > 0) {
      container.insertAdjacentHTML('beforeend', `<div class="feed-load-more-wrap"><button class="button button-outline" id="loadMoreFeed" type="button">Load ${Math.min(20, remaining)} more reports <span>(${remaining} remaining)</span></button></div>`);
    }
    initIcons(container);
    $('#loadMoreFeed', container)?.addEventListener('click', () => {
      state.feedVisibleCount += 20;
      renderFeed();
    });
    $$('[data-vote]', container).forEach(btn => btn.addEventListener('click', () => submitVote(Number(btn.dataset.id), btn.dataset.vote)));
    $$('[data-open-issue]', container).forEach(btn => btn.addEventListener('click', () => openIssueDetail(Number(btn.dataset.openIssue))));
  }

  async function submitVote(issueId, vote) {
    if (!state.user) { openAuth(); toast('Sign in to verify', 'Community checks are linked to your account.', 'error'); return; }
    try {
      await api(`/issues/${issueId}/verify`, { method: 'POST', body: { vote } });
      toast('Community check saved', 'Thanks for helping keep this report accurate.');
      await loadIssues();
      if (state.selectedIssueId === issueId) await openIssueDetail(issueId);
    } catch (error) { toast('Could not record your check', error.message, 'error'); }
  }

  async function loadMyReports() {
    const list = $('#myReportsList');
    if (!state.user) {
      list.innerHTML = '<div class="empty-state surface"><i data-lucide="user-round"></i><strong>Sign in to see your reports</strong><span>Your submitted issues and their progress will appear here.</span><button class="button button-primary" id="myReportsLogin">Sign in</button></div>';
      $('#myReportSummary').innerHTML = '';
      initIcons(list); $('#myReportsLogin')?.addEventListener('click', () => openAuth()); return;
    }
    try {
      const data = await api('/issues?mine=1');
      state.myIssues = data.issues;
      const counts = { total: data.issues.length, active: data.issues.filter(i => i.status !== 'resolved').length, resolved: data.issues.filter(i => i.status === 'resolved').length };
      $('#myReportSummary').innerHTML = `<div class="my-report-stat"><strong>${counts.total}</strong><span>Total reports</span></div><div class="my-report-stat"><strong>${counts.active}</strong><span>Still active</span></div><div class="my-report-stat"><strong>${counts.resolved}</strong><span>Marked resolved</span></div>`;
      list.innerHTML = data.issues.length ? data.issues.map(i => `<div class="my-report-row" data-issue-id="${i.id}"><span class="issue-category-icon"><i data-lucide="${categoryIcon(i.category)}"></i></span><span class="my-report-row-copy"><strong>${escapeHTML(i.title)}</strong><small>${escapeHTML(i.category)} · ${escapeHTML(i.address)} · ${timeAgo(i.created_at)}</small></span><span class="my-report-row-right"><span class="status-pill status-${i.status}">${prettyStatus(i.status)}</span><small>${i.votes.exists + i.votes.fixed + i.votes.incorrect} checks</small></span></div>`).join('') : '<div class="empty-state surface"><i data-lucide="clipboard-list"></i><strong>You have not reported anything yet</strong><span>When you spot a local issue, share it with your community.</span><button class="button button-primary" id="emptyReportBtn">Create your first report</button></div>';
      initIcons(list);
      $$('.my-report-row', list).forEach(row => row.addEventListener('click', () => openIssueDetail(Number(row.dataset.issueId))));
      $('#emptyReportBtn')?.addEventListener('click', openReport);
    } catch (error) { list.innerHTML = `<div class="loading-card">${escapeHTML(error.message)}</div>`; }
  }

  async function loadSavedReports() {
    const list = $('#savedReportsList');
    if (!state.user) {
      list.innerHTML = '<div class="empty-state surface"><i data-lucide="bookmark"></i><strong>Sign in to save reports</strong><span>Save important neighbourhood issues and revisit them here.</span><button class="button button-primary" id="savedLoginBtn">Sign in</button></div>';
      initIcons(list);
      $('#savedLoginBtn')?.addEventListener('click', openAuth);
      return;
    }
    list.innerHTML = '<div class="loading-card">Loading your saved reports…</div>';
    try {
      const data = await api('/saved-issues');
      state.savedIssueIds = new Set(data.issues.map(issue => issue.id));
      list.innerHTML = data.issues.length ? data.issues.map(issue => `
        <article class="saved-report-card" data-issue-id="${issue.id}">
          <div class="saved-report-copy"><div class="saved-report-kicker">${escapeHTML(issue.category)} · ${prettyStatus(issue.status)}</div><strong>${escapeHTML(issue.title)}</strong><p>${escapeHTML(issue.address)} · ${timeAgo(issue.created_at)}</p><small>${escapeHTML(issue.description.slice(0, 150))}${issue.description.length > 150 ? '…' : ''}</small></div>
          <div class="saved-report-actions"><button class="button button-quiet" data-open-saved="${issue.id}">View report</button><button class="button button-outline" data-remove-saved="${issue.id}" aria-label="Remove ${escapeHTML(issue.title)} from saved reports"><i data-lucide="bookmark-x"></i> Remove</button></div>
        </article>`).join('') : '<div class="empty-state surface"><i data-lucide="bookmark-plus"></i><strong>No saved reports yet</strong><span>Open any community report and select “Save report” to keep it here.</span><button class="button button-primary" data-go-view="community">Explore community feed</button></div>';
      initIcons(list);
      $$('[data-open-saved]', list).forEach(button => button.addEventListener('click', () => openIssueDetail(Number(button.dataset.openSaved))));
      $$('[data-remove-saved]', list).forEach(button => button.addEventListener('click', async () => {
        const id = Number(button.dataset.removeSaved);
        try { await api(`/issues/${id}/save`, { method: 'DELETE' }); state.savedIssueIds.delete(id); await loadSavedReports(); toast('Removed from saved', 'This report is no longer in your saved list.'); }
        catch (error) { toast('Could not remove report', error.message, 'error'); }
      }));
      $$('[data-go-view]', list).forEach(button => button.addEventListener('click', () => switchView(button.dataset.goView)));
      $$('.saved-report-card', list).forEach(card => card.addEventListener('click', event => { if (!event.target.closest('button')) openIssueDetail(Number(card.dataset.issueId)); }));
    } catch (error) {
      list.innerHTML = `<div class="empty-state surface"><strong>Could not load saved reports</strong><span>${escapeHTML(error.message)}</span><button class="button button-quiet" id="savedRetryBtn">Try again</button></div>`;
      $('#savedRetryBtn')?.addEventListener('click', loadSavedReports);
    }
  }

  async function toggleSavedIssue(issueId, currentlySaved) {
    if (!state.user) { closeModal('issueModal'); openAuth(); return; }
    const button = $('#detailSaveBtn');
    if (button) { button.disabled = true; button.textContent = currentlySaved ? 'Removing…' : 'Saving…'; }
    try {
      const response = await api(`/issues/${issueId}/save`, { method: currentlySaved ? 'DELETE' : 'POST' });
      if (response.saved) state.savedIssueIds.add(issueId); else state.savedIssueIds.delete(issueId);
      if (button) {
        button.innerHTML = response.saved ? '<i data-lucide="bookmark-check"></i> Saved' : '<i data-lucide="bookmark"></i> Save report';
        button.classList.toggle('saved', response.saved);
        button.disabled = false;
        initIcons(button);
      }
      toast(response.saved ? 'Report saved' : 'Report removed', response.message || 'Your saved list has been updated.');
      if (state.activeView === 'saved') loadSavedReports();
    } catch (error) {
      if (button) button.disabled = false;
      toast('Could not update saved reports', error.message, 'error');
    }
  }

  async function shareIssue(issue) {
    const shareUrl = new URL(window.location.href);
    shareUrl.searchParams.set('issue', String(issue.id));
    const shareData = { title: `Smart Civic Fix: ${issue.title}`, text: `View this community report near ${issue.address}.`, url: shareUrl.toString() };
    try {
      if (navigator.share) await navigator.share(shareData);
      else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(shareData.url); toast('Link copied', 'You can share this report with neighbours.'); }
      else { window.prompt('Copy this report link:', shareData.url); }
    } catch (error) {
      if (error?.name !== 'AbortError') toast('Could not share report', 'Copy the report address from your browser to share it.', 'error');
    }
  }

  async function loadNotifications() {
    if (!state.user) {
      $('#notificationsList').innerHTML = '<div class="empty-state surface"><i data-lucide="bell"></i><strong>Sign in to receive alerts</strong><span>Nearby issue notifications are saved to your account.</span><button class="button button-primary" id="notificationLogin">Sign in</button></div>';
      state.unread = 0; updateUnread(); initIcons($('#notificationsList')); $('#notificationLogin')?.addEventListener('click', () => openAuth()); return;
    }
    try {
      const data = await api('/notifications');
      state.notifications = data.notifications;
      state.unread = data.unread;
      updateUnread();
      const container = $('#notificationsList');
      container.innerHTML = data.notifications.length ? data.notifications.map(n => `<article class="notification-item ${n.is_read ? '' : 'unread'}" data-notification-id="${n.id}" data-issue-id="${n.issue_id}"><span class="note-icon"><i data-lucide="map-pin"></i></span><span class="note-copy"><strong>${escapeHTML(n.title)} · ${escapeHTML(n.issue_title)}</strong><p>${escapeHTML(n.message)}</p><small>${timeAgo(n.created_at)}</small></span>${n.is_read ? '' : '<i class="unread-dot"></i>'}</article>`).join('') : '<div class="empty-state surface"><i data-lucide="bell-off"></i><strong>No alerts yet</strong><span>Enable location alerts and nearby active reports will appear here.</span></div>';
      initIcons(container);
      $$('.notification-item', container).forEach(el => el.addEventListener('click', async () => {
        const id = Number(el.dataset.notificationId);
        try { await api('/notifications/read', { method: 'POST', body: { id } }); } catch {}
        openIssueDetail(Number(el.dataset.issueId));
        loadNotifications();
      }));
    } catch (error) { console.warn(error); }
  }

  function updateUnread() {
    $('#navUnread').textContent = state.unread > 99 ? '99+' : state.unread;
    $('#topUnreadDot').classList.toggle('hidden', state.unread === 0);
  }

  async function loadLeaderboard() {
    try {
      const data = await api('/leaderboard');
      const container = $('#leaderboardList');
      container.innerHTML = data.leaders.length ? data.leaders.map((person, index) => `<div class="leader-row"><span class="leader-rank ${index < 3 ? 'top' : ''}">${String(index + 1).padStart(2, '0')}</span><span class="leader-avatar">${escapeHTML(person.name[0] || 'C')}</span><span class="leader-copy"><strong>${escapeHTML(person.name)}</strong><small>${escapeHTML(person.badge)}</small></span><span class="leader-score"><strong>${person.reports}</strong><small>reports</small></span></div>`).join('') : '<div class="empty-state"><strong>No contributors yet</strong><span>Be the first to share a useful report.</span></div>';
    } catch (error) { console.warn(error); }
  }

  function renderInsights() {
    const categories = ['Roads & footpaths', 'Waste & cleanliness', 'Streetlights', 'Water & drainage', 'Public facilities', 'Traffic & safety', 'Parks & green spaces', 'Other'];
    const counts = categories.map(c => ({ name: c, count: state.issues.filter(i => i.category === c).length }));
    const max = Math.max(1, ...counts.map(x => x.count));
    $('#categoryBreakdown').innerHTML = counts.map(c => `<div class="category-row"><label>${escapeHTML(c.name)}</label><div class="bar-track"><div class="bar-fill" style="width:${(c.count / max) * 100}%"></div></div><b>${c.count}</b></div>`).join('');
  }

  // Map functionality -------------------------------------------------------
  function statusColor(status) {
    return ({ open: '#ffb777', in_progress: '#83c3ff', needs_review: '#c1a4ff', resolved: '#82e6a2' })[status] || '#8eeab0';
  }

  function makeMarkerIcon(status) {
    return L.divIcon({ className: 'scf-marker-wrap', html: `<span style="display:block;width:15px;height:15px;border:3px solid #102219;border-radius:50%;background:${statusColor(status)};box-shadow:0 0 0 4px ${statusColor(status)}38,0 3px 8px #0008"></span>`, iconSize: [23, 23], iconAnchor: [11, 11] });
  }

  function mapPopup(issue) {
    return `<div style="min-width:140px"><strong>${escapeHTML(issue.title)}</strong><p style="margin:5px 0;color:#a8c3ae;font-size:10px">${escapeHTML(issue.category)} · ${prettyStatus(issue.status)}</p><a href="#" data-map-issue="${issue.id}">Open report →</a></div>`;
  }

  async function loadGoogleMapsApi(apiKey) {
    if (window.google?.maps?.importLibrary) return true;
    return new Promise((resolve, reject) => {
      const callbackName = '__scfGoogleMapsReady';
      let settled = false;
      const timeout = window.setTimeout(() => finish(new Error('Google Maps did not finish loading. Check the API key, billing and website restrictions.')), 18000);
      function finish(error) {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        delete window[callbackName];
        if (error) reject(error); else resolve(true);
      }
      window[callbackName] = () => finish(null);
      const script = document.createElement('script');
      script.async = true;
      script.defer = true;
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&v=weekly&loading=async&callback=${callbackName}`;
      script.onerror = () => finish(new Error('Google Maps JavaScript API could not be loaded.'));
      document.head.appendChild(script);
    });
  }

  async function configureMapProvider() {
    state.mapProvider = 'leaflet';
    state.mapsConfigured = false;
    try {
      const config = await api('/config/maps', { timeoutMs: 6000 });
      if (config.google_maps_api_key) {
        await loadGoogleMapsApi(config.google_maps_api_key);
        await Promise.all([google.maps.importLibrary('maps'), google.maps.importLibrary('marker')]);
        const markerLibrary = await google.maps.importLibrary('marker');
        state.AdvancedMarkerElement = markerLibrary.AdvancedMarkerElement;
        state.googleMapId = config.google_maps_map_id || 'DEMO_MAP_ID';
        state.mapProvider = 'google';
        $('#mapProviderLabel').innerHTML = '<i data-lucide="map-pinned"></i> Google Maps';
      } else {
        $('#mapProviderLabel').innerHTML = '<i data-lucide="layers"></i> OpenStreetMap · Google key optional';
      }
    } catch (error) {
      console.warn('Google Maps setup unavailable; using OpenStreetMap fallback:', error);
      state.mapProvider = 'leaflet';
      $('#mapProviderLabel').innerHTML = '<i data-lucide="layers"></i> OpenStreetMap fallback';
      if (error?.message) console.info(error.message);
    }
    initIcons($('#mapProviderLabel'));
    state.mapsConfigured = true;
  }

  function initMap(containerId, mapStateKey, markersKey, zoom = 13) {
    const el = document.getElementById(containerId);
    if (!el) return null;
    if (state[mapStateKey]) return state[mapStateKey];
    if (state.mapProvider === 'google' && window.google?.maps && state.AdvancedMarkerElement) {
      const map = new google.maps.Map(el, {
        center: { lat: DEFAULT_CENTER[0], lng: DEFAULT_CENTER[1] },
        zoom,
        mapId: state.googleMapId,
        mapTypeId: 'roadmap',
        mapTypeControl: true,
        mapTypeControlOptions: { style: google.maps.MapTypeControlStyle.HORIZONTAL_BAR, position: google.maps.ControlPosition.TOP_RIGHT },
        fullscreenControl: true,
        streetViewControl: false,
        zoomControl: true,
        clickableIcons: false,
        gestureHandling: 'cooperative',
        minZoom: 3,
        maxZoom: 20,
      });
      map.__scfProvider = 'google';
      state[mapStateKey] = map;
      state[markersKey] = [];
      return map;
    }
    if (!window.L) {
      el.innerHTML = '<div class="map-placeholder"><i data-lucide="map-off"></i><span>Map service is not available. Check your internet connection or use the Google Maps directions link.</span></div>';
      initIcons(el);
      return null;
    }
    const map = L.map(containerId, { zoomControl: true, scrollWheelZoom: false, preferCanvas: true }).setView(DEFAULT_CENTER, zoom);
    map.__scfProvider = 'leaflet';
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      updateWhenIdle: true,
      keepBuffer: 2,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
    }).addTo(map);
    map.on('popupopen', event => {
      const link = event.popup.getElement()?.querySelector('[data-map-issue]');
      link?.addEventListener('click', e => { e.preventDefault(); openIssueDetail(Number(link.dataset.mapIssue)); });
    });
    state[mapStateKey] = map;
    state[markersKey] = [];
    return map;
  }

  function makeGoogleMarkerContent(status) {
    const pin = document.createElement('span');
    pin.className = `scf-google-marker status-${status}`;
    pin.setAttribute('aria-hidden', 'true');
    return pin;
  }

  function createGoogleIssueMarker(map, issue) {
    const marker = new state.AdvancedMarkerElement({
      map,
      position: { lat: Number(issue.latitude), lng: Number(issue.longitude) },
      title: issue.title,
      gmpClickable: true,
      content: makeGoogleMarkerContent(issue.status),
      zIndex: issue.severity === 'critical' ? 1000 : 1,
    });
    const infoWindow = new google.maps.InfoWindow();
    const record = { marker, infoWindow, issue, id: issue.id };
    marker.addEventListener('gmp-click', () => {
      const current = record.issue;
      const content = document.createElement('div');
      content.className = 'scf-google-info';
      const title = document.createElement('strong'); title.textContent = current.title;
      const meta = document.createElement('p'); meta.textContent = `${current.category} · ${prettyStatus(current.status)}`;
      const open = document.createElement('button'); open.type = 'button'; open.className = 'scf-map-open-report'; open.textContent = 'Open report';
      open.addEventListener('click', () => openIssueDetail(current.id));
      content.append(title, meta, open);
      infoWindow.setContent(content);
      infoWindow.open({ map, anchor: marker });
    });
    return record;
  }

  function initOverviewMap() {
    const map = initMap('overviewMap', 'overviewMap', 'overviewMarkers', 13);
    if (map && !map.__scfInitialised) { map.__scfInitialised = true; setTimeout(() => resizeMap(map), 100); }
    if (map) renderMarkers(map, state.overviewMarkers, state.issues);
  }

  function initMainMap() {
    const map = initMap('mainMap', 'mainMap', 'mainMarkers', 13);
    if (map && !map.__scfInitialised) { map.__scfInitialised = true; setTimeout(() => resizeMap(map), 100); }
    if (map) renderMapIssues();
  }

  function resizeMap(map) {
    if (!map) return;
    if (map.__scfProvider === 'leaflet') map.invalidateSize({ pan: false });
    else if (window.google?.maps) google.maps.event.trigger(map, 'resize');
  }

  function renderMarkers(map, markerArray, issues) {
    if (!map) return;
    if (map.__scfProvider === 'google') {
      const existing = new Map(markerArray.map(record => [record.id, record]));
      const retained = new Set();
      const next = [];
      issues.forEach(issue => {
        let record = existing.get(issue.id);
        if (!record) record = createGoogleIssueMarker(map, issue);
        else {
          record.issue = issue;
          record.marker.position = { lat: Number(issue.latitude), lng: Number(issue.longitude) };
          record.marker.title = issue.title;
          record.marker.content = makeGoogleMarkerContent(issue.status);
        }
        retained.add(issue.id);
        next.push(record);
      });
      existing.forEach((record, id) => {
        if (!retained.has(id)) { record.marker.map = null; record.infoWindow.close(); }
      });
      markerArray.splice(0, markerArray.length, ...next);
      return;
    }
    if (!window.L) return;
    const existing = new Map(markerArray.map(marker => [marker._scfIssueId, marker]));
    const retained = new Set();
    const nextMarkers = [];
    issues.forEach(issue => {
      let marker = existing.get(issue.id);
      if (marker) {
        marker.setLatLng([issue.latitude, issue.longitude]);
        if (marker._scfStatus !== issue.status) {
          marker.setIcon(makeMarkerIcon(issue.status));
          marker._scfStatus = issue.status;
        }
        marker.setPopupContent(mapPopup(issue));
      } else {
        marker = L.marker([issue.latitude, issue.longitude], { icon: makeMarkerIcon(issue.status) }).addTo(map);
        marker._scfIssueId = issue.id;
        marker._scfStatus = issue.status;
        marker.bindPopup(mapPopup(issue));
      }
      retained.add(issue.id);
      nextMarkers.push(marker);
    });
    existing.forEach((marker, issueId) => { if (!retained.has(issueId)) map.removeLayer(marker); });
    markerArray.splice(0, markerArray.length, ...nextMarkers);
  }
  function renderMapIssues() {
    const category = $('#mapCategory').value || 'all';
    const status = $('#mapStatus').value || 'all';
    const search = $('#mapSearch').value.trim().toLowerCase();
    let issues = [...state.issues];
    if (category !== 'all') issues = issues.filter(i => i.category === category);
    if (status !== 'all') issues = issues.filter(i => i.status === status);
    if (search) issues = issues.filter(i => `${i.title} ${i.description} ${i.address}`.toLowerCase().includes(search));
    if (state.mainMap) renderMarkers(state.mainMap, state.mainMarkers, issues);
    $('#mapResultCount').textContent = `${issues.length} report${issues.length === 1 ? '' : 's'} on the map`;
    const panel = $('#mapSideIssues');
    panel.innerHTML = issues.length ? issues.slice(0, 12).map(i => `<div class="side-issue" data-issue-id="${i.id}"><div class="side-issue-top"><strong>${escapeHTML(i.title)}</strong><span class="status-pill status-${i.status}">${prettyStatus(i.status)}</span></div><p>${escapeHTML(i.category)} · ${escapeHTML(i.address)}</p></div>`).join('') : '<div class="empty-state compact"><i data-lucide="map-pin-off"></i><span>No reports match these filters.</span></div>';
    initIcons(panel);
    $$('.side-issue', panel).forEach(el => el.addEventListener('click', () => openIssueDetail(Number(el.dataset.issueId))));
    // Keep the side list and filters working even when the Leaflet CDN is
    // unavailable. Only run map-specific actions when the map exists.
    if (state.currentLocation && state.mainMap) {
      const nearest = issues.slice().sort((a, b) => (a.distance_m ?? 1e9) - (b.distance_m ?? 1e9))[0];
      if (nearest && !state.mainMap._scfCenteredOnLocation) {
        if (state.mainMap.__scfProvider === 'google') {
          state.mainMap.setCenter({ lat: Number(nearest.latitude), lng: Number(nearest.longitude) });
          state.mainMap.setZoom(14);
        } else state.mainMap.setView([nearest.latitude, nearest.longitude], 14);
        state.mainMap._scfCenteredOnLocation = true;
      }
    }
  }

  function initReportMap() {
    if (state.reportMap) { setTimeout(() => resizeMap(state.reportMap), 100); return; }
    const mapElement = $('#reportMap');
    if (state.mapProvider === 'google' && window.google?.maps && state.AdvancedMarkerElement) {
      const map = new google.maps.Map(mapElement, {
        center: { lat: DEFAULT_CENTER[0], lng: DEFAULT_CENTER[1] }, zoom: 13,
        mapId: state.googleMapId, mapTypeId: 'roadmap', mapTypeControl: true,
        fullscreenControl: false, streetViewControl: false, gestureHandling: 'cooperative',
      });
      map.__scfProvider = 'google';
      map.addListener('click', event => setReportCoordinates(event.latLng.lat(), event.latLng.lng(), 'Map pin selected'));
      state.reportMap = map;
      setTimeout(() => resizeMap(map), 100);
      return;
    }
    if (!window.L) {
      if (mapElement) mapElement.innerHTML = '<div class="map-placeholder"><i data-lucide="map-off"></i><span>Interactive map is unavailable. Use GPS or enter coordinates below.</span></div>';
      initIcons(mapElement);
      return;
    }
    const map = L.map('reportMap', { zoomControl: true, scrollWheelZoom: false, preferCanvas: true }).setView(DEFAULT_CENTER, 13);
    map.__scfProvider = 'leaflet';
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, updateWhenIdle: true, keepBuffer: 2, attribution: '&copy; OpenStreetMap' }).addTo(map);
    map.on('click', event => setReportCoordinates(event.latlng.lat, event.latlng.lng, 'Map pin selected'));
    state.reportMap = map;
    setTimeout(() => resizeMap(map), 100);
  }

  function setReportCoordinates(lat, lng, label = 'Location selected') {
    $('#issueLatitude').value = Number(lat).toFixed(6);
    $('#issueLongitude').value = Number(lng).toFixed(6);
    if ($('#manualLatitude')) $('#manualLatitude').value = Number(lat).toFixed(6);
    if ($('#manualLongitude')) $('#manualLongitude').value = Number(lng).toFixed(6);
    $('#pickedCoords').textContent = `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)} · ${label}`;
    if (state.reportMap?.__scfProvider === 'google' && state.AdvancedMarkerElement) {
      if (!state.reportMarker) {
        state.reportMarker = new state.AdvancedMarkerElement({
          map: state.reportMap, position: { lat: Number(lat), lng: Number(lng) },
          title: 'Reported issue location', gmpDraggable: true,
          content: makeGoogleMarkerContent('open'),
        });
        state.reportMarker.addEventListener('dragend', () => {
          const pos = state.reportMarker.position;
          setReportCoordinates(Number(pos.lat), Number(pos.lng), 'Pin adjusted');
        });
      } else {
        state.reportMarker.position = { lat: Number(lat), lng: Number(lng) };
      }
      state.reportMap.setCenter({ lat: Number(lat), lng: Number(lng) });
      state.reportMap.setZoom(16);
    } else if (state.reportMap?.__scfProvider === 'leaflet' && window.L) {
      if (state.reportMarker) state.reportMap.removeLayer(state.reportMarker);
      state.reportMarker = L.marker([lat, lng], { draggable: true }).addTo(state.reportMap);
      state.reportMarker.on('dragend', event => {
        const pos = event.target.getLatLng();
        setReportCoordinates(pos.lat, pos.lng, 'Pin adjusted');
      });
      state.reportMap.setView([lat, lng], 16);
    }
  }

  function getBrowserLocation() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('This browser does not support location access.'));
      navigator.geolocation.getCurrentPosition(
        pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
        err => reject(new Error(err.code === 1 ? 'Location permission was denied. Allow location access in your browser settings.' : 'Could not get your location. Check GPS and try again.')),
        { enableHighAccuracy: false, timeout: 15000, maximumAge: 30000 }
      );
    });
  }

  async function useCurrentLocationForReport() {
    const btn = $('#useCurrentLocation');
    btn.disabled = true;
    btn.textContent = 'Locating...';
    try {
      const location = await getBrowserLocation();
      setReportCoordinates(location.lat, location.lng, `GPS · ±${Math.round(location.accuracy)}m`);
      if (!$('#issueAddress').value.trim()) $('#issueAddress').value = 'My current location · add a nearby landmark';
      toast('Location pinned', 'You can still move the map pin to the exact spot.');
    } catch (error) { toast('Location unavailable', error.message, 'error'); }
    finally { btn.disabled = false; btn.innerHTML = '<i data-lucide="crosshair"></i> Use my location'; initIcons(); }
  }

  // Geofence-style nearby alerts -------------------------------------------
  async function checkNearby(location) {
    if (!state.user || !location) return;
    const now = Date.now();
    if (now - state.lastLocationCheck < 45000) return;
    state.lastLocationCheck = now;
    try {
      const radius = state.user.notification_radius || 300;
      const data = await api(`/notifications/check?lat=${encodeURIComponent(location.lat)}&lng=${encodeURIComponent(location.lng)}&radius=${radius}`, { method: 'POST' });
      if (data.new_notifications.length) {
        for (const note of data.new_notifications) {
          toast('Civic issue nearby', `${note.issue_title} · ${note.message}`);
          if ('Notification' in window && Notification.permission === 'granted') {
            const n = new Notification(note.title, { body: note.message, icon: '/assets/civic-city-bg.svg', tag: `scf-issue-${note.issue_id}` });
            n.onclick = () => { window.focus(); openIssueDetail(note.issue_id); };
          }
        }
        await loadNotifications();
      }
    } catch (error) { console.warn('Nearby check failed:', error); }
  }

  async function startLocationWatch() {
    if (!state.user) { openAuth(); toast('Sign in first', 'A community account is needed to save nearby alerts.', 'error'); return; }
    if (!navigator.geolocation) { toast('Location unavailable', 'Your browser does not support geolocation.', 'error'); return; }
    if (state.locationWatchId !== null) {
      stopLocationWatch();
      toast('Nearby alerts paused', 'You can turn them back on whenever you need them.');
      return;
    }
    if ('Notification' in window && Notification.permission === 'default') {
      try { await Notification.requestPermission(); } catch {}
    }
    $('#locationLabel').textContent = 'Finding you...';
    navigator.geolocation.getCurrentPosition(position => {
      const loc = { lat: position.coords.latitude, lng: position.coords.longitude };
      onLocationUpdate(loc, position.coords.accuracy);
    }, error => {
      $('#locationLabel').textContent = 'Location off';
      toast('Could not access location', error.code === 1 ? 'Allow location permission for this website.' : 'Check your device location and try again.', 'error');
    }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 30000 });
    state.locationWatchId = navigator.geolocation.watchPosition(position => {
      onLocationUpdate({ lat: position.coords.latitude, lng: position.coords.longitude }, position.coords.accuracy);
    }, error => {
      $('#locationLabel').textContent = 'Location paused';
      console.warn(error);
    }, { enableHighAccuracy: false, maximumAge: 30000, timeout: 20000 });
    state.pollTimer = window.setInterval(() => {
      if (state.currentLocation) checkNearby(state.currentLocation);
    }, 60000);
    $('#locationLabel').textContent = 'Location on';
    $('#locateMeBtn').classList.add('active');
    $('#enableAlertsBtn').innerHTML = 'Pause location alerts <i data-lucide="pause"></i>';
    initIcons();
    toast('Nearby alerts enabled', 'Alerts are active while this page remains open.');
  }

  function onLocationUpdate(location, accuracy) {
    state.currentLocation = location;
    $('#locationLabel').textContent = `Location ±${Math.round(accuracy)}m`;
    $('#locateMeBtn').classList.add('active');
    if (state.reportMap && $('#reportModal').classList.contains('open') && !$('#issueLatitude').value) {
      // Do not force a report pin unless the reporter deliberately uses the GPS button.
    }
    checkNearby(location);
    const now = Date.now();
    if (now - state.lastLocationIssueRefresh > 30000) {
      state.lastLocationIssueRefresh = now;
      loadIssues().catch(console.warn);
    }
  }

  function stopLocationWatch() {
    if (state.locationWatchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(state.locationWatchId);
    state.locationWatchId = null;
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = null;
    $('#locationLabel').textContent = 'Location off';
    $('#locateMeBtn').classList.remove('active');
    $('#enableAlertsBtn').innerHTML = 'Enable location alerts <i data-lucide="arrow-up-right"></i>';
    initIcons();
  }

  // Report creation ---------------------------------------------------------
  function openReport() {
    if (!state.user) { openAuth(); toast('Sign in to report', 'Create an account or use a demo citizen account.', 'error'); return; }
    $('#reportForm').reset();
    $('#reportMessage').textContent = '';
    $('#reportMessage').className = 'form-message';
    $('#pickedCoords').textContent = 'No location selected';
    $('#issueLatitude').value = '';
    $('#issueLongitude').value = '';
    $('#manualLatitude').value = '';
    $('#manualLongitude').value = '';
    $('#uploadFileName').textContent = 'Choose an image or drop it here';
    if (state.reportMarker && state.reportMap) {
      if (state.reportMap.__scfProvider === 'google') state.reportMarker.map = null;
      else if (state.reportMap.__scfProvider === 'leaflet') state.reportMap.removeLayer(state.reportMarker);
      state.reportMarker = null;
    }
    openModal('reportModal');
  }

  async function submitReport(event) {
    event.preventDefault();
    if (!state.user) { closeModal('reportModal'); openAuth(); return; }
    const message = $('#reportMessage');
    message.textContent = '';
    const lat = $('#issueLatitude').value;
    const lng = $('#issueLongitude').value;
    if (!lat || !lng) { message.textContent = 'Please use your location or click the map to place a pin.'; return; }
    const file = $('#issuePhoto').files[0];
    if (file && file.size > 5 * 1024 * 1024) { message.textContent = 'Image must be 5 MB or smaller.'; return; }
    const form = new FormData($('#reportForm'));
    const button = $('#submitReportBtn');
    button.disabled = true;
    button.textContent = 'Publishing report...';
    try {
      const data = await api('/issues', { method: 'POST', body: form });
      closeModal('reportModal');
      await refreshAll();
      toast('Report published', 'Your issue is now visible in the community feed.');
      if (data.possible_duplicates.length) {
        const d = data.possible_duplicates[0];
        toast('Similar report nearby', `A report called “${d.title}” is about ${d.distance_m}m away. Please compare before adding another.`, 'error');
      }
      switchView('my-reports');
      openIssueDetail(data.issue.id);
    } catch (error) { message.textContent = error.message; }
    finally { button.disabled = false; button.innerHTML = 'Publish community report <i data-lucide="send"></i>'; initIcons(); }
  }

  // Issue detail and community updates ------------------------------------
  function disposeDetailMap() {
    if (state.detailMarker?.map !== undefined) state.detailMarker.map = null;
    if (state.detailMap?.__scfProvider === 'leaflet') state.detailMap.remove();
    state.detailMap = null;
    state.detailMarker = null;
  }

  function initIssueDetailMap(issue) {
    const container = $('#issueDetailMap');
    if (!container) return;
    disposeDetailMap();
    if (state.mapProvider === 'google' && window.google?.maps && state.AdvancedMarkerElement) {
      const center = { lat: Number(issue.latitude), lng: Number(issue.longitude) };
      state.detailMap = new google.maps.Map(container, {
        center, zoom: 16, mapId: state.googleMapId,
        mapTypeId: 'roadmap', mapTypeControl: true, fullscreenControl: false,
        streetViewControl: false, clickableIcons: false, gestureHandling: 'cooperative',
      });
      state.detailMap.__scfProvider = 'google';
      state.detailMarker = new state.AdvancedMarkerElement({ map: state.detailMap, position: center, title: issue.title, content: makeGoogleMarkerContent(issue.status) });
    } else if (window.L) {
      state.detailMap = L.map(container, { zoomControl: true, scrollWheelZoom: false, preferCanvas: true }).setView([issue.latitude, issue.longitude], 16);
      state.detailMap.__scfProvider = 'leaflet';
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, updateWhenIdle: true, keepBuffer: 1, attribution: '&copy; OpenStreetMap' }).addTo(state.detailMap);
      state.detailMarker = L.marker([issue.latitude, issue.longitude], { icon: makeMarkerIcon(issue.status) }).addTo(state.detailMap);
    } else {
      container.innerHTML = '<div class="map-placeholder"><span>Map preview unavailable. Use Google Maps directions below.</span></div>';
    }
    setTimeout(() => resizeMap(state.detailMap), 180);
  }

  async function openIssueDetail(issueId) {
    state.selectedIssueId = issueId;
    disposeDetailMap();
    $('#issueDetailContent').innerHTML = '<div class="loading-card">Loading report details...</div>';
    openModal('issueModal');
    try {
      const data = await api(`/issues/${issueId}`);
      const issue = data.issue;
      const own = state.user && issue.reporter_id === state.user.id;
      const admin = state.user?.role === 'admin';
      const updates = issue.updates || [];
      $('#issueDetailContent').innerHTML = `
        <div class="detail-hero"><div><div class="modal-kicker">${escapeHTML(issue.category)} ${issue.is_demo ? '· DEMO DATA' : ''}</div><h2 id="issueDetailTitle">${escapeHTML(issue.title)}</h2><div class="detail-meta"><span><i data-lucide="user"></i> ${escapeHTML(issue.reporter)}</span><span><i data-lucide="clock-3"></i> ${timeAgo(issue.created_at)}</span><span><i data-lucide="map-pin"></i> ${escapeHTML(issue.address)}</span></div></div><span class="status-pill status-${issue.status}">${prettyStatus(issue.status)}</span></div>
        ${issue.photo_url ? `<img class="detail-photo" src="${escapeHTML(issue.photo_url)}" alt="${escapeHTML(issue.title)}">` : ''}
        <div class="detail-meta"><span><i data-lucide="building-2"></i> Suggested department: ${escapeHTML(issue.responsible_department || 'Not specified')}</span><span><i data-lucide="calendar-clock"></i> Estimated resolution: ${escapeHTML(issue.estimated_resolution_date || 'Not provided')}</span></div>
        <div class="detail-important-note"><i data-lucide="info"></i><span><strong>Community-tracked information</strong> Status, department and estimated dates are shared for transparency. They do not confirm official authority acceptance unless separately verified.</span></div>
        <p class="detail-description">${escapeHTML(issue.description)}</p>
        <section class="detail-location-card"><div class="detail-location-heading"><div><strong>Reported location</strong><span>${escapeHTML(issue.address)} · ${Number(issue.latitude).toFixed(5)}, ${Number(issue.longitude).toFixed(5)}</span></div><a class="button button-quiet" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${issue.latitude},${issue.longitude}`)}" target="_blank" rel="noopener noreferrer"><i data-lucide="map-pinned"></i> Directions</a></div><div id="issueDetailMap" class="detail-map"><div class="map-placeholder"><span>Loading location preview…</span></div></div></section>
        <div class="detail-votes"><div class="vote-summary"><strong>${issue.votes.exists}</strong><span>STILL EXISTS</span></div><div class="vote-summary"><strong>${issue.votes.fixed}</strong><span>MARKED FIXED</span></div><div class="vote-summary"><strong>${issue.votes.incorrect}</strong><span>INCORRECT</span></div></div>
        <div class="detail-actions detail-primary-actions"><button class="button button-quiet ${issue.is_saved ? 'saved' : ''}" id="detailSaveBtn"><i data-lucide="${issue.is_saved ? 'bookmark-check' : 'bookmark'}"></i> ${issue.is_saved ? 'Saved' : 'Save report'}</button><button class="button button-quiet" id="detailShareBtn"><i data-lucide="share-2"></i> Share report</button>${own ? '<span class="soft-chip">Your report</span>' : `<button class="vote-button ${issue.my_vote === 'exists' ? 'selected' : ''}" data-detail-vote="exists" ${!state.user ? 'data-needs-auth="true"' : ''}><i data-lucide="eye"></i> Still exists</button><button class="vote-button fixed ${issue.my_vote === 'fixed' ? 'selected' : ''}" data-detail-vote="fixed" ${!state.user ? 'data-needs-auth="true"' : ''}><i data-lucide="check"></i> Fixed</button><button class="vote-button" data-detail-vote="incorrect" ${!state.user ? 'data-needs-auth="true"' : ''}><i data-lucide="flag"></i> Incorrect</button>`}</div>
        <h3 class="detail-section-title">Progress & community updates</h3>
        <div class="timeline">${updates.length ? updates.map(u => `<div class="timeline-item"><strong>${escapeHTML(u.message)}</strong><p>${escapeHTML(u.author)} · ${prettyStatus(u.status)}</p><small>${timeAgo(u.created_at)}</small></div>`).join('') : '<div class="timeline-item"><strong>Report created</strong><p>No additional updates yet.</p></div>'}</div>
        ${state.user ? `<form class="detail-update-form" id="detailUpdateForm"><input name="message" maxlength="500" placeholder="Share a useful update..." required minlength="4"><button type="submit">Post update</button></form>` : '<p class="field-hint">Sign in to add a community update.</p>'}
        ${admin ? `<h3 class="detail-section-title">Moderator status & accountability</h3><div class="form-grid"><div class="form-field"><label for="detailStatusSelect">Tracking status</label><select id="detailStatusSelect"><option value="open" ${issue.status === 'open' ? 'selected' : ''}>Open</option><option value="in_progress" ${issue.status === 'in_progress' ? 'selected' : ''}>In progress</option><option value="needs_review" ${issue.status === 'needs_review' ? 'selected' : ''}>Needs review</option><option value="resolved" ${issue.status === 'resolved' ? 'selected' : ''}>Resolved</option></select></div><div class="form-field"><label for="detailDepartment">Responsible department</label><input id="detailDepartment" maxlength="120" value="${escapeHTML(issue.responsible_department || '')}" placeholder="Department / agency"></div><div class="form-field span-two"><label for="detailExpectedDate">Estimated resolution date</label><input id="detailExpectedDate" type="date" value="${escapeHTML(issue.estimated_resolution_date || '')}"></div></div><button class="button button-primary button-full" id="detailStatusSave">Save tracking details</button>` : ''}
      `;
      initIcons($('#issueDetailContent'));
      initIssueDetailMap(issue);
      $('#detailSaveBtn')?.addEventListener('click', () => toggleSavedIssue(issueId, Boolean(issue.is_saved)));
      $('#detailShareBtn')?.addEventListener('click', () => shareIssue(issue));
      $$('[data-detail-vote]', $('#issueDetailContent')).forEach(btn => btn.addEventListener('click', () => {
        if (!state.user) { closeModal('issueModal'); openAuth(); return; }
        submitVote(issueId, btn.dataset.detailVote);
      }));
      $('#detailUpdateForm')?.addEventListener('submit', submitDetailUpdate);
      $('#detailStatusSave')?.addEventListener('click', updateStatusFromDetail);
    } catch (error) {
      $('#issueDetailContent').innerHTML = `<div class="empty-state"><strong>Could not load this report</strong><span>${escapeHTML(error.message)}</span></div>`;
    }
  }

  async function submitDetailUpdate(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api(`/issues/${state.selectedIssueId}/updates`, { method: 'POST', body: { message: form.get('message') } });
      toast('Update posted', 'Your community update has been added.');
      await openIssueDetail(state.selectedIssueId);
      await loadIssues();
    } catch (error) { toast('Could not post update', error.message, 'error'); }
  }

  async function updateStatusFromDetail() {
    const status = $('#detailStatusSelect').value;
    const responsible_department = $('#detailDepartment')?.value?.trim() || '';
    const estimated_resolution_date = $('#detailExpectedDate')?.value || '';
    try {
      await api(`/issues/${state.selectedIssueId}/status`, { method: 'PATCH', body: { status, responsible_department, estimated_resolution_date } });
      toast('Status updated', `Report is now marked ${prettyStatus(status).toLowerCase()}.`);
      await openIssueDetail(state.selectedIssueId);
      await refreshAll();
    } catch (error) { toast('Status update failed', error.message, 'error'); }
  }

  // Admin desk --------------------------------------------------------------
  async function loadAuthorityDesk() {
    if (state.user?.role !== 'admin') return;
    try {
      const data = await api('/admin/overview');
      const sc = data.status_counts;
      $('#adminStats').innerHTML = `<div class="admin-stat"><strong>${sc.open}</strong><span>Open</span></div><div class="admin-stat"><strong>${sc.in_progress}</strong><span>In progress</span></div><div class="admin-stat"><strong>${sc.needs_review}</strong><span>Needs review</span></div><div class="admin-stat"><strong>${sc.resolved}</strong><span>Resolved</span></div>`;
      $('#adminIssues').innerHTML = data.recent_issues.map(issue => `<div class="admin-issue-row"><div><strong>${escapeHTML(issue.title)}</strong><p>${escapeHTML(issue.category)} · ${escapeHTML(issue.address)} · Reported by ${escapeHTML(issue.reporter)}</p><p>${escapeHTML(issue.description.slice(0, 120))}${issue.description.length > 120 ? '…' : ''}</p></div><div class="admin-issue-controls"><select data-admin-status="${issue.id}"><option value="open" ${issue.status === 'open' ? 'selected' : ''}>Open</option><option value="in_progress" ${issue.status === 'in_progress' ? 'selected' : ''}>In progress</option><option value="needs_review" ${issue.status === 'needs_review' ? 'selected' : ''}>Needs review</option><option value="resolved" ${issue.status === 'resolved' ? 'selected' : ''}>Resolved</option></select><button data-admin-save="${issue.id}">Save</button><button class="admin-details-btn" data-admin-details="${issue.id}">Details</button></div></div>`).join('') || '<div class="empty-state surface"><strong>No reports to moderate</strong></div>';
      $$('[data-admin-details]').forEach(btn => btn.addEventListener('click', () => openIssueDetail(Number(btn.dataset.adminDetails))));
      $$('[data-admin-save]').forEach(btn => btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.adminSave);
        const status = $(`[data-admin-status="${id}"]`).value;
        try { await api(`/issues/${id}/status`, { method: 'PATCH', body: { status } }); toast('Status updated', 'Community tracking status saved.'); await refreshAll(); await loadAuthorityDesk(); }
        catch (error) { toast('Could not update status', error.message, 'error'); }
      }));
    } catch (error) { $('#adminIssues').innerHTML = `<div class="loading-card">${escapeHTML(error.message)}</div>`; }
  }

  // Account settings ---------------------------------------------------------
  async function saveProfile(event) {
    event.preventDefault();
    if (!state.user) { openAuth(); return; }
    const name = $('#settingsName').value.trim();
    if (name.length < 2 || name.length > 80) {
      toast('Name not saved', 'Display name must contain 2–80 characters.', 'error');
      return;
    }
    const button = $('#saveProfileBtn');
    button.disabled = true;
    button.textContent = 'Saving…';
    try {
      const data = await api('/auth/profile', { method: 'PATCH', body: { name } });
      state.user = data.user;
      updateUserUI();
      toast('Profile updated', 'Your display name has been saved.');
    } catch (error) { toast('Could not update profile', error.message, 'error'); }
    finally { button.disabled = !state.user; button.textContent = 'Save profile'; }
  }

  function updateSettingsPasswordValidation() {
    const password = $('#newPassword').value;
    const confirm = $('#confirmNewPassword').value;
    const rules = getPasswordRules(password);
    let completed = 0;
    $$('[data-settings-password-rule]').forEach(item => {
      const passed = Boolean(rules[item.dataset.settingsPasswordRule]);
      if (passed) completed += 1;
      item.classList.toggle('passed', passed);
      const icon = $('.rule-check', item);
      if (icon) icon.textContent = passed ? '✓' : '○';
    });
    $('#settingsPasswordRuleSummary').textContent = `${completed} of 5 complete`;
    $('#settingsPasswordRuleSummary').classList.toggle('all-complete', completed === 5);
    const confirmValid = confirm.length > 0 && confirm === password;
    const feedback = $('#changePasswordFeedback');
    feedback.textContent = confirm.length ? (confirmValid ? '✓ New passwords match' : 'New passwords do not match yet.') : '';
    feedback.classList.toggle('valid', confirmValid);
    feedback.classList.toggle('invalid', confirm.length > 0 && !confirmValid);
    const valid = Boolean(state.user) && $('#currentPassword').value.length > 0 && Object.values(rules).every(Boolean) && confirmValid;
    $('#changePasswordBtn').disabled = !valid;
    return valid;
  }

  async function changePassword(event) {
    event.preventDefault();
    if (!state.user) { openAuth(); return; }
    if (!updateSettingsPasswordValidation()) {
      toast('Check the password requirements', 'Complete all five green checks and confirm the new password.', 'error');
      return;
    }
    const button = $('#changePasswordBtn');
    button.disabled = true;
    button.textContent = 'Updating…';
    try {
      await api('/auth/change-password', { method: 'POST', body: {
        current_password: $('#currentPassword').value,
        new_password: $('#newPassword').value,
      }});
      $('#changePasswordForm').reset();
      ['currentPassword', 'newPassword', 'confirmNewPassword'].forEach(id => setPasswordVisibility(id, true));
      updateSettingsPasswordValidation();
      toast('Password updated', 'Your account password has been changed.');
    } catch (error) { toast('Could not change password', error.message, 'error'); }
    finally { button.textContent = 'Update password'; updateSettingsPasswordValidation(); }
  }

  // Settings and event wiring -----------------------------------------------
  async function saveSettings() {
    if (!state.user) { openAuth(); return; }
    try {
      const notification_categories = $$('[data-alert-category]:checked').map(input => input.dataset.alertCategory);
      const data = await api('/settings', { method: 'PATCH', body: { notification_radius: Number($('#radiusSelect').value), notification_categories } });
      state.user = data.user;
      updateUserUI();
      toast('Preferences saved', `Nearby alert radius set to ${data.user.notification_radius} metres.`);
    } catch (error) { toast('Could not save preferences', error.message, 'error'); }
  }

  function closeBreadcrumbMenu() {
    const menu = $('#breadcrumbMenu');
    const trigger = $('#breadcrumbCurrent');
    if (!menu || !trigger) return;
    menu.classList.add('hidden');
    trigger.setAttribute('aria-expanded', 'false');
  }

  function renderBreadcrumbMenu() {
    const menu = $('#breadcrumbMenu');
    if (!menu) return;
    const links = $$('.side-link[data-view]').filter(button => !button.classList.contains('hidden'));
    menu.innerHTML = links.map(button => {
      const view = button.dataset.view;
      const label = button.querySelector('span')?.textContent?.trim() || view;
      const icon = button.querySelector('i')?.dataset.lucide || 'circle';
      return `<button type="button" role="menuitem" class="crumb-menu-item ${view === state.activeView ? 'active' : ''}" data-breadcrumb-view="${escapeHTML(view)}"><i data-lucide="${escapeHTML(icon)}"></i><span>${escapeHTML(label)}</span>${view === state.activeView ? '<small>Current</small>' : ''}</button>`;
    }).join('');
    initIcons(menu);
  }

  function wireEvents() {
    $$('.side-link[data-view]').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.view)));
    $$('[data-go-view]').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.goView)));
    $('#breadcrumbHome').addEventListener('click', () => switchView('overview'));
    $('#breadcrumbCurrent').addEventListener('click', () => {
      const menu = $('#breadcrumbMenu');
      const willOpen = menu.classList.contains('hidden');
      if (willOpen) renderBreadcrumbMenu();
      menu.classList.toggle('hidden', !willOpen);
      $('#breadcrumbCurrent').setAttribute('aria-expanded', String(willOpen));
    });
    $('#breadcrumbMenu').addEventListener('click', event => {
      const item = event.target.closest('[data-breadcrumb-view]');
      if (item) switchView(item.dataset.breadcrumbView);
    });
    document.addEventListener('click', event => {
      if (!event.target.closest('#breadcrumb')) closeBreadcrumbMenu();
    });
    $('#mobileMenu').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
    $('#reportBtn').addEventListener('click', openReport);
    $('#bannerReportBtn').addEventListener('click', openReport);
    $('#mapReportBtn').addEventListener('click', openReport);
    $('#feedReportBtn').addEventListener('click', openReport);
    $('#myReportBtn').addEventListener('click', openReport);
    $('#asideReportBtn').addEventListener('click', openReport);
    $('#openReport')?.addEventListener('click', openReport);
    $('#reportForm').addEventListener('submit', submitReport);
    $('#authForm').addEventListener('submit', submitAuth);
    ['authName', 'authEmail', 'authPassword', 'authConfirmPassword'].forEach(id => {
      const input = $(`#${id}`);
      input?.addEventListener('input', updateAuthValidation);
      input?.addEventListener('blur', () => {
        if (id === 'authEmail') input.value = input.value.trim();
        updateAuthValidation();
      });
    });
    $$('[data-toggle-password]').forEach(button => button.addEventListener('click', () => togglePasswordVisibility(button.dataset.togglePassword)));
    $$('input[type="password"], .password-input-wrap input').forEach(input => {
      input.addEventListener('keydown', event => updateCapsLockFeedback(input, event));
      input.addEventListener('keyup', event => updateCapsLockFeedback(input, event));
      input.addEventListener('blur', () => updateCapsLockFeedback(input, null));
    });
    $('#profileForm').addEventListener('submit', saveProfile);
    $('#changePasswordForm').addEventListener('submit', changePassword);
    ['currentPassword', 'newPassword', 'confirmNewPassword'].forEach(id => {
      $(`#${id}`)?.addEventListener('input', updateSettingsPasswordValidation);
    });
    $('#applyManualCoordinates').addEventListener('click', () => {
      const latitudeText = $('#manualLatitude').value.trim();
      const longitudeText = $('#manualLongitude').value.trim();
      if (!latitudeText || !longitudeText) {
        toast('Coordinates are required', 'Enter both latitude and longitude before applying the pin.', 'error');
        return;
      }
      const lat = Number(latitudeText);
      const lng = Number(longitudeText);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        toast('Coordinates are invalid', 'Enter a latitude from -90 to 90 and longitude from -180 to 180.', 'error');
        return;
      }
      setReportCoordinates(lat, lng, 'Manual coordinates');
      toast('Location pinned', 'Your report will use these coordinates.');
    });
    window.addEventListener('scf:icons-ready', () => initIcons());
    window.addEventListener('scf:icons-unavailable', () => console.warn('Icon CDN unavailable; core features remain usable.'));
    window.addEventListener('scf:leaflet-ready', () => {
      if (!state.mapsConfigured || state.mapProvider === 'google') return;
      if (!state.overviewMap) initOverviewMap();
      if (state.overviewMap) renderMarkers(state.overviewMap, state.overviewMarkers, state.issues);
      if (state.activeView === 'explore') { initMainMap(); renderMapIssues(); }
      if ($('#reportModal')?.classList.contains('open')) initReportMap();
    });
    window.addEventListener('scf:leaflet-unavailable', () => {
      if ($('#reportModal')?.classList.contains('open')) initReportMap();
    });
    $('#backendStatus').addEventListener('click', async () => {
      if (await checkBackendConnection(true)) {
        await loadCurrentUser();
        await refreshAll();
      }
    });
    $$('.auth-tab').forEach(btn => btn.addEventListener('click', () => setAuthMode(btn.dataset.authTab)));
    $('#demoCitizenBtn').addEventListener('click', () => demoLogin('citizen'));
    $('#demoAdminBtn').addEventListener('click', () => demoLogin('admin'));
    $$('[data-close-modal]').forEach(btn => btn.addEventListener('click', () => closeModal(btn.dataset.closeModal)));
    $$('.modal-backdrop').forEach(backdrop => backdrop.addEventListener('click', event => { if (event.target === backdrop) closeModal(backdrop.id); }));
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') $$('.modal-backdrop.open').forEach(m => closeModal(m.id));
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); $('#globalSearch').focus(); }
    });
    const accountDropdown = $('#accountDropdown');

    $('#topAccountBtn').addEventListener('click', event => {
      
      event.stopPropagation();
       if (!state.user) {
        openAuth();
        return;
    }

    const opening = accountDropdown.classList.contains('hidden');

    accountDropdown.classList.toggle('hidden', !opening);

    $('#topAccountBtn').setAttribute(
        'aria-expanded',
        String(opening)
      );
    });

    function closeAccountDropdown() {
      accountDropdown.classList.add('hidden');
      $('#topAccountBtn').setAttribute(
        'aria-expanded',
        'false'
      );
    }

    $('#accountSettingsBtn').addEventListener('click', () => {
      closeAccountDropdown();
      switchView('settings');
    });
    
    $('#accountSignOutBtn').addEventListener('click', () => {
      closeAccountDropdown();
      signOut();
    });
    
    document.addEventListener('click', event => {
      if (!event.target.closest('#accountMenuWrap')) {
        closeAccountDropdown();
      }
    });
    $('#sidebarProfileBtn').addEventListener('click', () => state.user ? signOut() : openAuth());
    $('#settingsAuthBtn').addEventListener('click', () => state.user ? signOut() : openAuth());
    $('#topNotifications').addEventListener('click', () => switchView('notifications'));
    $('#locateMeBtn').addEventListener('click', startLocationWatch);
    $('#enableAlertsBtn').addEventListener('click', startLocationWatch);
    $('#notificationEnableBtn').addEventListener('click', startLocationWatch);
    $('#useCurrentLocation').addEventListener('click', useCurrentLocationForReport);
    $('#issuePhoto').addEventListener('change', event => { $('#uploadFileName').textContent = event.target.files[0]?.name || 'Choose an image or drop it here'; });
    $('#saveSettingsBtn').addEventListener('click', saveSettings);
    $('#mapCategory').addEventListener('change', renderMapIssues);
    $('#mapStatus').addEventListener('change', renderMapIssues);
    $('#mapSearch').addEventListener('input', renderMapIssues);
    $('#mapRefresh').addEventListener('click', async () => { await loadIssues(); renderMapIssues(); toast('Map refreshed', 'Latest community reports have been loaded.'); });
    $('#feedCategory').addEventListener('change', () => { state.feedVisibleCount = 20; renderFeed(); });
    $$('.feed-tab').forEach(btn => btn.addEventListener('click', () => {
      state.feedFilter = btn.dataset.feedFilter;
      state.feedVisibleCount = 20;
      $$('.feed-tab').forEach(b => b.classList.toggle('active', b === btn));
      renderFeed();
    }));
    let searchTimer;
    $('#globalSearch').addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(async () => { state.feedVisibleCount = 20; try { await loadIssues(); } catch (error) { console.warn(error); } }, 350);
    });
    $('#globalSearch').addEventListener('keydown', async event => {

    if (event.key !== 'Enter') return;

    event.preventDefault();
    clearTimeout(searchTimer);

    state.feedFilter = 'all';
    state.feedVisibleCount = 20;

    try {
        await loadIssues();

        switchView('community');

        if (state.issues.length === 0) {
            toast(
                'No matching reports',
                'Try another issue name, category or location.'
            );
        }

    } catch (error) {
        toast('Search failed', error.message, 'error');
    }
});
    $('#markAllReadBtn').addEventListener('click', async () => {
      if (!state.user) { openAuth(); return; }
      try { await api('/notifications/read', { method: 'POST', body: {} }); await loadNotifications(); toast('All caught up', 'Your notifications are marked as read.'); }
      catch (error) { toast('Could not update notifications', error.message, 'error'); }
    });
  }

  // Bootstrap ---------------------------------------------------------------
  async function boot() {
    initIcons();
    wireEvents();
    setAuthMode('login');
    setBackendStatus('checking', 'Checking server');
    const backendReady = await checkBackendConnection(false);
    await configureMapProvider();
    initOverviewMap();
    if (!backendReady) {
      toast('Backend connection needed', networkHelpMessage(new TypeError('fetch failed')), 'error');
      $('#recentIssues').innerHTML = '<div class="empty-state compact"><i data-lucide="wifi-off"></i><span>Backend unavailable. The page will retry automatically.</span></div>';
      $('#feedList').innerHTML = '<div class="empty-state surface"><i data-lucide="wifi-off"></i><strong>Cannot reach the service</strong><span>Start Flask and keep this tab open. Smart Civic Fix will retry automatically.</span></div>';
      initIcons();
    } else {
      await loadCurrentUser();
      await refreshAll();
    }
    if (state.overviewMap) setTimeout(() => resizeMap(state.overviewMap), 180);
    // Refresh only while the page is visible and the device is online.
    // Refresh issue data modestly while the user is active; retry a failed
    // backend connection on a separate timer so normal use is not chatty.
    const linkedIssue = Number(new URLSearchParams(window.location.search).get('issue'));
    if (Number.isInteger(linkedIssue) && linkedIssue > 0 && backendReady) openIssueDetail(linkedIssue);

    state.refreshTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        loadIssues().catch(error => console.warn('Background refresh skipped:', error));
      }
    }, 120000);
    state.connectionRetryTimer = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      const disconnected = $('#backendStatus').classList.contains('disconnected') || $('#backendStatus').classList.contains('checking');
      if (disconnected) {
        checkBackendConnection(false).then(async ready => {
          if (ready) { await loadCurrentUser(); await refreshAll(); toast('Connection restored', 'Smart Civic Fix is back online.'); }
        });
      }
    }, 20000);
    window.addEventListener('online', () => checkBackendConnection(false).then(async ready => { if (ready) { await loadCurrentUser(); await refreshAll(); } }));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        checkBackendConnection(false).then(ready => ready ? refreshAll() : null);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
