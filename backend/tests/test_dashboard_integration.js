const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const backendRoot = path.resolve(__dirname, '..');
const rootDir = path.resolve(backendRoot, '..');
require(path.join(backendRoot, 'node_modules/dotenv')).config({
  path: path.join(backendRoot, '.env'),
});
const { pool } = require(path.join(backendRoot, 'config/db'));

const uiCode = fs.readFileSync(path.join(rootDir, 'frontend/js/ui.js'), 'utf8');
const apiCode = fs.readFileSync(path.join(rootDir, 'frontend/js/api.js'), 'utf8');
const authGuardCode = fs.readFileSync(path.join(rootDir, 'frontend/js/auth-guard.js'), 'utf8');
const dashboardCode = fs.readFileSync(path.join(rootDir, 'frontend/js/dashboard.js'), 'utf8');

const TEST_PORT = 5073;
const BASE_URL = `http://localhost:${TEST_PORT}`;
const USER_A_EMAIL = 'temp.dashboard.a@example.com';
const USER_B_EMAIL = 'temp.dashboard.b@example.com';
const JOURNEY_UPLOADS_DIR = path.join(backendRoot, 'uploads', 'journeys');
const MEMORY_UPLOADS_DIR = path.join(backendRoot, 'uploads', 'memories');

function createClassList(initial = []) {
  const set = new Set(initial);
  return {
    add(...cls) {
      cls.forEach((c) => set.add(c));
    },
    remove(...cls) {
      cls.forEach((c) => set.delete(c));
    },
    contains(c) {
      return set.has(c);
    },
    toggle(c, force) {
      if (force === undefined) {
        if (set.has(c)) {
          set.delete(c);
          return false;
        }
        set.add(c);
        return true;
      }
      if (force) set.add(c);
      else set.delete(c);
      return Boolean(force);
    },
  };
}

function matchesSelector(el, sel) {
  if (!el || !sel) return false;
  const s = sel.trim();
  if (s.startsWith('.')) return Boolean(el.classList && el.classList.contains(s.slice(1)));
  if (s.startsWith('#')) return el.id === s.slice(1);
  const attrMatch = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(s);
  if (attrMatch) {
    const val = el.getAttribute ? el.getAttribute(attrMatch[1]) : null;
    if (attrMatch[2] !== undefined) return val === attrMatch[2];
    return val !== null;
  }
  return (el.tagName || '').toLowerCase() === s.toLowerCase();
}

