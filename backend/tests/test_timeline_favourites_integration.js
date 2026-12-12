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
const timelineCode = fs.readFileSync(path.join(rootDir, 'frontend/js/timeline.js'), 'utf8');
const favouritesCode = fs.readFileSync(path.join(rootDir, 'frontend/js/favourites.js'), 'utf8');
const memoryCode = fs.readFileSync(path.join(rootDir, 'frontend/js/memory.js'), 'utf8');

const TEST_PORT = 5071;
const BASE_URL = `http://localhost:${TEST_PORT}`;
const USER_A_EMAIL = 'temp.tlfav.a@example.com';
const USER_B_EMAIL = 'temp.tlfav.b@example.com';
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
      return force;
    },
  };
}

function createEl(id, extra = {}) {
  const listeners = new Map();
  const attrs = new Map(Object.entries(extra.attrs || {}));
  const children = [];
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
    },
    click() {
      return this.dispatchEvent({ type: 'click' });
    },
    focus() {
      el.focused = true;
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
        if (matchesSimpleSelector(ch, sel)) return ch;
        const nested = ch.querySelector ? ch.querySelector(sel) : null;
        if (nested) return nested;
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children || []) {
          if (matchesSimpleSelector(ch, sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(el);
      return out;
    },
  };
  return el;
}

