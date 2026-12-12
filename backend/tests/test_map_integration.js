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
const mapCode = fs.readFileSync(path.join(rootDir, 'frontend/js/map.js'), 'utf8');

const TEST_PORT = 5072;
const BASE_URL = `http://localhost:${TEST_PORT}`;
const USER_A_EMAIL = 'temp.map.a@example.com';
const USER_B_EMAIL = 'temp.map.b@example.com';
const JOURNEY_UPLOADS_DIR = path.join(backendRoot, 'uploads', 'journeys');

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

function matchesSimpleSelector(el, sel) {
  if (!el || !sel) return false;
  if (sel.startsWith('.')) return el.classList && el.classList.contains(sel.slice(1));
  if (sel.startsWith('#')) return el.id === sel.slice(1);
  return (el.tagName || '').toLowerCase() === sel.toLowerCase();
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

function buildMapHarness({ cookieJar = new Map(), customFetchInterceptor = null }) {
  const elements = new Map();
  const bodyEl = createEl('body', { tagName: 'BODY' });
  const docEl = createEl('html', { tagName: 'HTML' });

  elements.set('dashboard-auth-gate', createEl('dashboard-auth-gate'));
  elements.set('dashboard-auth-loading', createEl('dashboard-auth-loading'));
  elements.set('dashboard-auth-error', createEl('dashboard-auth-error', { hidden: true }));
  elements.set('dashboard-auth-error-message', createEl('dashboard-auth-error-message'));
  elements.set('dashboard-retry-auth-btn', createEl('dashboard-retry-auth-btn'));
  elements.set('dashboard-shell', createEl('dashboard-shell', { hidden: true }));

  const hiddenIds = [
    'map-toolbar',
    'map-error-state',
    'map-empty-all',
    'map-workspace',
    'atlas-no-coords-state',
    'map-empty-state',
    'unlocated-journeys-section',
    'destinations-section',
  ];
  const allIds = [
    'stat-places',
    'stat-journeys',
    'stat-states',
    'map-toolbar',
    'map-search',
    'map-journey-filter',
    'map-reset-btn',
    'map-results-count',
    'map-loading-state',
    'map-error-state',
    'map-error-message',
    'map-retry-btn',
    'map-empty-all',
    'map-workspace',
    'atlas-mode-badge',
    'atlas-route-path',
    'atlas-markers-layer',
    'atlas-no-coords-state',
    'detail-photo',
    'detail-photo-placeholder',
    'detail-placeholder-title',
    'detail-country',
    'detail-date',
    'detail-title',
    'detail-state',
    'detail-description',
    'detail-counts',
    'detail-journey-name',
    'detail-view-journey',
    'map-empty-state',
    'map-empty-reset',
    'unlocated-journeys-section',
    'unlocated-journeys-list',
    'destinations-section',
    'destinations-grid',
  ];
  for (const id of allIds) {
    elements.set(
      id,
      createEl(id, {
        classes: hiddenIds.includes(id) ? ['is-hidden'] : [],
        hidden: id === 'detail-photo',
        value: id === 'map-journey-filter' ? 'all' : '',
      })
    );
  }

  let hrefValue = 'http://localhost:5500/pages/map.html';
  const locationObj = {
    origin: 'http://localhost:5500',
    hostname: 'localhost',
    pathname: '/pages/map.html',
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
    title: 'Travel Map — Postcards & Pages',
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
      createObjectURL: () => 'blob:mock-map-url',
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
      vm.runInContext(mapCode, context);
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
  }
  return new File([buf], name, { type: mimeType });
}

async function cleanupTestData() {
  await pool.execute('DELETE FROM users WHERE email IN (?, ?)', [USER_A_EMAIL, USER_B_EMAIL]);
}

async function main() {
  const [preJourneyRows] = await pool.query('SELECT COUNT(*) AS cnt FROM journeys');
  const preExistingJourneyCount = Number(preJourneyRows[0].cnt);
  const preExistingJourneyFiles = fs.existsSync(JOURNEY_UPLOADS_DIR)
    ? new Set(fs.readdirSync(JOURNEY_UPLOADS_DIR))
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

    const userA = await registerUser(USER_A_EMAIL, 'Map Tester A');
    const userB = await registerUser(USER_B_EMAIL, 'Map Tester B');

    // 1. Unauthenticated access rejected & redirected to login
    {
      const apiRes = await fetch(`${BASE_URL}/api/journeys`);
      assert.equal(apiRes.status, 401);

      const hAnon = buildMapHarness({ cookieJar: new Map() });
      await hAnon.bootPage();
      assert.equal(hAnon.window.redirects[0], 'login.html');
    }
    pass('Rejects unauthenticated /api/journeys requests and redirects map.html to login.html');

    // 2-3. Empty journeys state + loading/error/retry recovery
    {
      let failOnce = true;
      const hErr = buildMapHarness({
        cookieJar: userA.jar,
        customFetchInterceptor: async (url) => {
          if (failOnce && String(url).includes('/api/journeys')) {
            failOnce = false;
            return new Response(JSON.stringify({ status: 'error', message: 'Simulated map failure' }), {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return null;
        },
      });
      await hErr.bootPage();
      assert.equal(hErr.elements.get('map-error-state').classList.contains('is-hidden'), false);
      assert.equal(hErr.elements.get('map-workspace').classList.contains('is-hidden'), true);

      await hErr.elements.get('map-retry-btn').click();
      await flushMicrotasks(20);
      assert.equal(hErr.elements.get('map-error-state').classList.contains('is-hidden'), true);
      assert.equal(hErr.elements.get('map-empty-all').classList.contains('is-hidden'), false);
      assert.equal(hErr.elements.get('stat-places').textContent, '0');
      assert.equal(hErr.elements.get('stat-journeys').textContent, '0');
      assert.equal(hErr.elements.get('stat-states').textContent, '0');
    }
    pass('Handles empty journeys state, API errors, and Retry recovery cleanly');

    // 4. Journeys exist WITHOUT coordinates -> shows #atlas-no-coords-state, zero pins created, unlocated list + detail panel work
    const createJourney = async (client, payload) => {
      const r = await client.fetchWithAuth(`${BASE_URL}/api/journeys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5500' },
        body: JSON.stringify(payload),
      });
      assert.equal(r.status, 201);
      return (await r.json()).journey;
    };

    const jAUnlocated = await createJourney(userA, {
      title: 'Hampi Ruins Walk',
      destination: 'Hampi',
      country: 'India',
      startDate: '2026-01-04',
      endDate: '2026-01-06',
      description: 'Granite boulders along the Tungabhadra river.',
    });

    {
      const hNoCoords = buildMapHarness({ cookieJar: userA.jar });
      await hNoCoords.bootPage();

      assert.equal(hNoCoords.elements.get('map-workspace').classList.contains('is-hidden'), false);
      assert.equal(hNoCoords.elements.get('atlas-no-coords-state').classList.contains('is-hidden'), false);
      assert.equal(hNoCoords.elements.get('atlas-markers-layer').children.length, 0);
      assert.equal(hNoCoords.elements.get('atlas-route-path').getAttribute('d'), '');
      assert.equal(hNoCoords.elements.get('atlas-mode-badge').textContent, 'No saved coordinates yet');
      assert.equal(hNoCoords.elements.get('unlocated-journeys-section').classList.contains('is-hidden'), false);
      assert.equal(hNoCoords.elements.get('unlocated-journeys-list').children.length, 1);
      assert.equal(hNoCoords.elements.get('detail-title').textContent, 'Hampi');
      assert.equal(hNoCoords.elements.get('detail-state').textContent, 'India');
      assert.equal(hNoCoords.elements.get('detail-view-journey').href, `album.html?id=${jAUnlocated.id}`);
    }
    pass('Shows clean no-coordinates fallback without inventing pins when saved coordinates are null');

    // 5-9. Mixed dataset: add 2 located journeys + cover photo for User A and 1 private located journey for User B
    const jALocated1 = await createJourney(userA, {
      title: 'Leh Winter Pass',
      destination: 'Leh',
      state: 'Ladakh',
      country: 'India',
      latitude: 34.1526,
      longitude: 77.5771,
      description: 'Crisp mountain air in Leh valley.',
    });
    const coverFd = new FormData();
    coverFd.append('coverImage', makeFakeImageFile('leh-cover.jpg', 'image/jpeg', 320));
    const coverUpRes = await userA.fetchWithAuth(`${BASE_URL}/api/journeys/${jALocated1.id}/cover`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5500' },
      body: coverFd,
    });
    assert.equal(coverUpRes.status, 200);
    const lehCoverPath = (await coverUpRes.json()).journey.coverImagePath;
    extraDiskFilesToCleanup.add(path.join(backendRoot, lehCoverPath.replace(/^\/+/, '')));

    const jALocatedZeroCoords = await createJourney(userA, {
      title: 'Equator Crossing',
      destination: 'Quito Ridge',
      state: 'Pichincha',
      country: 'Ecuador',
      latitude: 0,
      longitude: 0,
    });

    // User B journey with coordinates must never leak to User A
    const jBPrivate = await createJourney(userB, {
      title: 'User B Alpine Secret',
      destination: 'Zermatt',
      state: 'Valais',
      country: 'Switzerland',
      latitude: 46.0207,
      longitude: 7.7491,
    });

    {
      const h = buildMapHarness({ cookieJar: userA.jar });
      await h.bootPage();

      // Statistics strictly match User A's 3 journeys (Hampi, Leh, Quito Ridge; 2 states: Ladakh, Pichincha)
      assert.equal(h.elements.get('stat-places').textContent, '3');
      assert.equal(h.elements.get('stat-journeys').textContent, '3');
      assert.equal(h.elements.get('stat-states').textContent, '2');

      // Only 2 journeys have coordinates -> 2 pins only, route connects 2 points, 1 unlocated chip
      assert.equal(h.elements.get('atlas-no-coords-state').classList.contains('is-hidden'), true);
      const markers = h.elements.get('atlas-markers-layer').children;
      assert.equal(markers.length, 2, 'Only journeys with valid lat/lng should render map pins');
      assert.equal(
        markers.some(
          (m) =>
            m.children[1].textContent.includes('Zermatt') ||
            m.children[1].textContent.includes('Manali')
        ),
        false
      );
      assert.notEqual(h.elements.get('atlas-route-path').getAttribute('d'), '');
      assert.equal(h.elements.get('unlocated-journeys-list').children.length, 1);

      // Verify exact equirectangular coordinates on Ecuador (0, 0) pin -> (50%, 50%)
      const equatorPin = markers.find(
        (m) => m.getAttribute('data-dest-id') === String(jALocatedZeroCoords.id)
      );
      assert(equatorPin);
      assert.equal(equatorPin.children[1].textContent, 'Quito Ridge');
      assert.equal(equatorPin.style.left, '50%');
      assert.equal(equatorPin.style.top, '50%');

      // Select Leh pin -> detail card displays cover photo via resolveMediaUrl & album link; second click navigates!
      const lehPin = markers.find(
        (m) => m.getAttribute('data-dest-id') === String(jALocated1.id)
      );
      assert(lehPin);
      assert.equal(lehPin.children[1].textContent, 'Leh');
      if (!lehPin.classList.contains('is-selected')) {
        await lehPin.click();
      }
      assert.equal(h.elements.get('detail-title').textContent, 'Leh');
      assert.equal(h.elements.get('detail-photo').hidden, false);
      assert.equal(h.elements.get('detail-photo').src, `http://localhost:5000${lehCoverPath}`);
      assert.equal(h.elements.get('detail-view-journey').href, `album.html?id=${jALocated1.id}`);

      // Click already-selected Leh pin -> navigates to album.html?id=<jALocated1.id>
      const currentLehPin = h.elements
        .get('atlas-markers-layer')
        .children.find((m) => m.getAttribute('data-dest-id') === String(jALocated1.id));
      await currentLehPin.click();
      assert.equal(h.window.redirects[0], `album.html?id=${jALocated1.id}`);

      // Search & journey filter + empty search + reset
      h.elements.get('map-search').value = 'Hampi';
      await h.elements.get('map-search').dispatchEvent({ type: 'input' });
      assert.equal(h.elements.get('map-results-count').textContent, 'Showing 1 of 3 journeys');
      assert.equal(h.elements.get('atlas-markers-layer').children.length, 0);
      assert.equal(h.elements.get('atlas-no-coords-state').classList.contains('is-hidden'), false);
      assert.equal(h.elements.get('destinations-grid').children.length, 1);
      assert.equal(
        h.elements.get('destinations-grid').children[0].querySelector('a').href,
        `album.html?id=${jAUnlocated.id}`
      );

      // Journey filter dropdown
      await h.elements.get('map-reset-btn').click();
      h.elements.get('map-journey-filter').value = String(jALocated1.id);
      await h.elements.get('map-journey-filter').dispatchEvent({ type: 'change' });
      assert.equal(h.elements.get('atlas-markers-layer').children.length, 1);
      assert.equal(h.elements.get('unlocated-journeys-section').classList.contains('is-hidden'), true);

      // Non-matching search -> #map-empty-state
      h.elements.get('map-search').value = 'Atlantis';
      await h.elements.get('map-search').dispatchEvent({ type: 'input' });
      assert.equal(h.elements.get('map-empty-state').classList.contains('is-hidden'), false);

      await h.elements.get('map-empty-reset').click();
      assert.equal(h.elements.get('map-results-count').textContent, 'Showing 3 of 3 journeys');
    }
    pass('Renders real DB coordinates/stats/covers, enforces isolation, handles (0,0) vs null, search, filters, and album links');

    const [bStill] = await pool.query('SELECT id FROM journeys WHERE id = ?', [jBPrivate.id]);
    assert.equal(bStill.length, 1);

    console.log(`ALL_TRAVEL_MAP_INTEGRATION_TESTS_PASSED (${passCount}/${passCount})`);
  } catch (err) {
    console.error('INNER_TEST_FAILURE:', err);
    throw err;
  } finally {
    serverProc.kill();
    try {
      const [coverRows] = await pool.query(
        `SELECT j.cover_image_path
         FROM journeys j
         INNER JOIN users u ON u.id = j.user_id
         WHERE u.email IN (?, ?)`,
        [USER_A_EMAIL, USER_B_EMAIL]
      );
      coverRows.forEach((r) => {
        if (r && r.cover_image_path) {
          extraDiskFilesToCleanup.add(
            path.join(backendRoot, r.cover_image_path.replace(/^\/+/, ''))
          );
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
    assert.equal(Number(postJourneyRows[0].cnt), preExistingJourneyCount);

    const postJourneyFiles = fs.existsSync(JOURNEY_UPLOADS_DIR)
      ? new Set(fs.readdirSync(JOURNEY_UPLOADS_DIR))
      : new Set();
    assert.deepEqual([...postJourneyFiles].sort(), [...preExistingJourneyFiles].sort());

    await pool.end();
  }
}

main().catch((err) => {
  console.error('TRAVEL_MAP_TEST_FAILED:', err);
  process.exit(1);
});