function createEl(id, extra = {}) {
  const listeners = new Map();
  const attrs = new Map(Object.entries(extra.attrs || {}));
  const children = [];
  const onBubble = extra.onBubble || null;
  const el = {
    tagName: (extra.tagName || 'DIV').toUpperCase(),
    id: extra.id || String(id || ''),
    value: extra.value || '',
    type: extra.type || 'text',
    src: extra.src || '',
    alt: extra.alt || '',
    href: extra.href || '',
    title: '',
    loading: '',
    disabled: false,
    textContent: extra.textContent || '',
    _innerHTML: '',
    hidden: Boolean(extra.hidden),
    classList: createClassList(extra.classes || []),
    _className: extra.className || '',
    style: {},
    onerror: null,
    children,
    get firstChild() {
      return children[0] || null;
    },
    get innerHTML() {
      return this._innerHTML;
    },
    set innerHTML(v) {
      this._innerHTML = String(v);
      if (v === '') children.length = 0;
    },
    get className() {
      return this._className;
    },
    set className(val) {
      this._className = String(val);
      this.classList = createClassList(this._className.split(/\s+/).filter(Boolean));
    },
    addEventListener(t, fn) {
      if (!listeners.has(t)) listeners.set(t, []);
      listeners.get(t).push(fn);
    },
    async dispatchEvent(event) {
      const ev = Object.assign({ target: el, preventDefault() {}, stopPropagation() {} }, event);
      const list = listeners.get(ev.type) || [];
      for (const fn of list) await fn(ev);
      if (typeof onBubble === 'function') {
        await onBubble(ev);
      }
    },
    click() {
      return this.dispatchEvent({ type: 'click' });
    },
    closest(sel) {
      return matchesSelector(el, sel) ? el : null;
    },
    focus() {
      el.focused = true;
    },
    contains(other) {
      if (other === el) return true;
      return children.some((c) => c === other || (c.contains && c.contains(other)));
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    removeAttribute(k) {
      attrs.delete(k);
      if (k === 'src') this.src = '';
    },
    appendChild(child) {
      if (child && child.isFragment) {
        children.push(...child.children);
        child.children.length = 0;
      } else {
        children.push(child);
      }
      return child;
    },
    append(...nodes) {
      for (const n of nodes) el.appendChild(n);
    },
    querySelector(sel) {
      for (const ch of children) {
        if (matchesSelector(ch, sel)) return ch;
        const nested = ch.querySelector ? ch.querySelector(sel) : null;
        if (nested) return nested;
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children || []) {
          if (matchesSelector(ch, sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(el);
      return out;
    },
  };
  return el;
}

function createCookieFetch(cookieJar, customFetchInterceptor) {
  return async function mockedFetch(url, options = {}) {
    const targetUrl = String(url).replace('http://localhost:5000', BASE_URL);
    if (typeof customFetchInterceptor === 'function') {
      const intercepted = await customFetchInterceptor(targetUrl, options);
      if (intercepted) return intercepted;
    }

    const headers = Object.assign({}, options.headers || {});
    if (cookieJar.size > 0) {
      headers.Cookie = Array.from(cookieJar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    }
    const res = await fetch(targetUrl, Object.assign({}, options, { headers }));
    const setCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : res.headers.get('set-cookie')
          ? [res.headers.get('set-cookie')]
          : [];
    for (const sc of setCookies) {
      const first = sc.split(';')[0];
      const eq = first.indexOf('=');
      if (eq > 0) {
        const k = first.slice(0, eq).trim();
        const v = first.slice(eq + 1).trim();
        if (!v || /Expires=Thu, 01 Jan 1970/i.test(sc) || /Max-Age=0/i.test(sc)) {
          cookieJar.delete(k);
        } else {
          cookieJar.set(k, v);
        }
      }
    }
    return res;
  };
}

function buildDashboardHarness({ cookieJar = new Map(), customFetchInterceptor = null }) {
  const docListeners = new Map();
  const dispatchDocEvent = async (ev) => {
    const list = docListeners.get(ev.type) || [];
    for (const fn of list) await fn(ev);
  };
  const elements = new Map();
  const bodyEl = createEl('body', { tagName: 'BODY' });
  const docEl = createEl('html', { tagName: 'HTML' });

  const registerEl = (id, opts = {}) => {
    const el = createEl(id, Object.assign({ onBubble: dispatchDocEvent }, opts));
    elements.set(id, el);
    return el;
  };

  registerEl('dashboard-auth-gate');
  registerEl('dashboard-auth-loading');
  registerEl('dashboard-auth-error', { hidden: true });
  registerEl('dashboard-auth-error-message');
  registerEl('dashboard-retry-auth-btn', { tagName: 'BUTTON' });
  registerEl('dashboard-shell', { hidden: true });

  registerEl('header-user-badge');
  registerEl('sidebar-user-card');
  registerEl('sidebar-user-avatar');
  registerEl('sidebar-user-avatar-img', { tagName: 'IMG', hidden: true });
  registerEl('sidebar-user-initials');
  registerEl('sidebar-user-name');
  registerEl('sidebar-user-email');

  const logoutModal = registerEl('logout-preview-modal', { hidden: true });
  registerEl('logout-error-banner', { hidden: true });
  registerEl('confirm-logout-btn', { tagName: 'BUTTON' });
  const logoutTriggerBtn = createEl('logout-trigger-btn', {
    tagName: 'BUTTON',
    attrs: { 'data-modal-open': 'logout-preview-modal' },
    onBubble: dispatchDocEvent,
  });
  bodyEl.appendChild(logoutTriggerBtn);
  bodyEl.appendChild(logoutModal);

  const navPanel = createEl('nav-panel', { attrs: { 'data-nav-panel': '' } });
  const navToggle = createEl('nav-toggle', {
    tagName: 'BUTTON',
    attrs: { 'data-nav-toggle': '', 'aria-expanded': 'false' },
  });
  bodyEl.append(navToggle, navPanel);

  const initiallyHiddenIds = [
    'dashboard-data-error',
    'dashboard-data-body',
    'dashboard-empty-onboarding',
    'recent-journeys-section',
    'recent-memories-section',
    'dashboard-no-memories-invite',
    'revisit-section',
    'revisit-feedback-banner',
    'revisit-photo-placeholder',
  ];

  const dashboardIds = [
    'welcome-heading',
    'welcome-subtitle',
    'welcome-create-journey-btn',
    'welcome-secondary-btn',
    'dashboard-data-loading',
    'dashboard-data-error',
    'dashboard-data-error-message',
    'dashboard-retry-data-btn',
    'dashboard-data-body',
    'dashboard-stats-section',
    'stat-journeys-count',
    'stat-journeys-caption',
    'stat-memories-count',
    'stat-memories-caption',
    'stat-photos-count',
    'stat-photos-caption',
    'stat-favourites-count',
    'stat-favourites-caption',
    'dashboard-empty-onboarding',
    'recent-journeys-section',
    'dashboard-journeys-grid',
    'recent-memories-section',
    'dashboard-memories-grid',
    'dashboard-no-memories-invite',
    'invite-add-memory-link',
    'revisit-section',
    'revisit-feedback-banner',
    'revisit-photo',
    'revisit-photo-placeholder',
    'revisit-placeholder-title',
    'revisit-caption',
    'revisit-location',
    'revisit-date',
    'revisit-journey-badge',
    'revisit-title',
    'revisit-story',
    'revisit-story-link',
    'revisit-fav-btn',
  ];

  for (const id of dashboardIds) {
    const tag =
      id === 'revisit-photo'
        ? 'IMG'
        : id.endsWith('-btn')
          ? id.startsWith('welcome-')
            ? 'A'
            : 'BUTTON'
          : id.endsWith('-link')
            ? 'A'
            : 'DIV';
    registerEl(id, {
      tagName: tag,
      classes: initiallyHiddenIds.includes(id) ? ['is-hidden'] : [],
      hidden: id === 'revisit-photo',
      href: id === 'welcome-create-journey-btn' ? 'create-journey.html' : '',
    });
  }

  let hrefValue = 'http://localhost:5500/pages/dashboard.html';
  const locationObj = {
    origin: 'http://localhost:5500',
    hostname: 'localhost',
    pathname: '/pages/dashboard.html',
    search: '',
    get href() {
      return hrefValue;
    },
    set href(v) {
      hrefValue = String(v);
      windowObj.redirects.push(hrefValue);
    },
  };

  const documentObj = {
    title: 'Personal Dashboard — Postcards & Pages',
    readyState: 'complete',
    documentElement: docEl,
    body: bodyEl,
    getElementById(id) {
      return elements.get(id) || null;
    },
    querySelector(sel) {
      for (const el of elements.values()) {
        if (matchesSelector(el, sel)) return el;
      }
      return bodyEl.querySelector(sel);
    },
    querySelectorAll(sel) {
      const seen = new Set();
      const out = [];
      for (const el of elements.values()) {
        if (matchesSelector(el, sel) && !seen.has(el)) {
          seen.add(el);
          out.push(el);
        }
      }
      for (const el of bodyEl.querySelectorAll(sel)) {
        if (!seen.has(el)) {
          seen.add(el);
          out.push(el);
        }
      }
      return out;
    },
    createElement(tag) {
      return createEl(tag, { tagName: tag });
    },
    createDocumentFragment() {
      return {
        isFragment: true,
        children: [],
        appendChild(c) {
          this.children.push(c);
          return c;
        },
      };
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  };

  const mockedFetch = createCookieFetch(cookieJar, customFetchInterceptor);
  const windowObj = {
    location: locationObj,
    document: documentObj,
    redirects: [],
    matchMedia: () => ({ matches: true }),
    URL: {
      createObjectURL: () => 'blob:mock-dashboard-url',
      revokeObjectURL: () => {},
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  };

  const context = vm.createContext({
    window: windowObj,
    document: documentObj,
    fetch: mockedFetch,
    FormData,
    URLSearchParams,
    URL,
    Headers,
    console,
    setTimeout,
    clearTimeout,
  });

  vm.runInContext(uiCode, context);
  vm.runInContext(apiCode, context);
  vm.runInContext(authGuardCode, context);

  return {
    window: windowObj,
    elements,
    logoutTriggerBtn,
    async bootPage() {
      vm.runInContext(dashboardCode, context);
      await flushMicrotasks(25);
    },
  };
}

async function flushMicrotasks(rounds = 20) {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function waitForServerHealth(port) {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`http://localhost:${port}/api/health/db`);
      if (res.ok) {
        const d = await res.json();
        if (d.database === 'connected') return;
      }
    } catch (_e) {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for server on port ${port}`);
}

async function registerUser(email, name) {
  const jar = new Map();
  const f = createCookieFetch(jar);
  const res = await f(`${BASE_URL}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5500' },
    body: JSON.stringify({
      fullName: name,
      email,
      password: 'Password123!',
      confirmPassword: 'Password123!',
      terms: true,
    }),
  });
  const data = await res.json();
  assert.equal(res.status, 201);
  await pool.execute(
    'UPDATE users SET email_verified = 1, email_verified_at = UTC_TIMESTAMP(), verification_token_hash = NULL, verification_token_expires_at = NULL WHERE id = ?',
    [data.user.id]
  );
  const loginRes = await f(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5500' },
    body: JSON.stringify({ email, password: 'Password123!' }),
  });
  assert.equal(loginRes.status, 200);
  return { jar, userId: data.user.id, fetchWithAuth: f };
}

function makeFakeImageFile(name, mimeType, sizeBytes = 320) {
  const buf = Buffer.alloc(sizeBytes, 0x22);
  if (mimeType === 'image/jpeg') {
    buf[0] = 0xff;
    buf[1] = 0xd8;
  } else if (mimeType === 'image/png') {
    buf[0] = 0x89;
    buf[1] = 0x50;
    buf[2] = 0x4e;
    buf[3] = 0x47;
  }
  return new File([buf], name, { type: mimeType });
}

async function cleanupTestData() {
  await pool.execute('DELETE FROM users WHERE email IN (?, ?)', [USER_A_EMAIL, USER_B_EMAIL]);
}

function collectTextRecursive(node) {
  if (!node) return '';
  let text = String(node.textContent || '');
  for (const ch of node.children || []) {
    const childText = collectTextRecursive(ch);
    if (childText) text += ` ${childText}`;
  }
  return text.trim();
}

async function main() {
  const [preJourneyRows] = await pool.query('SELECT COUNT(*) AS cnt FROM journeys');
  const [preMemoryRows] = await pool.query('SELECT COUNT(*) AS cnt FROM memories');
  const preExistingJourneyCount = Number(preJourneyRows[0].cnt);
  const preExistingMemoryCount = Number(preMemoryRows[0].cnt);
  const preExistingJourneyFiles = fs.existsSync(JOURNEY_UPLOADS_DIR)
    ? new Set(fs.readdirSync(JOURNEY_UPLOADS_DIR))
    : new Set();
  const preExistingMemoryFiles = fs.existsSync(MEMORY_UPLOADS_DIR)
    ? new Set(fs.readdirSync(MEMORY_UPLOADS_DIR))
    : new Set();

  await cleanupTestData();

  const serverProc = spawn('node', ['server.js'], {
    cwd: backendRoot,
    env: Object.assign({}, process.env, {
      PORT: String(TEST_PORT),
      NODE_ENV: 'test',
      EMAIL_TEST_TRANSPORT: 'json',
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const extraDiskFilesToCleanup = new Set();
  let passCount = 0;
  const pass = (msg) => {
    passCount += 1;
    console.log(`PASS [${passCount}]: ${msg}`);
  };

  try {
    await waitForServerHealth(TEST_PORT);

    const userA = await registerUser(USER_A_EMAIL, 'Dashboard Tester A');
    const userB = await registerUser(USER_B_EMAIL, 'Dashboard Tester B');

    await pool.execute('UPDATE users SET bio = ? WHERE id = ?', [
      'Collecting quiet train windows and coastal mornings.',
      userA.userId,
    ]);

    // 1. Unauthenticated access rejected and redirected to login.html
    {
      const r1 = await fetch(`${BASE_URL}/api/auth/me`);
      const r2 = await fetch(`${BASE_URL}/api/journeys`);
      const r3 = await fetch(`${BASE_URL}/api/memories`);
      assert.equal(r1.status, 401);
      assert.equal(r2.status, 401);
      assert.equal(r3.status, 401);

      const hAnon = buildDashboardHarness({ cookieJar: new Map() });
      await hAnon.bootPage();
      assert.equal(hAnon.window.redirects[0], 'login.html');
    }
    pass('Rejects unauthenticated requests and redirects dashboard.html to login.html');

    // 2. Scenario A (new user: 0 journeys, 0 memories) + Profile hydration + API failure & Retry recovery
    {
      let failOnce = true;
      const hScenarioA = buildDashboardHarness({
        cookieJar: userA.jar,
        customFetchInterceptor: async (url) => {
          if (failOnce && String(url).includes('/api/journeys')) {
            failOnce = false;
            return new Response(
              JSON.stringify({ status: 'error', message: 'Simulated dashboard journeys error' }),
              { status: 500, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return null;
        },
      });

      await hScenarioA.bootPage();

      // Error state visible and stats body remains hidden (no false zeros on failure)
      assert.equal(
        hScenarioA.elements.get('dashboard-data-error').classList.contains('is-hidden'),
        false
      );
      assert.equal(
        hScenarioA.elements.get('dashboard-data-body').classList.contains('is-hidden'),
        true
      );
      assert.match(
        hScenarioA.elements.get('dashboard-data-error-message').textContent,
        /Simulated dashboard journeys error/i
      );

      // Profile & sidebar hydrated from GET /api/auth/me
      assert.match(
        hScenarioA.elements.get('welcome-heading').textContent,
        /^Good (morning|afternoon|evening), Dashboard Tester A!$/
      );
      assert.equal(
        hScenarioA.elements.get('welcome-subtitle').textContent,
        'Collecting quiet train windows and coastal mornings.'
      );
      assert.equal(hScenarioA.elements.get('header-user-badge').textContent, 'Dashboard Tester A');
      assert.equal(hScenarioA.elements.get('sidebar-user-name').textContent, 'Dashboard Tester A');
      assert.equal(hScenarioA.elements.get('sidebar-user-email').textContent, USER_A_EMAIL);
      assert.equal(hScenarioA.elements.get('sidebar-user-initials').textContent, 'DA');
      assert.equal(hScenarioA.elements.get('sidebar-user-avatar-img').hidden, true);
      assert.equal(hScenarioA.elements.get('sidebar-user-initials').hidden, false);

      // Retry recovers cleanly into Scenario A (0 journeys, 0 memories)
      await hScenarioA.elements.get('dashboard-retry-data-btn').click();
      await flushMicrotasks(20);

      assert.equal(
        hScenarioA.elements.get('dashboard-data-error').classList.contains('is-hidden'),
        true
      );
      assert.equal(
        hScenarioA.elements.get('dashboard-data-body').classList.contains('is-hidden'),
        false
      );
      assert.equal(hScenarioA.elements.get('stat-journeys-count').textContent, '0');
      assert.equal(hScenarioA.elements.get('stat-memories-count').textContent, '0');
      assert.equal(hScenarioA.elements.get('stat-photos-count').textContent, '0');
      assert.equal(hScenarioA.elements.get('stat-favourites-count').textContent, '0');
      assert.equal(
        hScenarioA.elements.get('dashboard-empty-onboarding').classList.contains('is-hidden'),
        false
      );
      assert.equal(
        hScenarioA.elements.get('recent-journeys-section').classList.contains('is-hidden'),
        true
      );
      assert.equal(
        hScenarioA.elements.get('recent-memories-section').classList.contains('is-hidden'),
        true
      );
      assert.equal(
        hScenarioA.elements.get('revisit-section').classList.contains('is-hidden'),
        true
      );
      assert.equal(hScenarioA.elements.get('welcome-secondary-btn').href, 'map.html');
    }
    pass(
      'Hydrates authenticated user profile, guards error state without false zeros, recovers on Retry, and renders Scenario A onboarding for 0 journeys & 0 memories'
    );

    // 3. Avatar resolution via resolveMediaUrl & fallback on broken avatar image
    {
      await pool.execute('UPDATE users SET avatar_path = ? WHERE id = ?', [
        '/uploads/journeys/mock-avatar.jpg',
        userA.userId,
      ]);

      const hAvatar = buildDashboardHarness({ cookieJar: userA.jar });
      await hAvatar.bootPage();

      const avatarImg = hAvatar.elements.get('sidebar-user-avatar-img');
      const initialsEl = hAvatar.elements.get('sidebar-user-initials');
      assert.equal(avatarImg.hidden, false);
      assert.equal(avatarImg.src, 'http://localhost:5000/uploads/journeys/mock-avatar.jpg');
      assert.equal(initialsEl.hidden, true);

      avatarImg.onerror();
      assert.equal(avatarImg.hidden, true);
      assert.equal(initialsEl.hidden, false);

      await pool.execute('UPDATE users SET avatar_path = NULL WHERE id = ?', [userA.userId]);
    }
    pass('Resolves sidebar avatar via resolveMediaUrl and falls back to initials on image load error');

    // Helpers for real API data creation
    const createJourney = async (client, payload) => {
      const r = await client.fetchWithAuth(`${BASE_URL}/api/journeys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5500' },
        body: JSON.stringify(payload),
      });
      assert.equal(r.status, 201);
      return (await r.json()).journey;
    };

    const uploadJourneyCover = async (client, journeyId, filename) => {
      const fd = new FormData();
      fd.append('coverImage', makeFakeImageFile(filename, 'image/jpeg', 320));
      const r = await client.fetchWithAuth(`${BASE_URL}/api/journeys/${journeyId}/cover`, {
        method: 'POST',
        headers: { Origin: 'http://localhost:5500' },
        body: fd,
      });
      assert.equal(r.status, 200);
      const coverPath = (await r.json()).journey.coverImagePath;
      extraDiskFilesToCleanup.add(path.join(backendRoot, coverPath.replace(/^\/+/, '')));
      return coverPath;
    };

    const createMemory = async (client, payload, photoFilenames = []) => {
      const r = await client.fetchWithAuth(
        `${BASE_URL}/api/journeys/${payload.journeyId}/memories`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5500' },
          body: JSON.stringify(payload),
        }
      );
      assert.equal(r.status, 201);
      const mem = (await r.json()).memory;
      if (photoFilenames.length > 0) {
        const fd = new FormData();
        photoFilenames.forEach((fname) => {
          fd.append('photos', makeFakeImageFile(fname, 'image/png', 280));
        });
        const upRes = await client.fetchWithAuth(`${BASE_URL}/api/memories/${mem.id}/photos`, {
          method: 'POST',
          headers: { Origin: 'http://localhost:5500' },
          body: fd,
        });
        assert.equal(upRes.status, 201);
        const upData = await upRes.json();
        const uploadedPhotos = Array.isArray(upData.photos) ? upData.photos : [];
        uploadedPhotos.forEach((p) => {
          if (p.filePath) {
            extraDiskFilesToCleanup.add(path.join(backendRoot, p.filePath.replace(/^\/+/, '')));
          }
        });
      }
      return mem;
    };

    // 4. Scenario B: Journeys exist (1 journey, 0 memories)
    const j1Spiti = await createJourney(userA, {
      title: 'Spiti High Passes',
      destination: 'Kaza',
      state: 'Himachal Pradesh',
      country: 'India',
      startDate: '2026-03-01',
      endDate: '2026-03-05',
      description: 'Crisp mountain plateaus and quiet monastery Courtyards.',
    });

    {
      const hScenarioB = buildDashboardHarness({ cookieJar: userA.jar });
      await hScenarioB.bootPage();

      assert.equal(hScenarioB.elements.get('stat-journeys-count').textContent, '1');
      assert.equal(hScenarioB.elements.get('stat-memories-count').textContent, '0');
      assert.equal(hScenarioB.elements.get('stat-photos-count').textContent, '0');
      assert.equal(hScenarioB.elements.get('stat-favourites-count').textContent, '0');

      assert.equal(
        hScenarioB.elements.get('dashboard-empty-onboarding').classList.contains('is-hidden'),
        true
      );
      assert.equal(
        hScenarioB.elements.get('recent-journeys-section').classList.contains('is-hidden'),
        false
      );
      assert.equal(hScenarioB.elements.get('dashboard-journeys-grid').children.length, 1);

      const firstCard = hScenarioB.elements.get('dashboard-journeys-grid').children[0];
      assert.ok(firstCard.querySelector('.dashboard-cover-placeholder'));
      assert.equal(firstCard.querySelector('a').href, `album.html?id=${j1Spiti.id}`);
      assert.ok(collectTextRecursive(firstCard).includes('Spiti High Passes'));

      assert.equal(
        hScenarioB.elements.get('recent-memories-section').classList.contains('is-hidden'),
        false
      );
      assert.equal(
        hScenarioB.elements.get('dashboard-memories-grid').classList.contains('is-hidden'),
        true
      );
      assert.equal(
        hScenarioB.elements.get('dashboard-no-memories-invite').classList.contains('is-hidden'),
        false
      );
      assert.equal(
        hScenarioB.elements.get('invite-add-memory-link').href,
        `add-memory.html?journey=${j1Spiti.id}`
      );
      assert.equal(
        hScenarioB.elements.get('welcome-secondary-btn').href,
        `add-memory.html?journey=${j1Spiti.id}`
      );
      assert.equal(
        hScenarioB.elements.get('revisit-section').classList.contains('is-hidden'),
        true
      );
    }
    pass(
      'Renders Scenario B cleanly: real journey card with cover placeholder, Add First Memory CTA targeting latest journey, and hidden Revisit Spotlight'
    );

    // 5-12. Populated multi-journey, multi-memory, Scenario C, cross-user isolation, Revisit Spotlight & persistent favourite toggle
    const j2Hampi = await createJourney(userA, {
      title: 'Hampi Stone Temples',
      destination: 'Hampi',
      state: 'Karnataka',
      country: 'India',
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      description: 'Boulder hills along the river at sunset.',
    });
    const j2CoverPath = await uploadJourneyCover(userA, j2Hampi.id, 'hampi-cover.jpg');

    const j3Konkan = await createJourney(userA, {
      title: 'Konkan Coast Drive',
      destination: 'Gokarna',
      state: 'Karnataka',
      country: 'India',
      startDate: '2026-05-02',
      endDate: '2026-05-05',
      description: 'Laterite cliffs and empty monsoon coves.',
    });

    const j4Ladakh = await createJourney(userA, {
      title: 'Ladakh Starry Skies',
      destination: 'Hanle',
      state: 'Ladakh',
      country: 'India',
      startDate: '2026-06-14',
      endDate: '2026-06-18',
      description: 'High altitude observatory twilight.',
    });
    const j4CoverPath = await uploadJourneyCover(userA, j4Ladakh.id, 'ladakh-cover.jpg');

    // User A memories (5 total: oldest has story & NO photo -> Scenario C + deterministic Revisit)
    const m1OldestWithStoryNoPhoto = await createMemory(userA, {
      journeyId: j1Spiti.id,
      title: 'Key Monastery Dawn',
      memoryDate: '2026-03-02',
      locationName: 'Kaza Ridge',
      shortCaption: 'Prayer flags fluttering over the valley',
      story: 'Butter tea warmed our hands while clouds drifted below the monastery walls.',
      isFavourite: false,
    });

    const m2NoPhotoFav = await createMemory(userA, {
      journeyId: j2Hampi.id,
      title: 'Tungabhadra Coracle',
      memoryDate: '2026-04-11',
      locationName: 'Hampi Ferry',
      shortCaption: 'Spinning bamboo boats at twilight',
      story: '',
      isFavourite: true,
    });

    const m3WithTwoPhotos = await createMemory(
      userA,
      {
        journeyId: j2Hampi.id,
        title: 'Matanga Hill Sunrise',
        memoryDate: '2026-04-12',
        locationName: 'Matanga Hill',
        shortCaption: 'Granite boulders glowing orange',
        story: 'Climbed the stone steps before dawn.',
        isFavourite: false,
      },
      ['matanga-1.png', 'matanga-2.png']
    );

    const m4WithOnePhoto = await createMemory(
      userA,
      {
        journeyId: j3Konkan.id,
        title: 'Om Beach Cliff Walk',
        memoryDate: '2026-05-03',
        locationName: 'Gokarna',
        shortCaption: 'Salt breeze along the headland trail',
        story: '',
        isFavourite: false,
      },
      ['om-beach.png']
    );

    const m5NewestNoPhoto = await createMemory(userA, {
      journeyId: j4Ladakh.id,
      title: 'Hanle Milky Way',
      memoryDate: '2026-06-15',
      locationName: 'Hanle Plateau',
      shortCaption: 'Clear dark sky above 4500 meters',
      story: 'Every constellation stood out sharp above the dome.',
      isFavourite: false,
    });

    // User B private records must NEVER leak to User A
    const jBPrivate = await createJourney(userB, {
      title: 'User B Private Fjords',
      destination: 'Tromso',
      country: 'Norway',
      startDate: '2026-07-01',
      endDate: '2026-07-04',
    });
    const mBPrivate = await createMemory(
      userB,
      {
        journeyId: jBPrivate.id,
        title: 'Secret Aurora Borealis',
        memoryDate: '2026-07-02',
        locationName: 'Tromso Sound',
        shortCaption: 'Green ribbons in winter sky',
        story: 'Private entry for User B only.',
        isFavourite: true,
      },
      ['aurora.png']
    );

    let spotlightMemoryId = null;
    {
      const hPop = buildDashboardHarness({ cookieJar: userA.jar });
      await hPop.bootPage();

      // Exact stats for User A: 4 journeys, 5 memories, 3 photos (m3 has 2 + m4 has 1), 1 favourite (m2)
      assert.equal(hPop.elements.get('stat-journeys-count').textContent, '4');
      assert.equal(hPop.elements.get('stat-memories-count').textContent, '5');
      assert.equal(hPop.elements.get('stat-photos-count').textContent, '3');
      assert.equal(hPop.elements.get('stat-favourites-count').textContent, '1');
      assert.match(hPop.elements.get('stat-memories-caption').textContent, /4 destinations/);

      // Recent journeys grid capped at 3; sorted newest first; cover paths resolved via resolveMediaUrl; no mood badges or demo text
      const journeyCards = hPop.elements.get('dashboard-journeys-grid').children;
      assert.equal(journeyCards.length, 3);
      const allRenderedText =
        collectTextRecursive(hPop.elements.get('dashboard-journeys-grid')) +
        ' ' +
        collectTextRecursive(hPop.elements.get('dashboard-memories-grid')) +
        ' ' +
        collectTextRecursive(hPop.elements.get('revisit-section'));
      for (const forbidden of ['Dolomites', 'Lisbon', 'Menorca', 'Amalfi', 'Tirano', 'User B Private', 'Secret Aurora']) {
        assert.equal(
          allRenderedText.includes(forbidden),
          false,
          `Unexpected demo or private text leaked: ${forbidden}`
        );
      }

      // Verify cover image resolution & placeholder on no-cover journey
      const coverImgs = hPop.elements.get('dashboard-journeys-grid').querySelectorAll('img');
      const coverSrcs = coverImgs.map((img) => img.src);
      assert.ok(coverSrcs.includes(`http://localhost:5000${j4CoverPath}`));
      assert.ok(coverSrcs.includes(`http://localhost:5000${j2CoverPath}`));
      const konkanCard = journeyCards.find((c) => collectTextRecursive(c).includes('Konkan Coast Drive'));
      assert.ok(konkanCard);
      assert.ok(konkanCard.querySelector('.dashboard-cover-placeholder'));
      assert.equal(konkanCard.querySelector('a').href, `album.html?id=${j3Konkan.id}`);

      // Verify onerror fallback on a journey cover image
      const brokenCoverImg = coverImgs[0];
      assert.equal(typeof brokenCoverImg.onerror, 'function');
      brokenCoverImg.onerror();

      // Recent memories grid capped at 4; Scenario C placeholder on no-photo memory; memory.html?id links
      const memoryCards = hPop.elements.get('dashboard-memories-grid').children;
      assert.equal(memoryCards.length, 4);
      assert.equal(memoryCards.every((a) => /^memory\.html\?id=\d+$/.test(a.href)), true);

      const hanleCard = memoryCards.find((c) => collectTextRecursive(c).includes('Hanle Milky Way'));
      assert.ok(hanleCard, 'Newest memory without photo should render in recent memories');
      assert.ok(hanleCard.querySelector('.dashboard-memory-placeholder'));
      assert.equal(hanleCard.querySelector('img'), null);

      const matangaCard = memoryCards.find((c) => collectTextRecursive(c).includes('Matanga Hill Sunrise'));
      assert.ok(matangaCard);
      const matangaImg = matangaCard.querySelector('img');
      assert.ok(matangaImg);
      assert.match(matangaImg.src, /^http:\/\/localhost:5000\/uploads\/memories\//);

      // Deterministic Revisit Spotlight -> oldest story-bearing memory (m1OldestWithStoryNoPhoto)
      assert.equal(hPop.elements.get('revisit-section').classList.contains('is-hidden'), false);
      assert.equal(hPop.elements.get('revisit-title').textContent, m1OldestWithStoryNoPhoto.title);
      assert.equal(hPop.elements.get('revisit-journey-badge').textContent, 'Spiti High Passes');
      assert.equal(
        hPop.elements.get('revisit-story-link').href,
        `memory.html?id=${m1OldestWithStoryNoPhoto.id}`
      );
      assert.equal(hPop.elements.get('revisit-photo').hidden, true);
      assert.equal(
        hPop.elements.get('revisit-photo-placeholder').classList.contains('is-hidden'),
        false
      );
      assert.equal(
        hPop.elements.get('revisit-placeholder-title').textContent,
        m1OldestWithStoryNoPhoto.title
      );
      assert.equal(hPop.elements.get('revisit-fav-btn').textContent, 'Save to Favourites');
      assert.equal(hPop.elements.get('revisit-fav-btn').getAttribute('aria-pressed'), 'false');
      spotlightMemoryId = m1OldestWithStoryNoPhoto.id;
    }
    pass(
      'Renders exact User A stats, capped real journeys/memories with resolved uploads and Scenario C placeholders, blocks User B data, and deterministically spotlights oldest story memory'
    );

    // 13-15. Deterministic stability across reload + Revisit favourite double-click guard, persistence, and PATCH error handling
    {
      let patchCallCount = 0;
      let failNextPatch = false;
      const hFav = buildDashboardHarness({
        cookieJar: userA.jar,
        customFetchInterceptor: async (url, opts) => {
          if (String(url).includes('/favourite') && (opts.method || '').toUpperCase() === 'PATCH') {
            patchCallCount += 1;
            if (failNextPatch) {
              failNextPatch = false;
              return new Response(
                JSON.stringify({ status: 'error', message: 'Simulated favourite PATCH failure' }),
                { status: 500, headers: { 'Content-Type': 'application/json' } }
              );
            }
          }
          return null;
        },
      });
      await hFav.bootPage();

      // Same deterministic Revisit selection on second load
      assert.equal(
        hFav.elements.get('revisit-story-link').href,
        `memory.html?id=${spotlightMemoryId}`
      );

      // Fire two rapid concurrent clicks -> only 1 PATCH should be sent while in-flight
      const favBtn = hFav.elements.get('revisit-fav-btn');
      const p1 = favBtn.click();
      const p2 = favBtn.click();
      await Promise.all([p1, p2]);
      await flushMicrotasks(15);

      assert.equal(patchCallCount, 1, 'In-flight double-click should not trigger duplicate PATCH');
      assert.equal(favBtn.textContent, 'Saved to Favourites');
      assert.equal(favBtn.getAttribute('aria-pressed'), 'true');
      assert.equal(favBtn.classList.contains('is-saved'), true);
      assert.equal(hFav.elements.get('stat-favourites-count').textContent, '2');

      // Reload Dashboard cleanly to prove DB persistence in MySQL favourites table
      const hReload = buildDashboardHarness({ cookieJar: userA.jar });
      await hReload.bootPage();
      assert.equal(hReload.elements.get('stat-favourites-count').textContent, '2');
      assert.equal(hReload.elements.get('revisit-fav-btn').textContent, 'Saved to Favourites');
      assert.equal(
        hReload.elements.get('revisit-fav-btn').getAttribute('aria-pressed'),
        'true'
      );

      // Failed PATCH keeps UI & counts honest and shows feedback banner
      failNextPatch = true;
      await hFav.elements.get('revisit-fav-btn').click();
      await flushMicrotasks(10);
      assert.equal(
        hFav.elements.get('revisit-feedback-banner').classList.contains('alert--error'),
        true
      );
      assert.match(
        hFav.elements.get('revisit-feedback-banner').textContent,
        /Simulated favourite PATCH failure/i
      );
      assert.equal(hFav.elements.get('revisit-fav-btn').textContent, 'Saved to Favourites');
      assert.equal(hFav.elements.get('stat-favourites-count').textContent, '2');
    }
    pass(
      'Persists Revisit Favourite toggle to MariaDB, prevents double-click duplicate PATCH requests, and handles PATCH errors gracefully'
    );

    // 16. Logout modal flow calls POST /api/auth/logout and redirects to login.html
    {
      const hLogout = buildDashboardHarness({ cookieJar: userA.jar });
      await hLogout.bootPage();

      await hLogout.logoutTriggerBtn.click();
      assert.equal(hLogout.elements.get('logout-preview-modal').classList.contains('is-open'), true);
      assert.equal(hLogout.elements.get('logout-preview-modal').getAttribute('aria-hidden'), 'false');

      await hLogout.elements.get('confirm-logout-btn').click();
      await flushMicrotasks(15);
      assert.equal(hLogout.window.redirects.includes('login.html'), true);

      const postLogoutMe = await userA.fetchWithAuth(`${BASE_URL}/api/auth/me`);
      assert.equal(postLogoutMe.status, 401);
    }
    pass('Preserves logout confirmation modal flow, invalidates session, and redirects to login.html');

    const [bStill] = await pool.query('SELECT id FROM memories WHERE id = ?', [mBPrivate.id]);
    assert.equal(bStill.length, 1);

    console.log(`ALL_DASHBOARD_INTEGRATION_TESTS_PASSED (${passCount}/${passCount})`);
  } catch (err) {
    console.error('INNER_TEST_FAILURE:', err);
    throw err;
  } finally {
    serverProc.kill();
    try {
      const [jRows] = await pool.query(
        `SELECT j.cover_image_path
         FROM journeys j
         INNER JOIN users u ON u.id = j.user_id
         WHERE u.email IN (?, ?)`,
        [USER_A_EMAIL, USER_B_EMAIL]
      );
      jRows.forEach((r) => {
        if (r && r.cover_image_path) {
          extraDiskFilesToCleanup.add(path.join(backendRoot, r.cover_image_path.replace(/^\/+/, '')));
        }
      });

      const [mRows] = await pool.query(
        `SELECT mp.file_path
         FROM memory_photos mp
         INNER JOIN memories m ON m.id = mp.memory_id
         INNER JOIN journeys j ON j.id = m.journey_id
         INNER JOIN users u ON u.id = j.user_id
         WHERE u.email IN (?, ?)`,
        [USER_A_EMAIL, USER_B_EMAIL]
      );
      mRows.forEach((r) => {
        if (r && r.file_path) {
          extraDiskFilesToCleanup.add(path.join(backendRoot, r.file_path.replace(/^\/+/, '')));
        }
      });
    } catch (_e) {}

    await cleanupTestData();

    for (const absPath of extraDiskFilesToCleanup) {
      try {
        if (fs.existsSync(absPath)) fs.unlinkSync(absPath);
      } catch (_e) {}
    }

    const [postJourneyRows] = await pool.query('SELECT COUNT(*) AS cnt FROM journeys');
    const [postMemoryRows] = await pool.query('SELECT COUNT(*) AS cnt FROM memories');
    assert.equal(Number(postJourneyRows[0].cnt), preExistingJourneyCount);
    assert.equal(Number(postMemoryRows[0].cnt), preExistingMemoryCount);

    const postJourneyFiles = fs.existsSync(JOURNEY_UPLOADS_DIR)
      ? new Set(fs.readdirSync(JOURNEY_UPLOADS_DIR))
      : new Set();
    const postMemoryFiles = fs.existsSync(MEMORY_UPLOADS_DIR)
      ? new Set(fs.readdirSync(MEMORY_UPLOADS_DIR))
      : new Set();
    assert.deepEqual([...postJourneyFiles].sort(), [...preExistingJourneyFiles].sort());
    assert.deepEqual([...postMemoryFiles].sort(), [...preExistingMemoryFiles].sort());

    await pool.end();
  }
}

main().catch((err) => {
  console.error('DASHBOARD_TEST_FAILED:', err);
  process.exit(1);
});
