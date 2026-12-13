(function () {
  'use strict';

  const STORAGE_KEYS = {
    THEME: 'ms_theme',
    USERS: 'ms_users_v2',
    ACTIVE_USER: 'ms_active_user_id_v2',
    LOCAL_IDS: 'ms_local_owned_ids_v2',
    VIP_UNLOCK_PREFIX: 'ms_vip_unlocked_'
  };

  const PROTECTED_ACCOUNT_IDS = new Set(['mahmud_isanboyev']);

  const COINS_PER_CORRECT = 3;

  const SUBJECT_META = {
    math: { title: 'Matematika', minutes: 55 },
    onatili: { title: 'Ona tili', minutes: 50 },
    english: { title: 'Ingliz tili', minutes: 50 }
  };

  const DIFF_WEIGHTS = { oson: 1.0, orta: 1.4, qiyin: 1.8 };
  const DIFF_LABELS = { oson: 'Oson', orta: "O'rta", qiyin: 'Qiyin' };
  const LETTERS = ['A', 'B', 'C', 'D'];

  const EXAM_TIPS = [
    'Testda avval 1–20-savollarni xatosiz yechib izohlarini tekshiring, so‘ng 21–30-savollardagi Mok qismini imtihon tartibida yakunlang!',
    'Matematikada javoblarni belgilashdan oldin birliklar (cm², m/s, %) va manfiy/musbat ishoralarni yana bir bor tekshiring.',
    'Ona tilida qo‘shma gap va tinish belgilari savollarida avval gapning egalari va kesimlarini aniqlab oling.',
    'Ingliz tilida Reading qismini o‘qishda avval savol shartini o‘qib, kalit so‘zlarni belgilash vaqtni ikki baravar tejaydi.',
    'Ertaga imtihondan oldin yetarlicha uxlang: tiniq fikr va xotirjamlik eng kuchli qurolingizdir!'
  ];

  const initialUsers = loadUsers();

  const state = {
    theme: localStorage.getItem(STORAGE_KEYS.THEME) || 'light',
    users: initialUsers,
    localOwnedIds: loadLocalOwnedIds(initialUsers),
    activeUserId: localStorage.getItem(STORAGE_KEYS.ACTIVE_USER) || null,
    toastTimer: null,
    session: null,
    timerInterval: null,
    lastResult: null,
    confirmCallback: null,
    pendingVipLogin: null
  };

  const $ = (id) => document.getElementById(id);
  const views = {
    onboarding: $('view-onboarding'),
    home: $('view-home'),
    quiz: $('view-quiz'),
    results: $('view-results'),
    coins: $('view-coins')
  };

  /* ==================== User Account & Storage Helpers ==================== */
  function loadUsers() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.USERS);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function loadLocalOwnedIds(users) {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.LOCAL_IDS);
      if (raw !== null) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return new Set(parsed);
      }
      const seeded = new Set();
      const activeId = localStorage.getItem(STORAGE_KEYS.ACTIVE_USER);
      if (activeId) seeded.add(activeId);
      (users || []).forEach((u) => {
        if (u && u.id && ('walletCoins' in u || Array.isArray(u.history))) {
          seeded.add(u.id);
        }
      });
      if (seeded.size > 0) {
        localStorage.setItem(STORAGE_KEYS.LOCAL_IDS, JSON.stringify(Array.from(seeded)));
      }
      return seeded;
    } catch {
      return new Set();
    }
  }

  function markLocalOwned(id) {
    if (!id) return;
    state.localOwnedIds.add(id);
    try {
      localStorage.setItem(STORAGE_KEYS.LOCAL_IDS, JSON.stringify(Array.from(state.localOwnedIds)));
    } catch {
      // Ignore storage errors
    }
  }

  function saveUsersLocal() {
    localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(state.users));
    if (state.activeUserId) {
      localStorage.setItem(STORAGE_KEYS.ACTIVE_USER, state.activeUserId);
    } else {
      localStorage.removeItem(STORAGE_KEYS.ACTIVE_USER);
    }
  }

  function mergeUserLists(localList, remoteList) {
    const map = new Map();
    (localList || []).forEach((u) => {
      if (!u || !u.id) return;
      const prev = map.get(u.id);
      if (!prev || (u.updatedAt || 0) >= (prev.updatedAt || 0)) {
        map.set(u.id, u);
      }
    });
    (remoteList || []).forEach((u) => {
      if (!u || !u.id) return;
      const prev = map.get(u.id);
      if (!prev) {
        map.set(u.id, u);
        return;
      }
      const merged =
        (u.updatedAt || 0) > (prev.updatedAt || 0) ? { ...prev, ...u } : { ...u, ...prev };
      if (prev.history !== undefined) merged.history = prev.history;
      if (prev.purchases !== undefined) merged.purchases = prev.purchases;
      if (prev.walletCoins !== undefined) merged.walletCoins = prev.walletCoins;
      map.set(u.id, merged);
    });
    return Array.from(map.values());
  }

  function canUseServerApi() {
    return (
      typeof fetch === 'function' &&
      typeof window !== 'undefined' &&
      window.location &&
      typeof window.location.protocol === 'string' &&
      window.location.protocol.startsWith('http')
    );
  }

  function syncUsersWithServer(pushCurrent, showRefreshToast = false) {
    if (!canUseServerApi()) {
      if (showRefreshToast) showToast('Reyting yangilandi!');
      return;
    }
    const localUsers = state.users.filter((u) => state.localOwnedIds.has(u.id));
    const shouldPost = Boolean(pushCurrent && localUsers.length > 0);
    const opts = shouldPost
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ users: localUsers })
        }
      : { method: 'GET' };

    fetch('/api/users', opts)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data || !Array.isArray(data.users)) return;
        state.users = mergeUserLists(state.users, data.users);
        saveUsersLocal();
        if (!getActiveUser()) {
          renderExistingAccountChips();
        } else {
          renderProfileUI();
          renderCoinHeaderUI();
          renderHomeLeaders();
          if (views.coins && views.coins.classList.contains('active')) renderCoinsView();
        }
        if (showRefreshToast) showToast('Global reyting yangilandi!');
      })
      .catch(() => {
        if (showRefreshToast) showToast('Internet aloqasini tekshiring');
      });
  }

  function getActiveUser() {
    if (!state.activeUserId) return null;
    return state.users.find((u) => u.id === state.activeUserId) || null;
  }

  function makeUserId(firstName, lastName) {
    return `${firstName}_${lastName}`
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '_')
      .replace(/[^a-z0-9_'\u0400-\u04ff-]/g, '');
  }

  function isVipUnlockedLocal(id) {
    if (!id || !PROTECTED_ACCOUNT_IDS.has(id)) return true;
    try {
      return localStorage.getItem(`${STORAGE_KEYS.VIP_UNLOCK_PREFIX}${id}`) === '1';
    } catch {
      return false;
    }
  }

  function markVipUnlockedLocal(id) {
    if (!id) return;
    try {
      localStorage.setItem(`${STORAGE_KEYS.VIP_UNLOCK_PREFIX}${id}`, '1');
    } catch {
      // Ignore storage errors
    }
  }

  function clearVipUnlockedLocal(id) {
    if (!id) return;
    try {
      localStorage.removeItem(`${STORAGE_KEYS.VIP_UNLOCK_PREFIX}${id}`);
    } catch {
      // Ignore storage errors
    }
  }

  function persistActiveUserChanges(syncServer = true) {
    const user = getActiveUser();
    if (user) user.updatedAt = Date.now();
    saveUsersLocal();
    if (syncServer) syncUsersWithServer(true);
  }

  /* ==================== Initialization ==================== */
  function initTelegramWebApp() {
    const tg = typeof window !== 'undefined' && window.Telegram && window.Telegram.WebApp;
    if (!tg) return;
    try {
      if (typeof tg.ready === 'function') tg.ready();
      if (typeof tg.expand === 'function') tg.expand();
      if (!localStorage.getItem(STORAGE_KEYS.THEME) && tg.colorScheme) {
        applyTheme(tg.colorScheme === 'dark' ? 'dark' : 'light');
      }
      const tgUser = tg.initDataUnsafe && tg.initDataUnsafe.user;
      if (tgUser && tgUser.first_name) {
        const firstEl = $('reg-first-name');
        const lastEl = $('reg-last-name');
        if (firstEl && !firstEl.value) firstEl.value = tgUser.first_name;
        if (lastEl && !lastEl.value && tgUser.last_name) lastEl.value = tgUser.last_name;
      }
    } catch {
      // Ignore outside Telegram
    }
  }

  function init() {
    applyTheme(state.theme);
    initTelegramWebApp();
    bindEvents();
    rotateDailyTip();

    const active = getActiveUser();
    if (active) {
      if (PROTECTED_ACCOUNT_IDS.has(active.id) && !isVipUnlockedLocal(active.id)) {
        showOnboardingScreen();
        $('reg-first-name').value = active.firstName || 'Mahmud';
        $('reg-last-name').value = active.lastName || 'Isanboyev';
        openPinModalForUser(active.id, active.firstName || 'Mahmud', active.lastName || 'Isanboyev');
      } else {
        enterMainSite(active, false);
      }
    } else {
      showOnboardingScreen();
    }

    syncUsersWithServer(state.localOwnedIds.size > 0);
  }

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(STORAGE_KEYS.THEME, theme);
  }

  function rotateDailyTip() {
    const tipEl = $('daily-tip');
    if (tipEl) {
      const idx = Math.floor(Math.random() * EXAM_TIPS.length);
      tipEl.textContent = EXAM_TIPS[idx];
    }
  }

  /* ==================== Onboarding & Registration Gate ==================== */
  function showOnboardingScreen() {
    stopTimer();
    state.session = null;
    $('navbar').classList.add('hidden');
    $('mobile-bottom-nav').classList.add('hidden');
    $('reg-error-msg').classList.add('hidden');
    renderExistingAccountChips();
    showView('onboarding');
  }

  function renderExistingAccountChips() {
    const wrap = $('reg-existing-wrap');
    const list = $('reg-existing-accounts');
    const ownUsers = state.users.filter((u) => state.localOwnedIds.has(u.id));
    if (!ownUsers.length) {
      wrap.classList.add('hidden');
      list.innerHTML = '';
      return;
    }

    wrap.classList.remove('hidden');
    list.innerHTML = ownUsers
      .map(
        (u) => `
        <button type="button" class="onb-account-chip" data-login-id="${escapeHtml(u.id)}">
          ${escapeHtml(u.fullName)} • ${formatNumber(u.totalEarnedCoins || 0)} Coin
        </button>
      `
      )
      .join('');
  }

  function registerOrLogin(firstNameRaw, lastNameRaw) {
    const firstName = firstNameRaw.trim();
    const lastName = lastNameRaw.trim();
    const errEl = $('reg-error-msg');

    if (firstName.length < 2 || lastName.length < 2) {
      errEl.textContent = 'Iltimos, ism va familiyangizni to‘liq kiriting (kamida 2 ta harf).';
      errEl.classList.remove('hidden');
      return;
    }

    errEl.classList.add('hidden');
    const id = makeUserId(firstName, lastName) || `user_${Date.now()}`;

    if (PROTECTED_ACCOUNT_IDS.has(id) && !isVipUnlockedLocal(id)) {
      openPinModalForUser(id, firstName, lastName);
      return;
    }

    finalizeUserEntry(id, firstName, lastName, null, true);
  }

  function finalizeUserEntry(id, firstName, lastName, vipGrantCoins, showWelcome) {
    let user = state.users.find((u) => u.id === id);

    if (!user) {
      user = {
        id,
        firstName,
        lastName,
        fullName: `${firstName} ${lastName}`,
        walletCoins: 0,
        totalEarnedCoins: 0,
        solvedCount: 0,
        avgGrade: '--',
        purchases: {},
        history: [],
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      state.users.push(user);
    } else {
      user.firstName = firstName;
      user.lastName = lastName;
      user.fullName = `${firstName} ${lastName}`;
      if (typeof user.walletCoins !== 'number') user.walletCoins = user.totalEarnedCoins || 0;
      if (typeof user.totalEarnedCoins !== 'number') user.totalEarnedCoins = 0;
      if (typeof user.solvedCount !== 'number') user.solvedCount = 0;
      if (!user.avgGrade) user.avgGrade = '--';
      if (!user.purchases || typeof user.purchases !== 'object') user.purchases = {};
      if (!Array.isArray(user.history)) user.history = [];
      user.updatedAt = Date.now();
    }

    if (vipGrantCoins && vipGrantCoins > 0 && !user.vipGrantApplied) {
      user.walletCoins = Math.max(user.walletCoins || 0, vipGrantCoins);
      user.totalEarnedCoins = Math.max(user.totalEarnedCoins || 0, vipGrantCoins);
      if (!user.avgGrade || user.avgGrade === '--') user.avgGrade = 'A+';
      user.vipGrantApplied = true;
    }

    markLocalOwned(user.id);
    state.activeUserId = user.id;
    saveUsersLocal();
    syncUsersWithServer(true);
    enterMainSite(user, showWelcome);
  }

  function enterMainSite(user, showWelcome) {
    if (PROTECTED_ACCOUNT_IDS.has(user.id) && !isVipUnlockedLocal(user.id)) {
      showOnboardingScreen();
      openPinModalForUser(user.id, user.firstName || 'Mahmud', user.lastName || 'Isanboyev');
      return;
    }

    $('navbar').classList.remove('hidden');
    $('mobile-bottom-nav').classList.remove('hidden');
    renderProfileUI();
    renderCoinHeaderUI();
    renderDashboard();
    renderCoinsView();

    setActiveNav('home');
    showView('home');

    if (showWelcome) {
      showToast(`Xush kelibsiz, ${user.fullName}!`);
    }
  }

  function logoutToOnboarding() {
    if (state.activeUserId && PROTECTED_ACCOUNT_IDS.has(state.activeUserId)) {
      clearVipUnlockedLocal(state.activeUserId);
    }
    state.activeUserId = null;
    state.lastResult = null;
    saveUsersLocal();
    $('reg-first-name').value = '';
    $('reg-last-name').value = '';
    closeAllModals();
    showOnboardingScreen();
  }

  /* ==================== View Navigation ==================== */
  function setActiveNav(target) {
    document.querySelectorAll('[data-nav]').forEach((b) => {
      b.classList.toggle('active', b.dataset.nav === target);
    });
  }

  function showView(viewKey) {
    Object.entries(views).forEach(([key, el]) => {
      if (el) el.classList.toggle('active', key === viewKey);
    });
    if (document.body && document.body.classList) {
      document.body.classList.toggle('is-onboarding', viewKey === 'onboarding');
      document.body.classList.toggle('is-quiz', viewKey === 'quiz');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderProfileUI() {
    const user = getActiveUser();
    const fullName = user ? user.fullName : 'Talaba';
    const first = user ? user.firstName : 'Talaba';
    $('profile-name-label').textContent = fullName;
    $('profile-avatar-letter').textContent = first.charAt(0).toUpperCase();
    $('stats-greeting').textContent = `${first}, tayyorgarlik holati`;
  }

  /* ==================== Coin Helpers ==================== */
  function awardCoins(amount, toastMessage) {
    const user = getActiveUser();
    if (!user || !amount || amount <= 0) return;

    user.walletCoins = (user.walletCoins || 0) + amount;
    user.totalEarnedCoins = (user.totalEarnedCoins || 0) + amount;
    persistActiveUserChanges(true);

    renderCoinHeaderUI();
    renderHomeLeaders();
    if (views.coins && views.coins.classList.contains('active')) {
      renderCoinsView();
    }
    if (toastMessage) showToast(toastMessage);
  }

  function renderCoinHeaderUI() {
    const user = getActiveUser();
    $('nav-coin-balance').textContent = formatNumber(user ? user.walletCoins : 0);
  }

  function showToast(message) {
    const toast = $('coin-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.remove('hidden');
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      toast.classList.add('hidden');
    }, 2600);
  }

  /* ==================== Dashboard Rendering ==================== */
  function renderDashboard() {
    const user = getActiveUser();
    const history = (user && user.history) || [];
    const totalTests = history.length;
    const totalQuestions = history.reduce((sum, item) => sum + item.total, 0);
    const totalCorrect = history.reduce((sum, item) => sum + item.correct, 0);
    const avgAccuracy = totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;

    $('stat-tests-done').textContent = totalTests;
    $('stat-total-questions').textContent = totalQuestions;
    $('stat-avg-accuracy').textContent = `${avgAccuracy}%`;

    if (totalQuestions > 0) {
      const avgCert = history.reduce((s, i) => s + i.certPoints, 0) / totalTests;
      const grade = getGradeInfo(avgCert).letter;
      $('stats-avg-grade').textContent = grade;
      if (user) {
        user.avgGrade = grade;
        user.solvedCount = totalCorrect;
      }
    } else {
      $('stats-avg-grade').textContent = '--';
    }

    ['math', 'onatili', 'english'].forEach((subj) => {
      const el = $(`best-${subj}`);
      const subjRuns = history.filter((h) => h.subjectKey === subj);
      if (subjRuns.length === 0) {
        el.textContent = 'Hali ishlanmagan';
      } else {
        const best = subjRuns.reduce((a, b) => (b.percent > a.percent ? b : a));
        el.textContent = `Eng yaxshi: ${best.correct}/${best.total} (${best.grade})`;
      }
    });

    renderHomeLeaders();
    renderHistoryList(history);
  }

  function renderHistoryList(history) {
    const container = $('history-list');
    if (!history.length) {
      container.innerHTML = '<div class="empty-history"><p>Hali birorta test topshirilmagan. Yuqoridan fanlardan birini tanlab 30 talik testni boshlang!</p></div>';
      return;
    }

    container.innerHTML = history
      .slice(0, 9)
      .map((item) => {
        const dateStr = formatShortDate(item.timestamp);
        const mokPart = item.mokTotal ? ` • Mok: ${item.mokCorrect}/${item.mokTotal}` : '';
        return `
          <div class="history-card">
            <div class="history-card-top">
              <span class="history-title">${escapeHtml(item.title)}</span>
              <span class="history-grade">${escapeHtml(item.grade)} • ${item.certPoints} ball</span>
            </div>
            <div class="history-meta">
              <span><strong>${item.correct}/${item.total}</strong> (${item.percent}%)${mokPart}</span>
              <span>${dateStr}</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  /* ==================== Starting Tests (20 Test + 10 Mok = 30) ==================== */
  function startSubjectTest(subjectKey) {
    const bank = window.QUESTION_BANK && window.QUESTION_BANK[subjectKey];
    if (!bank) return;

    const testQuestions = (bank.test || []).map((q) => ({
      ...q,
      section: 'test',
      subjectKey,
      subjectTitle: bank.title
    }));

    const mokQuestions = (bank.mok || []).map((q) => ({
      ...q,
      section: 'mok',
      subjectKey,
      subjectTitle: bank.title
    }));

    const questions = [...testQuestions, ...mokQuestions];
    const timeLimitSec = (SUBJECT_META[subjectKey]?.minutes || 50) * 60;

    launchSession({
      title: `${bank.title} (20 Test + 10 Mok)`,
      subjectKey,
      mode: 'combined',
      questions,
      timeLimitSec
    });
  }

  function startMistakeRetry(missedQuestions, parentTitle) {
    const questions = missedQuestions.map((q) => ({
      ...q,
      section: 'test'
    }));

    launchSession({
      title: `Xatolar ustida ishlash — ${parentTitle}`,
      subjectKey: 'retry',
      mode: 'retry',
      questions,
      timeLimitSec: 0
    });
  }

  function launchSession({ title, subjectKey, mode, questions, timeLimitSec }) {
    stopTimer();

    state.session = {
      title,
      subjectKey,
      mode,
      isTimed: timeLimitSec > 0,
      questions,
      currentIndex: 0,
      answers: new Array(questions.length).fill(null),
      checked: new Array(questions.length).fill(false),
      coinAwarded: new Array(questions.length).fill(false),
      sessionCoinsEarned: 0,
      flagged: new Array(questions.length).fill(false),
      timeLimitSec,
      remainingSec: timeLimitSec,
      elapsedSec: 0,
      startedAt: Date.now()
    };

    $('difficulty-stage-pills').classList.toggle('hidden', mode === 'retry');

    showView('quiz');
    renderQuizQuestion();
    renderPalette();
    startTimer();
  }

  /* ==================== Timer ==================== */
  function startTimer() {
    updateTimerUI();
    state.timerInterval = setInterval(() => {
      const sess = state.session;
      if (!sess) return;
      sess.elapsedSec += 1;
      if (sess.isTimed) {
        sess.remainingSec = Math.max(0, sess.remainingSec - 1);
        updateTimerUI();
        if (sess.remainingSec === 0) {
          stopTimer();
          finishSession(true);
        }
      } else {
        updateTimerUI();
      }
    }, 1000);
  }

  function stopTimer() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
  }

  function updateTimerUI() {
    const sess = state.session;
    if (!sess) return;
    const displaySec = sess.isTimed ? sess.remainingSec : sess.elapsedSec;
    $('quiz-timer-display').textContent = formatDuration(displaySec);
    const pill = $('quiz-timer-pill');
    pill.classList.toggle('warning', sess.isTimed && sess.remainingSec <= 300);
  }

  /* ==================== Quiz Rendering & Interaction ==================== */
  function renderQuizQuestion() {
    const sess = state.session;
    if (!sess) return;

    const idx = sess.currentIndex;
    const q = sess.questions[idx];
    const total = sess.questions.length;
    const isMokPart = q.section === 'mok';

    $('quiz-subject-title').textContent = q.subjectTitle || sess.title;
    const modePill = $('quiz-mode-pill');
    if (sess.mode === 'retry') {
      modePill.textContent = 'Xatolarni takrorlash';
      modePill.classList.remove('is-mock');
    } else if (isMokPart) {
      modePill.textContent = 'MOK QISMI (21–30)';
      modePill.classList.add('is-mock');
    } else {
      modePill.textContent = 'Test qismi (1–20)';
      modePill.classList.remove('is-mock');
    }

    $('q-num-badge').textContent = `Savol ${idx + 1} / ${total}`;

    const secBadge = $('q-section-badge');
    secBadge.textContent = isMokPart ? 'Mok bloki' : 'Asosiy Test';
    secBadge.classList.toggle('is-mok', isMokPart);

    const diffBadge = $('q-diff-badge');
    diffBadge.textContent = DIFF_LABELS[q.difficulty] || q.difficulty;
    diffBadge.className = `q-diff-badge diff-${q.difficulty}`;

    $('q-topic-badge').textContent = q.topic;

    document.querySelectorAll('.stage-pill').forEach((pill) => {
      const targetStage = isMokPart ? 'mok' : q.difficulty;
      pill.classList.toggle('active', pill.dataset.stage === targetStage);
    });

    $('mok-notice-strip').classList.toggle('hidden', !isMokPart);

    const answeredCount = sess.answers.filter((a) => a !== null).length;
    $('quiz-progress-fill').style.width = `${Math.round((answeredCount / total) * 100)}%`;
    $('answered-counter').textContent = `${answeredCount} / ${total}`;

    const isFlagged = sess.flagged[idx];
    $('q-flag-btn').classList.toggle('flagged', isFlagged);
    $('q-flag-text').textContent = isFlagged ? 'Belgilangan' : 'Belgilash';

    const passageBox = $('q-passage-box');
    if (q.passage) {
      passageBox.classList.remove('hidden');
      $('q-passage-label').textContent = q.subjectKey === 'english' ? 'Reading Passage' : 'Matn';
      $('q-passage-body').innerHTML = q.passage;
    } else {
      passageBox.classList.add('hidden');
      $('q-passage-body').innerHTML = '';
    }

    $('q-text').innerHTML = q.question;

    const selectedOpt = sess.answers[idx];
    const isChecked = !isMokPart && sess.checked[idx];
    const optionsEl = $('options-list');
    optionsEl.innerHTML = q.options
      .map((optHtml, optIdx) => {
        let cls = 'option-btn';
        if (isChecked) {
          if (optIdx === q.correctIndex) cls += ' correct';
          else if (optIdx === selectedOpt) cls += ' wrong';
        } else if (optIdx === selectedOpt) {
          cls += ' selected';
        }

        const disabledAttr = isChecked ? 'disabled' : '';
        return `
          <button type="button" class="${cls}" data-opt-index="${optIdx}" ${disabledAttr}>
            <span class="option-key">${LETTERS[optIdx]}</span>
            <span class="option-content">${optHtml}</span>
          </button>
        `;
      })
      .join('');

    const checkBtn = $('check-answer-btn');
    const expBox = $('explanation-box');
    if (!isMokPart) {
      if (isChecked) {
        checkBtn.classList.add('hidden');
        const isCorrect = selectedOpt === q.correctIndex;
        expBox.classList.remove('hidden', 'is-correct', 'is-wrong');
        expBox.classList.add(isCorrect ? 'is-correct' : 'is-wrong');
        $('explanation-status-text').textContent = isCorrect
          ? 'To‘g‘ri javob! Barakalla!'
          : `Noto‘g‘ri. To‘g‘ri javob: ${LETTERS[q.correctIndex]}`;
        $('explanation-body').innerHTML = q.explanation;
      } else {
        expBox.classList.add('hidden');
        checkBtn.classList.toggle('hidden', selectedOpt === null);
      }
    } else {
      checkBtn.classList.add('hidden');
      expBox.classList.add('hidden');
    }

    $('prev-q-btn').disabled = idx === 0;
    $('next-q-btn').textContent = idx === total - 1 ? 'Yakunlash ✓' : 'Keyingi →';

    renderPalette();
  }

  function renderPalette() {
    const sess = state.session;
    if (!sess) return;
    const grid = $('palette-grid');

    const renderBtn = (q, idx) => {
      const classes = ['palette-btn'];
      if (q.section === 'mok') classes.push('is-mok');
      if (idx === sess.currentIndex) classes.push('current');
      else if (q.section !== 'mok' && sess.checked[idx]) {
        classes.push(sess.answers[idx] === q.correctIndex ? 'answered' : 'checked-wrong');
      } else if (sess.answers[idx] !== null) {
        classes.push('answered');
      }
      if (sess.flagged[idx]) classes.push('flagged');
      return `<button type="button" class="${classes.join(' ')}" data-jump-idx="${idx}">${idx + 1}</button>`;
    };

    if (sess.mode === 'combined') {
      const testBtns = sess.questions
        .map((q, idx) => (q.section === 'test' ? renderBtn(q, idx) : ''))
        .join('');
      const mokBtns = sess.questions
        .map((q, idx) => (q.section === 'mok' ? renderBtn(q, idx) : ''))
        .join('');

      grid.innerHTML =
        `<div class="palette-group-label">Asosiy Test (1–20)</div>${testBtns}` +
        `<div class="palette-group-label">Mok Imtihon bloki (21–30)</div>${mokBtns}`;
      return;
    }

    grid.innerHTML = sess.questions.map((q, idx) => renderBtn(q, idx)).join('');
  }

  function selectOption(optIdx) {
    const sess = state.session;
    if (!sess) return;
    const idx = sess.currentIndex;
    const q = sess.questions[idx];
    if (q.section !== 'mok' && sess.checked[idx]) return;
    sess.answers[idx] = optIdx;
    renderQuizQuestion();
  }

  function checkCurrentTestAnswer() {
    const sess = state.session;
    if (!sess) return;
    const idx = sess.currentIndex;
    const q = sess.questions[idx];
    if (q.section === 'mok' || sess.answers[idx] === null) return;
    sess.checked[idx] = true;
    if (sess.answers[idx] === q.correctIndex && !sess.coinAwarded[idx]) {
      sess.coinAwarded[idx] = true;
      sess.sessionCoinsEarned += COINS_PER_CORRECT;
      awardCoins(COINS_PER_CORRECT, `+${COINS_PER_CORRECT} Coin qo‘shildi!`);
    }
    renderQuizQuestion();
  }

  function toggleFlag() {
    const sess = state.session;
    if (!sess) return;
    const idx = sess.currentIndex;
    sess.flagged[idx] = !sess.flagged[idx];
    renderQuizQuestion();
  }

  function goToQuestion(idx) {
    const sess = state.session;
    if (!sess) return;
    if (idx < 0 || idx >= sess.questions.length) return;
    sess.currentIndex = idx;
    renderQuizQuestion();
  }

  function requestFinishQuiz() {
    const sess = state.session;
    if (!sess) return;
    const unanswered = sess.answers.filter((a) => a === null).length;

    const msg =
      unanswered > 0
        ? `Sizda hali <strong>${unanswered}</strong> ta javobsiz savol bor. Baribir testni yakunlab, natijani (Test + Mok) ko‘rasizmi?`
        : 'Barcha savollarga javob belgiladingiz. Testni yakunlab, natijani tekshirasizmi?';

    openConfirmModal('Testni yakunlash', msg, () => finishSession(false));
  }

  function requestExitQuiz() {
    openConfirmModal(
      'Testdan chiqish',
      'Agar hozir chiqsangiz, joriy test jarayoni saqlanmaydi. Bosh sahifaga qaytasizmi?',
      () => {
        stopTimer();
        state.session = null;
        showView('home');
      }
    );
  }

  /* ==================== Grading & Results ==================== */
  function finishSession(autoSubmitted) {
    const sess = state.session;
    if (!sess) return;
    stopTimer();

    let correctCount = 0;
    let earnedWeight = 0;
    let maxWeight = 0;

    const diffStats = {
      oson: { correct: 0, total: 0 },
      orta: { correct: 0, total: 0 },
      qiyin: { correct: 0, total: 0 }
    };

    const sectionStats = {
      test: { correct: 0, total: 0 },
      mok: { correct: 0, total: 0 }
    };

    const missedQuestions = [];
    let pendingCoins = 0;

    sess.questions.forEach((q, idx) => {
      const userAns = sess.answers[idx];
      const isCorrect = userAns === q.correctIndex;
      const weight = (DIFF_WEIGHTS[q.difficulty] || 1) * (q.section === 'mok' ? 1.15 : 1.0);
      maxWeight += weight;

      if (diffStats[q.difficulty]) {
        diffStats[q.difficulty].total += 1;
        if (isCorrect) diffStats[q.difficulty].correct += 1;
      }

      const secKey = q.section === 'mok' ? 'mok' : 'test';
      sectionStats[secKey].total += 1;
      if (isCorrect) sectionStats[secKey].correct += 1;

      if (isCorrect) {
        correctCount += 1;
        earnedWeight += weight;
        if (!sess.coinAwarded[idx]) {
          sess.coinAwarded[idx] = true;
          pendingCoins += COINS_PER_CORRECT;
          sess.sessionCoinsEarned += COINS_PER_CORRECT;
        }
      } else {
        missedQuestions.push(q);
      }
    });

    const total = sess.questions.length;
    const percent = Math.round((correctCount / total) * 100);
    const certPoints = maxWeight > 0 ? Number(((earnedWeight / maxWeight) * 75).toFixed(1)) : 0;
    const gradeInfo = getGradeInfo(certPoints);

    const resultObj = {
      id: `run-${Date.now()}`,
      title: sess.title,
      subjectKey: sess.subjectKey,
      mode: sess.mode,
      correct: correctCount,
      total,
      percent,
      certPoints,
      grade: gradeInfo.letter,
      gradeLabel: gradeInfo.label,
      gradeMessage: autoSubmitted
        ? `Ajratilgan vaqt tugadi. ${gradeInfo.message}`
        : gradeInfo.message,
      durationSec: sess.elapsedSec,
      coinsEarned: sess.sessionCoinsEarned,
      timestamp: Date.now(),
      questions: sess.questions,
      answers: [...sess.answers],
      flagged: [...sess.flagged],
      diffStats,
      sectionStats,
      missedQuestions
    };

    state.lastResult = resultObj;

    const user = getActiveUser();
    if (user && sess.subjectKey !== 'retry') {
      user.history = user.history || [];
      user.history.unshift({
        id: resultObj.id,
        title: resultObj.title,
        subjectKey: resultObj.subjectKey,
        mode: resultObj.mode,
        correct: resultObj.correct,
        total: resultObj.total,
        percent: resultObj.percent,
        certPoints: resultObj.certPoints,
        grade: resultObj.grade,
        mokCorrect: sectionStats.mok.correct,
        mokTotal: sectionStats.mok.total,
        durationSec: resultObj.durationSec,
        timestamp: resultObj.timestamp
      });
      if (user.history.length > 18) user.history = user.history.slice(0, 18);
      user.solvedCount = user.history.reduce((s, item) => s + item.correct, 0);
      const avgCert = user.history.reduce((s, item) => s + item.certPoints, 0) / user.history.length;
      user.avgGrade = getGradeInfo(avgCert).letter;
      renderDashboard();
    }

    if (pendingCoins > 0) {
      awardCoins(pendingCoins, `+${pendingCoins} Coin qo‘shildi!`);
    } else if (user) {
      persistActiveUserChanges(true);
    }

    state.session = null;
    renderResultsView(resultObj);
    showView('results');
  }

  function getGradeInfo(certPoints) {
    if (certPoints >= 70) {
      return {
        letter: 'A+',
        label: 'A+ (Oliy daraja)',
        message: 'Ajoyib! Siz Milliy Sertifikatning eng yuqori A+ darajasiga to‘liq tayyorsiz!'
      };
    }
    if (certPoints >= 65) {
      return {
        letter: 'A',
        label: 'A (A’lo daraja)',
        message: 'Zo‘r natija! Yana bir-ikkita murakkab savolni mustahkamlasangiz A+ naqd!'
      };
    }
    if (certPoints >= 60) {
      return {
        letter: 'B+',
        label: 'B+ (Yuqori daraja)',
        message: 'Yaxshi ko‘rsatkich! Xatolarni tahlil qilib chiqing, ertaga bundan ham baland ball olasiz.'
      };
    }
    if (certPoints >= 55) {
      return {
        letter: 'B',
        label: 'B (Yaxshi daraja)',
        message: 'Ishonchli natija! O‘rta va qiyin savollardagi izohlarni diqqat bilan o‘qing.'
      };
    }
    if (certPoints >= 50) {
      return {
        letter: 'C+',
        label: 'C+ (Sertifikat)',
        message: 'Sertifikat darajasi mavjud, ammo ballni ko‘tarish uchun xatolar ustida ishlang.'
      };
    }
    if (certPoints >= 46) {
      return {
        letter: 'C',
        label: 'C (Minimal daraja)',
        message: 'Minimal o‘tish chegarasidasiz. Tezkor qoidalarni takrorlab, xato savollarni qayta ishlang.'
      };
    }
    return {
      letter: 'D',
      label: 'Tayyorlanish kerak',
      message: 'Xavotir olmang! Hozir xatolarni ko‘rib chiqib, qayta ishlasangiz natija tez ko‘tariladi.'
    };
  }

  function renderResultsView(res) {
    const user = getActiveUser();
    const circumference = 2 * Math.PI * 58;
    const offset = circumference * (1 - res.percent / 100);
    const ringEl = $('result-ring-circle');
    ringEl.style.strokeDasharray = circumference.toFixed(2);
    ringEl.style.strokeDashoffset = circumference.toFixed(2);
    requestAnimationFrame(() => {
      ringEl.style.strokeDashoffset = offset.toFixed(2);
    });

    $('result-grade-letter').textContent = res.grade;
    $('result-percent-text').textContent = `${res.percent}%`;
    $('result-mode-tag').textContent = res.title;
    $('result-headline').textContent =
      res.percent >= 80 ? 'Ajoyib natija!' : res.percent >= 60 ? 'Yaxshi harakat!' : 'Xatolarni mustahkamlaymiz!';
    $('result-submessage').textContent = res.gradeMessage;

    $('result-raw-score').textContent = `${res.correct} / ${res.total}`;
    $('result-cert-score').textContent = `${res.certPoints} / 75`;
    $('result-coins-earned').textContent = `+${res.coinsEarned || 0} Coin`;
    $('result-time-spent').textContent = formatDuration(res.durationSec);
    $('result-level-label').textContent = res.gradeLabel;

    const splitGrid = $('section-split-grid');
    if (res.sectionStats.mok.total > 0) {
      splitGrid.classList.remove('hidden');
      $('bd-test-part').textContent = `${res.sectionStats.test.correct} / ${res.sectionStats.test.total}`;
      $('bd-mok-part').textContent = `${res.sectionStats.mok.correct} / ${res.sectionStats.mok.total}`;
    } else {
      splitGrid.classList.add('hidden');
    }

    updateBreakdownRow('easy', res.diffStats.oson);
    updateBreakdownRow('med', res.diffStats.orta);
    updateBreakdownRow('hard', res.diffStats.qiyin);

    $('cert-seal-grade').textContent = res.grade;
    $('cert-student-name').textContent = user ? user.fullName : 'Talaba';
    $('cert-exam-name').textContent = res.title;
    $('cert-points').textContent = res.certPoints.toFixed(1);
    $('cert-correct').textContent = `${res.correct}/${res.total}`;
    $('cert-date').textContent = formatShortDate(res.timestamp);

    const retryBtn = $('retry-mistakes-btn');
    if (res.missedQuestions.length > 0) {
      retryBtn.classList.remove('hidden');
      retryBtn.textContent = `Xatolarni qayta ishlash (${res.missedQuestions.length} ta)`;
    } else {
      retryBtn.classList.add('hidden');
    }

    document.querySelectorAll('#review-filters .filter-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.filter === 'all');
    });
    renderReviewList('all');
  }

  function updateBreakdownRow(prefix, stat) {
    const pct = stat.total > 0 ? Math.round((stat.correct / stat.total) * 100) : 0;
    $(`bd-${prefix}-val`).textContent = `${stat.correct} / ${stat.total} (${pct}%)`;
    $(`bd-${prefix}-bar`).style.width = `${pct}%`;
  }

  function renderReviewList(filter) {
    const res = state.lastResult;
    if (!res) return;

    const items = res.questions
      .map((q, idx) => ({
        q,
        idx,
        userAns: res.answers[idx],
        isFlagged: res.flagged[idx],
        isCorrect: res.answers[idx] === q.correctIndex
      }))
      .filter((item) => {
        if (filter === 'mok') return item.q.section === 'mok';
        if (filter === 'wrong') return !item.isCorrect;
        if (filter === 'correct') return item.isCorrect;
        if (filter === 'flagged') return item.isFlagged;
        return true;
      });

    const listEl = $('review-list');
    if (!items.length) {
      listEl.innerHTML = '<div class="empty-history"><p>Ushbu filtr bo‘yicha savollar topilmadi.</p></div>';
      return;
    }

    listEl.innerHTML = items
      .map(({ q, idx, userAns, isFlagged, isCorrect }) => {
        const statusClass = userAns === null ? 'is-skipped' : isCorrect ? 'is-correct' : 'is-wrong';
        const userAnsText =
          userAns !== null ? `${LETTERS[userAns]}) ${q.options[userAns]}` : 'Belgilanmagan';
        const correctAnsText = `${LETTERS[q.correctIndex]}) ${q.options[q.correctIndex]}`;
        const secBadge =
          q.section === 'mok'
            ? '<span class="q-section-badge is-mok">Mok (21–30)</span>'
            : '<span class="q-section-badge">Test (1–20)</span>';

        return `
          <div class="review-item ${statusClass}">
            <div class="review-item-head">
              <div class="question-badges">
                <span class="q-num-badge">#${idx + 1}</span>
                ${secBadge}
                <span class="q-diff-badge diff-${q.difficulty}">${DIFF_LABELS[q.difficulty]}</span>
                <span class="q-topic-badge">${escapeHtml(q.topic)}</span>
                ${isFlagged ? '<span class="q-diff-badge diff-orta">Belgilangan</span>' : ''}
              </div>
              <strong>${isCorrect ? '✓ To‘g‘ri' : userAns === null ? '• Javobsiz' : '✕ Xato'}</strong>
            </div>
            ${q.passage ? `<div class="q-passage"><div class="q-passage-body">${q.passage}</div></div>` : ''}
            <div class="review-q-text">${q.question}</div>
            <div class="review-answers">
              <div class="rev-ans-box ${isCorrect ? 'ans-ok' : 'ans-bad'}">
                <small>Sizning javobingiz</small>
                <span>${userAnsText}</span>
              </div>
              <div class="rev-ans-box ans-ok">
                <small>To‘g‘ri javob</small>
                <span>${correctAnsText}</span>
              </div>
            </div>
            <div class="rev-explanation">
              <strong>Izoh:</strong> ${q.explanation}
            </div>
          </div>
        `;
      })
      .join('');
  }

  /* ==================== Coin Shop & Real Leaderboard (O'rinlar) ==================== */
  function formatLeaderRowHtml(entry, rank) {
    const rankClass = rank <= 3 ? `rank-${rank}` : '';
    return `
      <div class="lb-row ${entry.isUser ? 'is-user' : ''}">
        <div class="lb-left">
          <span class="lb-rank ${rankClass}">${rank}</span>
          <div class="lb-user-info">
            <span class="lb-name">${escapeHtml(entry.name)}${entry.isUser ? ' (Siz)' : ''}</span>
            <span class="lb-meta">${formatNumber(entry.solved)} ta to‘g‘ri javob</span>
          </div>
        </div>
        <div class="lb-right">
          <span class="lb-coins">${formatNumber(entry.coins)} Coin</span>
          <span class="lb-grade">Daraja: ${escapeHtml(entry.grade)}</span>
        </div>
      </div>
    `;
  }

  function renderHomeLeaders() {
    const nameEl = $('spotlight-leader-name');
    const coinsEl = $('spotlight-leader-coins');
    const metaEl = $('spotlight-leader-meta');
    const listEl = $('home-leaders-list');
    if (!nameEl || !coinsEl || !metaEl || !listEl) return;

    const entries = buildLeaderboardEntries();
    if (!entries.length) {
      nameEl.textContent = 'Hozircha bo‘sh';
      coinsEl.textContent = '0 Coin';
      metaEl.textContent = 'Ro‘yxatdan o‘tib test ishlang';
      listEl.innerHTML =
        '<div class="lb-empty-note">Hali hech kim ro‘yxatdan o‘tmagan va Coin to‘plamagan.</div>';
      return;
    }

    const top = entries[0];
    nameEl.textContent = `${top.name}${top.isUser ? ' (Siz)' : ''}`;
    coinsEl.textContent = `${formatNumber(top.coins)} Coin`;
    metaEl.textContent = `${formatNumber(top.solved)} ta to‘g‘ri javob • Daraja: ${top.grade}`;

    const visible = entries.slice(0, 5);
    let rowsHtml = visible.map((entry, idx) => formatLeaderRowHtml(entry, idx + 1)).join('');
    const userIdx = entries.findIndex((e) => e.isUser);
    if (userIdx >= 5) {
      rowsHtml += formatLeaderRowHtml(entries[userIdx], userIdx + 1);
    }

    const extraHint =
      entries.length === 1
        ? '<div class="lb-empty-note">Boshqa o‘quvchilar ham ro‘yxatdan o‘tib test ishlashsa, barcha uchun shu ro‘yxatda ko‘rinadi!</div>'
        : '';

    listEl.innerHTML = rowsHtml + extraHint;
  }

  function buildLeaderboardEntries() {
    return [...state.users]
      .map((u) => ({
        id: u.id,
        name: u.fullName,
        coins: u.totalEarnedCoins || 0,
        solved: u.solvedCount || 0,
        grade: u.avgGrade || '--',
        createdAt: u.createdAt || 0,
        isUser: u.id === state.activeUserId
      }))
      .sort((a, b) => {
        if (b.coins !== a.coins) return b.coins - a.coins;
        if (b.solved !== a.solved) return b.solved - a.solved;
        return a.createdAt - b.createdAt;
      });
  }

  function renderCoinsView() {
    const shop = window.SHOP_DATA;
    if (!shop) return;

    const user = getActiveUser();
    const walletCoins = user ? user.walletCoins || 0 : 0;
    const totalEarnedCoins = user ? user.totalEarnedCoins || 0 : 0;
    const purchases = (user && user.purchases) || {};

    const entries = buildLeaderboardEntries();
    const userRankIndex = entries.findIndex((e) => e.isUser);
    const userRank = userRankIndex >= 0 ? userRankIndex + 1 : entries.length || 1;
    const ownedUniqueCount = shop.products.filter((p) => (purchases[p.id] || 0) > 0).length;

    $('coin-wallet-balance').textContent = formatNumber(walletCoins);
    $('coin-total-earned').textContent = formatNumber(totalEarnedCoins);
    $('coin-user-rank').textContent = entries.length ? `#${userRank}-o‘rin` : '--';
    $('coin-purchased-count').textContent = `${ownedUniqueCount} / ${shop.products.length}`;

    const ownedItems = shop.products.filter((p) => (purchases[p.id] || 0) > 0);
    const giftsPanel = $('my-gifts-panel');
    if (ownedItems.length > 0) {
      giftsPanel.classList.remove('hidden');
      const totalItemsQty = ownedItems.reduce((s, p) => s + (purchases[p.id] || 0), 0);
      $('my-gifts-badge').textContent = `${totalItemsQty} ta`;
      $('my-gifts-list').innerHTML = ownedItems
        .map(
          (p) => `
          <div class="gift-pill">
            <span>${escapeHtml(p.name)}</span>
            <span class="gift-pill-qty">×${purchases[p.id]}</span>
          </div>
        `
        )
        .join('');
    } else {
      giftsPanel.classList.add('hidden');
    }

    $('shop-products-grid').innerHTML = shop.products
      .map((p) => {
        const qty = purchases[p.id] || 0;
        const canBuy = walletCoins >= p.price;
        const pct = Math.min(100, Math.round((walletCoins / p.price) * 100));

        return `
          <article class="shop-card ${qty > 0 ? 'is-owned' : ''}">
            <div class="shop-media-box">
              ${qty > 0 ? `<span class="shop-owned-float">Olingan: ${qty} ta ✓</span>` : ''}
              <img class="shop-product-img" src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" loading="lazy" />
            </div>
            <div class="shop-info-body">
              <h3 class="shop-name">${escapeHtml(p.name)}</h3>
              <p class="shop-sub">${escapeHtml(p.subtitle)}</p>
            </div>
            <div class="shop-progress-track" title="To‘plash jarayoni: ${pct}%">
              <div class="shop-progress-fill" style="width: ${pct}%"></div>
            </div>
            <div class="shop-footer">
              <span class="shop-price-inline">${formatNumber(p.price)} coins</span>
              <button
                type="button"
                class="btn ${canBuy ? 'btn-gold' : 'btn-outline'} btn-sm"
                data-buy-product="${p.id}"
                ${canBuy ? '' : 'disabled'}
              >
                ${canBuy ? 'Sotib olish' : `${pct}%`}
              </button>
            </div>
          </article>
        `;
      })
      .join('');

    const lbEl = $('leaderboard-list');
    if (!entries.length) {
      lbEl.innerHTML =
        '<div class="lb-empty-note">Hali hech kim ro‘yxatdan o‘tmagan va Coin olmagan.</div>';
      return;
    }

    const rowsHtml = entries
      .map((entry, idx) => formatLeaderRowHtml(entry, idx + 1))
      .join('');

    const extraHint =
      entries.length === 1
        ? '<div class="lb-empty-note">Boshqa o‘quvchilar ham ro‘yxatdan o‘tib test ishlashsa, ular ham shu o‘rinlar jadvaliga qo‘shiladi!</div>'
        : '';

    lbEl.innerHTML = rowsHtml + extraHint;
  }

  function notifyPurchaseToTelegram(user, product) {
    if (
      typeof fetch !== 'function' ||
      !window.location ||
      !window.location.protocol ||
      !window.location.protocol.startsWith('http')
    ) {
      return;
    }

    const tg = window.Telegram && window.Telegram.WebApp;
    const tgUser = tg && tg.initDataUnsafe && tg.initDataUnsafe.user ? tg.initDataUnsafe.user : null;

    fetch('/api/notify-purchase', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        buyerName: user.fullName || 'Talaba',
        productName: product.name,
        price: product.price,
        walletAfter: user.walletCoins || 0,
        totalCoins: user.totalEarnedCoins || 0,
        telegramUser: tgUser
          ? {
              id: tgUser.id,
              first_name: tgUser.first_name || '',
              username: tgUser.username || ''
            }
          : null
      })
    }).catch(() => {});
  }

  function requestBuyProduct(productId) {
    const user = getActiveUser();
    const shop = window.SHOP_DATA;
    const product = shop && shop.products.find((p) => p.id === productId);
    if (!user || !product) return;

    const walletCoins = user.walletCoins || 0;
    if (walletCoins < product.price) {
      showToast(`Yana ${formatNumber(product.price - walletCoins)} Coin kerak!`);
      return;
    }

    openConfirmModal(
      'Sovg‘a sotib olish',
      `<strong>${escapeHtml(product.name)}</strong> mahsulotini <strong>${formatNumber(product.price)} Coin</strong> evaziga xarid qilasizmi?`,
      () => {
        if ((user.walletCoins || 0) < product.price) return;
        user.walletCoins -= product.price;
        user.purchases = user.purchases || {};
        user.purchases[product.id] = (user.purchases[product.id] || 0) + 1;
        persistActiveUserChanges(true);
        notifyPurchaseToTelegram(user, product);
        renderCoinHeaderUI();
        renderCoinsView();
        showToast(`Tabriklaymiz! ${product.name} sotib olindi!`);
      }
    );
  }

  /* ==================== Modals ==================== */
  function openCheatsheetModal(tabKey = 'math') {
    $('modal-cheatsheet').classList.remove('hidden');
    renderCheatsheetTab(tabKey);
  }

  function renderCheatsheetTab(tabKey) {
    document.querySelectorAll('.cs-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.cs === tabKey);
    });
    const cards = (window.CHEATSHEET_DATA && window.CHEATSHEET_DATA[tabKey]) || [];
    $('cheatsheet-body').innerHTML = `
      <div class="cs-grid">
        ${cards
          .map(
            (card) => `
          <div class="cs-card">
            <h4>${escapeHtml(card.title)}</h4>
            <ul>
              ${card.items.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}
            </ul>
          </div>
        `
          )
          .join('')}
      </div>
    `;
  }

  function openProfileModal() {
    const user = getActiveUser();
    $('student-first-input').value = user ? user.firstName : '';
    $('student-last-input').value = user ? user.lastName : '';
    $('modal-profile').classList.remove('hidden');
    setTimeout(() => $('student-first-input').focus(), 40);
  }

  function openConfirmModal(title, htmlMessage, onConfirm) {
    $('confirm-title').textContent = title;
    $('confirm-message').innerHTML = htmlMessage;
    state.confirmCallback = onConfirm;
    $('modal-confirm').classList.remove('hidden');
  }

  function openPinModalForUser(id, firstName, lastName) {
    state.pendingVipLogin = { id, firstName, lastName };
    $('vip-pin-input').value = '';
    $('vip-pin-error').textContent = '';
    $('vip-pin-error').classList.add('hidden');
    $('vip-pin-submit-btn').disabled = false;
    $('vip-pin-submit-btn').textContent = 'Tasdiqlash';
    $('modal-pin').classList.remove('hidden');
    setTimeout(() => $('vip-pin-input').focus(), 40);
  }

  function closeAllModals() {
    $('modal-cheatsheet').classList.add('hidden');
    $('modal-profile').classList.add('hidden');
    $('modal-confirm').classList.add('hidden');
    $('modal-pin').classList.add('hidden');
  }

  /* ==================== Event Bindings ==================== */
  function bindEvents() {
    // Pre-entry Registration Form
    $('onboarding-form').addEventListener('submit', (e) => {
      e.preventDefault();
      registerOrLogin($('reg-first-name').value, $('reg-last-name').value);
    });

    $('reg-existing-accounts').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-login-id]');
      if (!btn) return;
      const user = state.users.find((u) => u.id === btn.dataset.loginId);
      if (!user) return;
      if (PROTECTED_ACCOUNT_IDS.has(user.id) && !isVipUnlockedLocal(user.id)) {
        openPinModalForUser(user.id, user.firstName || 'Mahmud', user.lastName || 'Isanboyev');
        return;
      }
      markLocalOwned(user.id);
      state.activeUserId = user.id;
      saveUsersLocal();
      enterMainSite(user, true);
    });

    $('close-pin-btn').addEventListener('click', () => {
      state.pendingVipLogin = null;
      closeAllModals();
    });

    $('vip-pin-cancel-btn').addEventListener('click', () => {
      state.pendingVipLogin = null;
      closeAllModals();
    });

    $('vip-pin-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const pending = state.pendingVipLogin;
      if (!pending) return;

      const pin = $('vip-pin-input').value.trim();
      const errEl = $('vip-pin-error');
      const submitBtn = $('vip-pin-submit-btn');

      if (!pin) {
        errEl.textContent = 'Iltimos, maxfiy PIN-kodni kiriting.';
        errEl.classList.remove('hidden');
        return;
      }

      if (!canUseServerApi()) {
        errEl.textContent = 'PIN-kodni tekshirish uchun server (http/https) ulanishi zarur.';
        errEl.classList.remove('hidden');
        return;
      }

      errEl.classList.add('hidden');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Tekshirilmoqda...';

      fetch('/api/vip-unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: pending.id, pin })
      })
        .then(async (res) => ({ ok: res.ok, data: await res.json().catch(() => ({})) }))
        .then(({ ok, data }) => {
          if (!ok || !data || !data.ok) {
            errEl.textContent = (data && data.error) || 'Noto‘g‘ri PIN-kod! Qayta urinib ko‘ring.';
            errEl.classList.remove('hidden');
            $('vip-pin-input').focus();
            return;
          }

          markVipUnlockedLocal(pending.id);
          state.pendingVipLogin = null;
          closeAllModals();
          finalizeUserEntry(
            pending.id,
            pending.firstName,
            pending.lastName,
            Number(data.coins) || 0,
            false
          );
          const active = getActiveUser();
          showToast(
            `Hisob tasdiqlandi! ${formatNumber(active ? active.walletCoins : data.coins)} Coin tayyor!`
          );
        })
        .catch(() => {
          errEl.textContent = 'Server bilan bog‘lanib bo‘lmadi. Qayta urinib ko‘ring.';
          errEl.classList.remove('hidden');
        })
        .finally(() => {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Tasdiqlash';
        });
    });

    $('refresh-leaders-btn').addEventListener('click', () => {
      syncUsersWithServer(state.localOwnedIds.size > 0, true);
      renderHomeLeaders();
    });

    $('open-coins-from-home-btn').addEventListener('click', () => {
      if (!getActiveUser()) return;
      const goCoins = () => {
        setActiveNav('coins');
        syncUsersWithServer(false);
        renderCoinsView();
        showView('coins');
      };
      if (state.session) {
        openConfirmModal(
          'Testdan chiqish',
          'Joriy testdan chiqib, Coin do‘koniga o‘tasizmi?',
          () => {
            stopTimer();
            state.session = null;
            goCoins();
          }
        );
      } else {
        goCoins();
      }
    });

    $('theme-toggle-btn').addEventListener('click', () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    });

    $('nav-home-brand').addEventListener('click', () => {
      if (!getActiveUser()) return;
      if (state.session) {
        requestExitQuiz();
      } else {
        syncUsersWithServer(false);
        renderHomeLeaders();
        showView('home');
      }
    });

    document.querySelectorAll('.nav-link[data-nav], .mob-nav-btn[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!getActiveUser()) return;
        const target = btn.dataset.nav;
        const navigateTarget = () => {
          setActiveNav(target);
          if (target === 'coins') {
            syncUsersWithServer(false);
            renderCoinsView();
            showView('coins');
            return;
          }
          syncUsersWithServer(false);
          renderHomeLeaders();
          showView('home');
          if (target === 'subjects') {
            $('subjects-section').scrollIntoView({ behavior: 'smooth' });
          }
        };

        if (state.session) {
          openConfirmModal(
            'Testdan chiqish',
            'Joriy testdan chiqib, boshqa bo‘limga o‘tasizmi?',
            () => {
              stopTimer();
              state.session = null;
              navigateTarget();
            }
          );
        } else {
          navigateTarget();
        }
      });
    });

    $('nav-coin-chip').addEventListener('click', () => {
      if (!getActiveUser()) return;
      const openCoinsPage = () => {
        setActiveNav('coins');
        syncUsersWithServer(false);
        renderCoinsView();
        showView('coins');
      };

      if (state.session) {
        openConfirmModal(
          'Testdan chiqish',
          'Coin Do‘koni va O‘rinlarga o‘tish uchun joriy testdan chiqasizmi?',
          () => {
            stopTimer();
            state.session = null;
            openCoinsPage();
          }
        );
      } else {
        openCoinsPage();
      }
    });

    $('coins-go-home-btn').addEventListener('click', () => {
      setActiveNav('home');
      showView('home');
    });

    $('coins-go-tests-btn').addEventListener('click', () => {
      setActiveNav('subjects');
      showView('home');
      $('subjects-section').scrollIntoView({ behavior: 'smooth' });
    });

    $('shop-products-grid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-buy-product]');
      if (!btn || btn.disabled) return;
      requestBuyProduct(btn.dataset.buyProduct);
    });

    $('hero-scroll-subjects').addEventListener('click', () => {
      $('subjects-section').scrollIntoView({ behavior: 'smooth' });
    });
    $('hero-open-rules').addEventListener('click', () => openCheatsheetModal('math'));

    document.querySelectorAll('[data-start-test]').forEach((btn) => {
      btn.addEventListener('click', () => {
        startSubjectTest(btn.dataset.startTest);
      });
    });

    $('clear-history-btn').addEventListener('click', () => {
      const user = getActiveUser();
      if (!user || !user.history || !user.history.length) return;
      openConfirmModal('Tarixni tozalash', 'Shaxsiy natijalar tarixini o‘chirasizmi?', () => {
        user.history = [];
        persistActiveUserChanges(true);
        renderDashboard();
      });
    });

    $('quiz-exit-btn').addEventListener('click', requestExitQuiz);
    $('quiz-finish-top-btn').addEventListener('click', requestFinishQuiz);
    $('quiz-finish-side-btn').addEventListener('click', requestFinishQuiz);
    $('q-flag-btn').addEventListener('click', toggleFlag);
    $('check-answer-btn').addEventListener('click', checkCurrentTestAnswer);

    $('prev-q-btn').addEventListener('click', () => {
      if (state.session) goToQuestion(state.session.currentIndex - 1);
    });

    $('next-q-btn').addEventListener('click', () => {
      if (!state.session) return;
      if (state.session.currentIndex === state.session.questions.length - 1) {
        requestFinishQuiz();
      } else {
        goToQuestion(state.session.currentIndex + 1);
      }
    });

    $('options-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-opt-index]');
      if (!btn || btn.disabled) return;
      selectOption(Number(btn.dataset.optIndex));
    });

    $('palette-grid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-jump-idx]');
      if (!btn) return;
      goToQuestion(Number(btn.dataset.jumpIdx));
    });

    $('back-home-results-btn').addEventListener('click', () => showView('home'));
    $('print-cert-btn').addEventListener('click', () => window.print());
    $('retake-test-btn').addEventListener('click', () => {
      const res = state.lastResult;
      if (!res) return;
      if (res.subjectKey === 'retry') startMistakeRetry(res.questions, 'Takrorlash');
      else startSubjectTest(res.subjectKey);
    });

    $('retry-mistakes-btn').addEventListener('click', () => {
      const res = state.lastResult;
      if (!res || !res.missedQuestions.length) return;
      startMistakeRetry(res.missedQuestions, res.title);
    });

    $('review-filters').addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-chip');
      if (!btn) return;
      document.querySelectorAll('#review-filters .filter-chip').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderReviewList(btn.dataset.filter);
    });

    $('open-cheatsheet-btn').addEventListener('click', () => openCheatsheetModal('math'));
    $('mobile-cheatsheet-btn').addEventListener('click', () => openCheatsheetModal('math'));
    $('open-cheatsheet-inline').addEventListener('click', () => openCheatsheetModal('math'));
    $('close-cheatsheet-btn').addEventListener('click', closeAllModals);
    document.querySelectorAll('.cs-tab').forEach((tab) => {
      tab.addEventListener('click', () => renderCheatsheetTab(tab.dataset.cs));
    });

    $('open-profile-btn').addEventListener('click', openProfileModal);
    $('close-profile-btn').addEventListener('click', closeAllModals);
    $('cancel-profile-btn').addEventListener('click', closeAllModals);
    $('logout-switch-btn').addEventListener('click', () => {
      if (state.session) {
        openConfirmModal(
          'Hisobdan chiqish',
          'Joriy test to‘xtatiladi va boshqa hisobga kirish oynasiga qaytasiz. Davom etasizmi?',
          logoutToOnboarding
        );
      } else {
        logoutToOnboarding();
      }
    });

    $('profile-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const user = getActiveUser();
      if (!user) return;
      const first = $('student-first-input').value.trim();
      const last = $('student-last-input').value.trim();
      if (first.length < 2 || last.length < 2) return;

      user.firstName = first;
      user.lastName = last;
      user.fullName = `${first} ${last}`;
      persistActiveUserChanges(true);

      renderProfileUI();
      renderDashboard();
      if (state.lastResult) {
        $('cert-student-name').textContent = user.fullName;
      }
      if (views.coins.classList.contains('active')) {
        renderCoinsView();
      }
      closeAllModals();
    });

    $('close-confirm-btn').addEventListener('click', closeAllModals);
    $('confirm-cancel-btn').addEventListener('click', closeAllModals);
    $('confirm-ok-btn').addEventListener('click', () => {
      const cb = state.confirmCallback;
      state.confirmCallback = null;
      closeAllModals();
      if (typeof cb === 'function') cb();
    });

    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeAllModals();
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeAllModals();
        return;
      }
      if (!views.quiz.classList.contains('active') || !state.session) return;
      const anyModalOpen = document.querySelectorAll('.modal-backdrop:not(.hidden)').length > 0;
      if (anyModalOpen) return;
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;

      const key = e.key.toLowerCase();
      if (['1', '2', '3', '4'].includes(key)) {
        selectOption(Number(key) - 1);
      } else if (['a', 'b', 'c', 'd'].includes(key)) {
        selectOption(['a', 'b', 'c', 'd'].indexOf(key));
      } else if (e.key === 'ArrowLeft') {
        goToQuestion(state.session.currentIndex - 1);
      } else if (e.key === 'ArrowRight') {
        if (state.session.currentIndex < state.session.questions.length - 1) {
          goToQuestion(state.session.currentIndex + 1);
        }
      } else if (key === 'f') {
        toggleFlag();
      } else if (e.key === 'Enter') {
        const idx = state.session.currentIndex;
        const q = state.session.questions[idx];
        if (q.section !== 'mok' && state.session.answers[idx] !== null && !state.session.checked[idx]) {
          checkCurrentTestAnswer();
        }
      }
    });
  }

  /* ==================== Utilities ==================== */
  function formatDuration(totalSeconds) {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function formatNumber(num) {
    return String(Math.floor(Number(num) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }

  function formatShortDate(ts) {
    const d = new Date(ts);
    const day = String(d.getDate()).padStart(2, '0');
    const mon = String(d.getMonth() + 1).padStart(2, '0');
    const yr = d.getFullYear();
    return `${day}.${mon}.${yr}`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  document.addEventListener('DOMContentLoaded', init);
})();