function matchesSimpleSelector(el, sel) {
  if (!el || !sel) return false;
  if (sel.startsWith('.')) return el.classList && el.classList.contains(sel.slice(1));
  if (sel.startsWith('#')) return el.id === sel.slice(1);
  if (sel.startsWith('[') && sel.endsWith(']')) {
    const attrName = sel.slice(1, -1);
    return el.getAttribute && el.getAttribute(attrName) !== null;
  }
  return (el.tagName || '').toLowerCase() === sel.toLowerCase();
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

function buildVmHarness({ pageName, search = '', cookieJar = new Map(), customFetchInterceptor = null }) {
  const elements = new Map();
  const bodyEl = createEl('body', { tagName: 'BODY' });
  const docEl = createEl('html', { tagName: 'HTML' });

  elements.set('dashboard-auth-gate', createEl('dashboard-auth-gate'));
  elements.set('dashboard-auth-loading', createEl('dashboard-auth-loading'));
  elements.set('dashboard-auth-error', createEl('dashboard-auth-error', { hidden: true }));
  elements.set('dashboard-auth-error-message', createEl('dashboard-auth-error-message'));
  elements.set('dashboard-retry-auth-btn', createEl('dashboard-retry-auth-btn'));
  elements.set('dashboard-shell', createEl('dashboard-shell', { hidden: true }));

  if (pageName === 'timeline.html') {
    const hiddenIds = [
      'timeline-toolbar',
      'timeline-error-state',
      'timeline-track',
      'timeline-empty-state',
      'timeline-empty-all',
    ];
    const allIds = [
      'stat-total-memories',
      'stat-journeys-count',
      'stat-years-count',
      'timeline-toolbar',
      'timeline-search',
      'timeline-journey-filter',
      'timeline-year-filter',
      'timeline-reset-btn',
      'timeline-results-count',
      'timeline-loading-state',
      'timeline-error-state',
      'timeline-error-message',
      'timeline-retry-btn',
      'timeline-track',
      'timeline-empty-state',
      'timeline-empty-reset',
      'timeline-empty-all',
    ];
    for (const id of allIds) {
      elements.set(
        id,
        createEl(id, {
          classes: hiddenIds.includes(id) ? ['is-hidden'] : [],
          value: id === 'timeline-journey-filter' || id === 'timeline-year-filter' ? 'all' : '',
        })
      );
    }
  } else if (pageName === 'favourites.html') {
    const hiddenIds = [
      'fav-feedback-banner',
      'favourites-toolbar',
      'favourites-error-state',
      'favourites-grid',
      'favourites-empty-search',
      'favourites-empty-all',
    ];
    const allIds = [
      'stat-fav-total',
      'stat-fav-journeys',
      'stat-fav-recent',
      'fav-feedback-banner',
      'favourites-toolbar',
      'fav-search',
      'fav-journey-filter',
      'fav-mood-filter',
      'fav-sort',
      'fav-reset-btn',
      'fav-results-count',
      'favourites-loading-state',
      'favourites-error-state',
      'favourites-error-message',
      'favourites-retry-btn',
      'favourites-grid',
      'favourites-empty-search',
      'fav-empty-search-reset',
      'favourites-empty-all',
    ];
    for (const id of allIds) {
      let defaultVal = '';
      if (id === 'fav-journey-filter' || id === 'fav-mood-filter') defaultVal = 'all';
      if (id === 'fav-sort') defaultVal = 'newest';
      elements.set(
        id,
        createEl(id, {
          classes: hiddenIds.includes(id) ? ['is-hidden'] : [],
          value: defaultVal,
        })
      );
    }
  } else if (pageName === 'memory.html') {
    const hiddenIds = [
      'memory-error-state',
      'memory-detail-view',
      'memory-not-found',
      'memory-status-banner',
      'memory-gallery-strip',
      'delete-memory-error',
    ];
    const allIds = [
      'memory-loading-state',
      'memory-error-state',
      'memory-error-message',
      'memory-retry-btn',
      'memory-detail-view',
      'breadcrumb-album-link',
      'breadcrumb-memory-title',
      'memory-status-banner',
      'memory-photo',
      'memory-photo-placeholder',
      'memory-placeholder-title',
      'memory-frame-caption',
      'memory-gallery-strip',
      'memory-gallery-count',
      'memory-thumbs-row',
      'memory-mood',
      'memory-date',
      'memory-title',
      'memory-location',
      'memory-caption',
      'memory-fav-btn',
      'memory-fav-btn-label',
      'edit-memory-link',
      'memory-story',
      'memory-journey-link',
      'memory-fav-status',
      'memory-tags-list',
      'prev-memory-link',
      'next-memory-link',
      'memory-not-found',
      'delete-memory-modal',
      'delete-memory-error',
      'confirm-delete-memory-btn',
    ];
    for (const id of allIds) {
      elements.set(
        id,
        createEl(id, {
          classes: hiddenIds.includes(id) ? ['is-hidden'] : [],
          hidden: id === 'memory-photo',
        })
      );
    }
  }

  let hrefValue = `http://localhost:5500/pages/${pageName}${search}`;
  const locationObj = {
    origin: 'http://localhost:5500',
    hostname: 'localhost',
    pathname: `/pages/${pageName}`,
    search,
    get href() {
      return hrefValue;
    },
    set href(v) {
      hrefValue = String(v);
      windowObj.redirects.push(hrefValue);
    },
  };

  const documentObj = {
    title: `${pageName} — Postcards & Pages`,
    readyState: 'complete',
    documentElement: docEl,
    body: bodyEl,
    getElementById(id) {
      return elements.get(id) || null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createElement(tag) {
      return createEl(tag, { tagName: tag });
    },
    createElementNS(_ns, tag) {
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
    addEventListener() {},
  };

  const mockedFetch = createCookieFetch(cookieJar, customFetchInterceptor);
  const windowObj = {
    location: locationObj,
    document: documentObj,
    redirects: [],
    matchMedia: () => ({ matches: true }),
    URL: {
      createObjectURL: () => 'blob:mock-url',
      revokeObjectURL: () => {},
    },
    addEventListener() {},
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
    async bootPage() {
      const code =
        pageName === 'timeline.html'
          ? timelineCode
          : pageName === 'favourites.html'
            ? favouritesCode
            : memoryCode;
      vm.runInContext(code, context);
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
  assert.equal(res.status, 201, `Register failed: ${JSON.stringify(data)}`);
  await pool.execute(
    'UPDATE users SET email_verified = 1, email_verified_at = UTC_TIMESTAMP(), verification_token_hash = NULL, verification_token_expires_at = NULL WHERE id = ?',
    [data.user.id]
  );
  const loginRes = await f(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5500' },
    body: JSON.stringify({ email, password: 'Password123!' }),
  });
  assert.equal(loginRes.status, 200, 'Login failed after test verification');
  return { jar, userId: data.user.id, fetchWithAuth: f };
}

function makeFakeImageFile(name, mimeType, sizeBytes = 300) {
  const buf = Buffer.alloc(sizeBytes, 0x44);
  if (mimeType === 'image/jpeg') {
    buf[0] = 0xff;
    buf[1] = 0xd8;
  } else if (mimeType === 'image/png') {
    buf[0] = 0x89;
    buf[1] = 0x50;
  }
  return new File([buf], name, { type: mimeType });
}

async function cleanupTestData() {
  await pool.execute('DELETE FROM users WHERE email IN (?, ?)', [USER_A_EMAIL, USER_B_EMAIL]);
}

async function main() {
  const [preMemRows] = await pool.query('SELECT COUNT(*) AS cnt FROM memories');
  const [preJourneyRows] = await pool.query('SELECT COUNT(*) AS cnt FROM journeys');
  const preExistingMemCount = Number(preMemRows[0].cnt);
  const preExistingJourneyCount = Number(preJourneyRows[0].cnt);
  const preExistingMemFiles = fs.existsSync(MEMORY_UPLOADS_DIR)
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

    const userA = await registerUser(USER_A_EMAIL, 'Timeline Fav Tester A');
    const userB = await registerUser(USER_B_EMAIL, 'Timeline Fav Tester B');

    // 1. Unauthenticated requests rejected (API 401 & pages redirect to login.html)
    {
      const r1 = await fetch(`${BASE_URL}/api/memories`);
      const r2 = await fetch(`${BASE_URL}/api/favourites`);
      assert.equal(r1.status, 401);
      assert.equal(r2.status, 401);

      const tlAnon = buildVmHarness({ pageName: 'timeline.html', cookieJar: new Map() });
      await tlAnon.bootPage();
      assert.equal(tlAnon.window.redirects[0], 'login.html');

      const favAnon = buildVmHarness({ pageName: 'favourites.html', cookieJar: new Map() });
      await favAnon.bootPage();
      assert.equal(favAnon.window.redirects[0], 'login.html');
    }
    pass('Rejects unauthenticated /api/memories and /api/favourites and redirects pages to login');

    // 2. Empty Timeline and Empty Favourites states when user has 0 memories/favourites
    {
      const tlEmpty = buildVmHarness({ pageName: 'timeline.html', cookieJar: userA.jar });
      await tlEmpty.bootPage();
      assert.equal(tlEmpty.elements.get('timeline-empty-all').classList.contains('is-hidden'), false);
      assert.equal(tlEmpty.elements.get('timeline-toolbar').classList.contains('is-hidden'), true);
      assert.equal(tlEmpty.elements.get('stat-total-memories').textContent, '0');

      const favEmpty = buildVmHarness({ pageName: 'favourites.html', cookieJar: userA.jar });
      await favEmpty.bootPage();
      assert.equal(favEmpty.elements.get('favourites-empty-all').classList.contains('is-hidden'), false);
      assert.equal(favEmpty.elements.get('favourites-toolbar').classList.contains('is-hidden'), true);
      assert.equal(favEmpty.elements.get('stat-fav-total').textContent, '0');
    }
    pass('Displays clean empty states on Timeline and Favourites when no records exist');

    // 3. Loading, error, and retry states work cleanly on both pages
    {
      let failTlOnce = true;
      const tlErr = buildVmHarness({
        pageName: 'timeline.html',
        cookieJar: userA.jar,
        customFetchInterceptor: async (url) => {
          if (failTlOnce && String(url).includes('/api/memories')) {
            failTlOnce = false;
            return new Response(JSON.stringify({ status: 'error', message: 'Simulated TL outage' }), {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return null;
        },
      });
      await tlErr.bootPage();
      assert.equal(tlErr.elements.get('timeline-error-state').classList.contains('is-hidden'), false);
      await tlErr.elements.get('timeline-retry-btn').click();
      await flushMicrotasks(20);
      assert.equal(tlErr.elements.get('timeline-error-state').classList.contains('is-hidden'), true);
      assert.equal(tlErr.elements.get('timeline-empty-all').classList.contains('is-hidden'), false);

      let failFavOnce = true;
      const favErr = buildVmHarness({
        pageName: 'favourites.html',
        cookieJar: userA.jar,
        customFetchInterceptor: async (url) => {
          if (failFavOnce && String(url).includes('/api/favourites')) {
            failFavOnce = false;
            return new Response(JSON.stringify({ status: 'error', message: 'Simulated Fav outage' }), {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return null;
        },
      });
      await favErr.bootPage();
      assert.equal(favErr.elements.get('favourites-error-state').classList.contains('is-hidden'), false);
      await favErr.elements.get('favourites-retry-btn').click();
      await flushMicrotasks(20);
      assert.equal(favErr.elements.get('favourites-error-state').classList.contains('is-hidden'), true);
      assert.equal(favErr.elements.get('favourites-empty-all').classList.contains('is-hidden'), false);
    }
    pass('Timeline and Favourites error and retry states recover cleanly');

    // Seed journeys and memories across different dates/years/favourites for User A and User B
    const createJourney = async (client, payload) => {
      const r = await client.fetchWithAuth(`${BASE_URL}/api/journeys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5500' },
        body: JSON.stringify(payload),
      });
      assert.equal(r.status, 201);
      return (await r.json()).journey;
    };

    const jA1 = await createJourney(userA, {
      title: 'Zanskar River Crossing',
      destination: 'Padum',
      country: 'India',
    });
    const jA2 = await createJourney(userA, {
      title: 'Pondicherry Promenade',
      destination: 'Puducherry',
      country: 'India',
    });
    const jB1 = await createJourney(userB, {
      title: 'User B Private Voyage',
      destination: 'Kochi',
      country: 'India',
    });

    const createMem = async (client, journeyId, payload) => {
      const r = await client.fetchWithAuth(`${BASE_URL}/api/journeys/${journeyId}/memories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5500' },
        body: JSON.stringify(payload),
      });
      assert.equal(r.status, 201);
      return (await r.json()).memory;
    };

    // m1: 2026-03-15, Fav=true, with photo
    const m1 = await createMem(userA, jA1.id, {
      title: 'Frozen River Bend',
      memoryDate: '2026-03-15',
      locationName: 'Chadar Trail',
      mood: 'Adventurous',
      shortCaption: 'Ice shelves glinting under crisp blue skies.',
      isFavourite: true,
    });
    const fd1 = new FormData();
    fd1.append('photos', makeFakeImageFile('chadar.jpg', 'image/jpeg', 320));
    const up1 = await userA.fetchWithAuth(`${BASE_URL}/api/memories/${m1.id}/photos`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5500' },
      body: fd1,
    });
    assert.equal(up1.status, 201);
    const m1Photo = (await up1.json()).photos[0];
    extraDiskFilesToCleanup.add(path.join(backendRoot, m1Photo.filePath.replace(/^\/+/, '')));

    // m2: 2026-01-20, Fav=false (should appear on Timeline, NOT Favourites), 0 photos
    const m2 = await createMem(userA, jA2.id, {
      title: 'French Quarter Rain',
      memoryDate: '2026-01-20',
      locationName: 'White Town, Pondicherry',
      mood: 'Peaceful',
      shortCaption: 'Ochre walls after a coastal shower.',
      isFavourite: false,
    });

    // m3: 2025-11-08, Fav=true, 0 photos (for placeholder & oldest sort testing)
    const m3 = await createMem(userA, jA2.id, {
      title: 'Harbour Dawn Coffee',
      memoryDate: '2025-11-08',
      locationName: 'Goubert Avenue',
      mood: 'Nostalgic',
      shortCaption: 'Salt breeze and filter coffee by the seawall.',
      isFavourite: true,
    });

    // User B favourite memory (must NEVER appear for User A)
    const mB = await createMem(userB, jB1.id, {
      title: 'User B Secret Favourite',
      memoryDate: '2026-02-01',
      locationName: 'Fort Kochi',
      mood: 'Peaceful',
      shortCaption: 'Chinese fishing nets at dusk.',
      isFavourite: true,
    });

    // 4-6. Timeline verification (isolation, date order, month/year grouping, photo URL resolution, filters, click link)
    {
      const tl = buildVmHarness({ pageName: 'timeline.html', cookieJar: userA.jar });
      await tl.bootPage();

      assert.equal(tl.elements.get('stat-total-memories').textContent, '3');
      assert.equal(tl.elements.get('stat-journeys-count').textContent, '2');
      assert.equal(tl.elements.get('stat-years-count').textContent, '2');
      assert.equal(tl.elements.get('timeline-toolbar').classList.contains('is-hidden'), false);
      assert.equal(tl.elements.get('timeline-results-count').textContent, 'Showing 3 of 3 memories');

      const trackChildren = tl.elements.get('timeline-track').children;
      // Should be 3 markers + 3 entries = 6 nodes in exact newest-first order
      const markers = trackChildren.filter((c) => c.classList.contains('timeline-period-marker')).map((c) => c.textContent);
      assert.deepEqual(markers, ['March 2026', 'January 2026', 'November 2025']);

      const entries = trackChildren.filter((c) => c.classList.contains('timeline-entry'));
      assert.equal(entries.length, 3);
      assert.equal(entries[0].querySelector('.timeline-card-title').textContent, 'Frozen River Bend');
      assert.equal(entries[0].querySelector('.timeline-card-journey').textContent, 'Zanskar River Crossing');
      assert.equal(entries[0].querySelector('img').src, `http://localhost:5000${m1Photo.filePath}`);
      assert.equal(entries[0].querySelector('a').href, `memory.html?id=${m1.id}`);

      // Second entry (0 photos) shows placeholder and is strictly User A's memory
      assert.equal(entries[1].querySelector('.timeline-card-title').textContent, 'French Quarter Rain');
      assert.notEqual(entries[1].querySelector('.timeline-photo-placeholder'), null);
      assert.equal(
        entries.some((e) => e.querySelector('.timeline-card-title').textContent.includes('Secret Favourite')),
        false
      );

      // Journey filter
      const jSelect = tl.elements.get('timeline-journey-filter');
      jSelect.value = String(jA2.id);
      await jSelect.dispatchEvent({ type: 'change' });
      assert.equal(tl.elements.get('timeline-results-count').textContent, 'Showing 2 of 3 memories');

      // Year filter combined
      const ySelect = tl.elements.get('timeline-year-filter');
      ySelect.value = '2025';
      await ySelect.dispatchEvent({ type: 'change' });
      assert.equal(tl.elements.get('timeline-results-count').textContent, 'Showing 1 of 3 memories');
      assert.equal(
        tl.elements.get('timeline-track').querySelector('.timeline-card-title').textContent,
        'Harbour Dawn Coffee'
      );

      // Search mismatch -> empty search state; reset -> restores all 3
      tl.elements.get('timeline-search').value = 'NoSuchPlace';
      await tl.elements.get('timeline-search').dispatchEvent({ type: 'input' });
      assert.equal(tl.elements.get('timeline-empty-state').classList.contains('is-hidden'), false);

      await tl.elements.get('timeline-reset-btn').click();
      assert.equal(tl.elements.get('timeline-results-count').textContent, 'Showing 3 of 3 memories');
    }
    pass('Timeline renders User A memories in chronological month/year groups with resolved photos and filters');

    // 7-10. Favourites page: displays only m1 and m3, resolved photo + placeholder, filters/sort,
    //       error-safe & double-click-safe unfavourite, persists after refresh, memory stays in DB & journey, memory.html reflects change
    {
      let failPatchOnce = true;
      let patchCallCount = 0;
      const fav = buildVmHarness({
        pageName: 'favourites.html',
        cookieJar: userA.jar,
        customFetchInterceptor: async (url, opts) => {
          if (
            String(url).includes('/favourite') &&
            (opts.method || 'GET').toUpperCase() === 'PATCH'
          ) {
            patchCallCount += 1;
            if (failPatchOnce) {
              failPatchOnce = false;
              return new Response(
                JSON.stringify({ status: 'error', message: 'Simulated fav removal error' }),
                { status: 500, headers: { 'Content-Type': 'application/json' } }
              );
            }
          }
          return null;
        },
      });
      await fav.bootPage();

      assert.equal(fav.elements.get('stat-fav-total').textContent, '2');
      assert.equal(fav.elements.get('stat-fav-journeys').textContent, '2');
      assert.equal(fav.elements.get('favourites-toolbar').classList.contains('is-hidden'), false);
      assert.equal(fav.elements.get('fav-results-count').textContent, 'Showing 2 of 2 favourites');

      const cards = fav.elements.get('favourites-grid').children;
      assert.equal(cards.length, 2);
      assert.equal(cards[0].querySelector('.fav-card-title').textContent, 'Frozen River Bend');
      assert.equal(cards[0].querySelector('img').src, `http://localhost:5000${m1Photo.filePath}`);
      assert.equal(cards[0].querySelector('a').href, `memory.html?id=${m1.id}`);
      assert.equal(cards[1].querySelector('.fav-card-title').textContent, 'Harbour Dawn Coffee');
      assert.notEqual(cards[1].querySelector('.fav-photo-placeholder'), null);
      assert.equal(
        cards.some((c) => c.querySelector('.fav-card-title').textContent.includes('French Quarter') || c.querySelector('.fav-card-title').textContent.includes('Secret Favourite')),
        false
      );

      // Sort oldest first -> Harbour Dawn Coffee (2025) moves first
      fav.elements.get('fav-sort').value = 'oldest';
      await fav.elements.get('fav-sort').dispatchEvent({ type: 'change' });
      assert.equal(
        fav.elements.get('favourites-grid').children[0].querySelector('.fav-card-title').textContent,
        'Harbour Dawn Coffee'
      );

      // Failed removal retains card and shows error banner
      const heartM1Fail = fav.elements.get('favourites-grid').children[1].querySelector('.fav-heart-btn');
      await heartM1Fail.click();
      await flushMicrotasks(15);
      assert.equal(fav.elements.get('favourites-grid').children.length, 2);
      assert.match(fav.elements.get('fav-feedback-banner').className, /alert--error/);

      // Rapid double-click removal of m1 -> only 1 PATCH issued, m1 removed from UI
      const callsBefore = patchCallCount;
      const heartM1 = fav.elements.get('favourites-grid').children[1].querySelector('.fav-heart-btn');
      const p1 = heartM1.click();
      const p2 = heartM1.click();
      await Promise.all([p1, p2]);
      await flushMicrotasks(15);
      assert.equal(patchCallCount - callsBefore, 1, 'Duplicate clicks while pending must be ignored');
      assert.equal(fav.elements.get('stat-fav-total').textContent, '1');
      assert.equal(fav.elements.get('favourites-grid').children.length, 1);

      // Verify persisted after page reload, m1 still exists in DB & jA1, and memory.html?id=m1 shows unfavourited!
      const favReload = buildVmHarness({ pageName: 'favourites.html', cookieJar: userA.jar });
      await favReload.bootPage();
      assert.equal(favReload.elements.get('stat-fav-total').textContent, '1');
      assert.equal(
        favReload.elements.get('favourites-grid').children[0].querySelector('.fav-card-title').textContent,
        'Harbour Dawn Coffee'
      );

      const [stillInDb] = await pool.query('SELECT id, journey_id FROM memories WHERE id = ?', [m1.id]);
      assert.equal(stillInDb.length, 1, 'Unfavouriting must NOT delete the memory');
      assert.equal(stillInDb[0].journey_id, jA1.id);

      const memViewAfter = buildVmHarness({
        pageName: 'memory.html',
        search: `?id=${m1.id}`,
        cookieJar: userA.jar,
      });
      await memViewAfter.bootPage();
      assert.equal(memViewAfter.elements.get('memory-fav-btn-label').textContent, 'Add to Favourites');

      // Remove remaining favourite (m3) -> #favourites-empty-all appears!
      const lastHeart = favReload.elements.get('favourites-grid').children[0].querySelector('.fav-heart-btn');
      await lastHeart.click();
      await flushMicrotasks(15);
      assert.equal(favReload.elements.get('favourites-empty-all').classList.contains('is-hidden'), false);
      assert.equal(favReload.elements.get('favourites-toolbar').classList.contains('is-hidden'), true);
      assert.equal(favReload.elements.get('stat-fav-total').textContent, '0');
    }
    pass('Favourites handles filters/sort, safe removal with persistence, zero deletion side-effects, and empty state');

    // Confirm User B memory mB remained completely untouched
    const [bStill] = await pool.query('SELECT id FROM memories WHERE id = ?', [mB.id]);
    assert.equal(bStill.length, 1);

    console.log(`ALL_TIMELINE_AND_FAVOURITES_INTEGRATION_TESTS_PASSED (${passCount}/${passCount})`);
  } catch (err) {
    console.error('INNER_TEST_FAILURE:', err);
    throw err;
  } finally {
    serverProc.kill();
    try {
      const [testPhotoRows] = await pool.query(
        `SELECT mp.file_path
         FROM memory_photos mp
         INNER JOIN users u ON u.id = mp.user_id
         WHERE u.email IN (?, ?)`,
        [USER_A_EMAIL, USER_B_EMAIL]
      );
      testPhotoRows.forEach((r) => {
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

    const [postMemRows] = await pool.query('SELECT COUNT(*) AS cnt FROM memories');
    const [postJourneyRows] = await pool.query('SELECT COUNT(*) AS cnt FROM journeys');
    assert.equal(Number(postMemRows[0].cnt), preExistingMemCount);
    assert.equal(Number(postJourneyRows[0].cnt), preExistingJourneyCount);

    const postMemFiles = fs.existsSync(MEMORY_UPLOADS_DIR)
      ? new Set(fs.readdirSync(MEMORY_UPLOADS_DIR))
      : new Set();
    assert.deepEqual([...postMemFiles].sort(), [...preExistingMemFiles].sort());

    await pool.end();
  }
}

main().catch((err) => {
  console.error('TIMELINE_FAVOURITES_TEST_FAILED:', err);
  process.exit(1);
});
