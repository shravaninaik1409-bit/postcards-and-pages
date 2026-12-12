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
const memoryCode = fs.readFileSync(path.join(rootDir, 'frontend/js/memory.js'), 'utf8');
const addMemoryCode = fs.readFileSync(path.join(rootDir, 'frontend/js/add-memory.js'), 'utf8');

const TEST_PORT = 5070;
const BASE_URL = `http://localhost:${TEST_PORT}`;
const USER_A_EMAIL = 'temp.memdetail.a@example.com';
const USER_B_EMAIL = 'temp.memdetail.b@example.com';
const MEMORY_UPLOADS_DIR = path.join(backendRoot, 'uploads', 'memories');
const TEST_TAG_SLUGS = ['winter-light', 'tea-house', 'updated-tag', 'ridge-walk'];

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
  if (sel.startsWith('[') && sel.endsWith(']')) {
    const inner = sel.slice(1, -1);
    const eqIdx = inner.indexOf('=');
    if (eqIdx === -1) return el.getAttribute && el.getAttribute(inner) !== null;
    const attrName = inner.slice(0, eqIdx).trim();
    const attrVal = inner.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    return el.getAttribute && el.getAttribute(attrName) === attrVal;
  }
  if (sel.includes('.')) {
    const parts = sel.split('.').filter(Boolean);
    return parts.every((p) => el.classList && el.classList.contains(p));
  }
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
    checked: Boolean(extra.checked),
    src: extra.src || '',
    alt: extra.alt || '',
    href: extra.href || '',
    title: '',
    loading: '',
    disabled: false,
    files: [],
    textContent: extra.textContent || '',
    _innerHTML: '',
    hidden: Boolean(extra.hidden),
    classList: createClassList(extra.classes || []),
    _className: extra.className || '',
    style: {},
    parentNode: extra.parentNode || null,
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
      const ev = Object.assign({ target: el, preventDefault() {} }, event);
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
    closest(sel) {
      let cur = el;
      while (cur) {
        if (matchesSimpleSelector(cur, sel)) return cur;
        cur = cur.parentNode || null;
      }
      return null;
    },
    querySelector(sel) {
      if (extra.customQuerySelector) {
        const res = extra.customQuerySelector(sel);
        if (res !== undefined) return res;
      }
      for (const ch of children) {
        if (matchesSimpleSelector(ch, sel)) return ch;
        const nested = ch.querySelector ? ch.querySelector(sel) : null;
        if (nested) return nested;
      }
      return null;
    },
    querySelectorAll(sel) {
      if (extra.customQuerySelectorAll) {
        const res = extra.customQuerySelectorAll(sel);
        if (res !== undefined) return res;
      }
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

function buildVmHarness({ pageName, search = '', cookieJar = new Map(), customFetchInterceptor = null }) {
  const elements = new Map();
  const docListeners = new Map();
  const bodyEl = createEl('body', { tagName: 'BODY' });
  const docEl = createEl('html', { tagName: 'HTML' });

  elements.set('dashboard-auth-gate', createEl('dashboard-auth-gate'));
  elements.set('dashboard-auth-loading', createEl('dashboard-auth-loading'));
  elements.set('dashboard-auth-error', createEl('dashboard-auth-error', { hidden: true }));
  elements.set('dashboard-auth-error-message', createEl('dashboard-auth-error-message'));
  elements.set('dashboard-retry-auth-btn', createEl('dashboard-retry-auth-btn'));
  elements.set('dashboard-shell', createEl('dashboard-shell', { hidden: true }));

  const albumLinks = [];

  if (pageName === 'memory.html') {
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
      const classes = hiddenIds.includes(id) ? ['is-hidden'] : [];
      if (id === 'delete-memory-modal') classes.push('modal-backdrop');
      const el = createEl(id, {
        classes,
        hidden: id === 'memory-photo',
        attrs: id === 'delete-memory-modal' ? { 'aria-hidden': 'true' } : {},
      });
      if (id === 'prev-memory-link' || id === 'next-memory-link') {
        const titleSpan = createEl(`${id}-title`, { classes: ['pager-title'] });
        el.appendChild(titleSpan);
        elements.set(`__${id}-title`, titleSpan);
      }
      elements.set(id, el);
      if (id === 'breadcrumb-album-link') albumLinks.push(el);
    }
    const headerBack = createEl('header-back-link', { tagName: 'A', href: 'journeys.html' });
    albumLinks.push(headerBack);
    elements.set('__headerBackLink', headerBack);

    const delModal = elements.get('delete-memory-modal');
    const delOpenBtn = createEl('del-open', {
      tagName: 'BUTTON',
      attrs: { 'data-modal-open': 'delete-memory-modal' },
    });
    const delCancelBtn = createEl('del-cancel', {
      tagName: 'BUTTON',
      parentNode: delModal,
      attrs: { 'data-modal-close': '' },
    });
    elements.set('__delOpenBtn', delOpenBtn);
    elements.set('__delCancelBtn', delCancelBtn);
  } else if (pageName === 'add-memory.html') {
    const moodRadios = [
      createEl('mood-happy', { tagName: 'INPUT', value: 'Happy' }),
      createEl('mood-peaceful', { tagName: 'INPUT', value: 'Peaceful', checked: true }),
      createEl('mood-adventurous', { tagName: 'INPUT', value: 'Adventurous' }),
      createEl('mood-nostalgic', { tagName: 'INPUT', value: 'Nostalgic' }),
      createEl('mood-excited', { tagName: 'INPUT', value: 'Excited' }),
      createEl('mood-reflective', { tagName: 'INPUT', value: 'Reflective' }),
    ];
    elements.set('__moodRadios', moodRadios);

    const formEl = createEl('add-memory-form', {
      tagName: 'FORM',
      customQuerySelector: (sel) => {
        if (sel === 'input[name="mood"]:checked') {
          return moodRadios.find((r) => r.checked) || null;
        }
        return null;
      },
      customQuerySelectorAll: (sel) => {
        if (sel === 'input[name="mood"]') return moodRadios;
        return undefined;
      },
    });
    elements.set('add-memory-form', formEl);

    const hiddenIds = [
      'add-memory-error-state',
      'add-memory-retry-btn',
      'add-memory-content',
      'existing-photos-section',
      'existing-photos-error',
      'existing-photos-empty-note',
      'memory-form-banner',
      'memory-partial-actions',
      'upload-toolbar',
      'photo-previews-grid',
      'upload-error',
      'memory-caption-error',
      'memory-title-error',
      'memory-date-error',
      'memory-location-error',
    ];
    const allIds = [
      'add-memory-loading-state',
      'add-memory-error-state',
      'add-memory-error-title',
      'add-memory-error-message',
      'add-memory-retry-btn',
      'add-memory-content',
      'memory-header-pill',
      'add-memory-page-title',
      'add-memory-page-subtitle',
      'breadcrumb-current',
      'memory-journey-prefix',
      'memory-journey-name',
      'breadcrumb-album-link',
      'existing-photos-section',
      'existing-photos-count',
      'existing-photos-error',
      'existing-photos-grid',
      'existing-photos-empty-note',
      'memory-form-banner',
      'memory-partial-actions',
      'retry-photos-upload-btn',
      'continue-to-album-link',
      'memory-photos-input',
      'choose-photos-btn',
      'add-more-photos-btn',
      'upload-empty-state',
      'upload-toolbar',
      'upload-count',
      'photo-previews-grid',
      'upload-error',
      'memory-caption',
      'caption-char-count',
      'memory-caption-error',
      'memory-story',
      'memory-title',
      'memory-title-error',
      'memory-date',
      'memory-date-error',
      'memory-location',
      'memory-location-error',
      'memory-favourite',
      'memory-tags',
      'save-memory-btn',
      'cancel-memory-link',
    ];
    for (const id of allIds) {
      const el = createEl(id, { classes: hiddenIds.includes(id) ? ['is-hidden'] : [] });
      elements.set(id, el);
      if (id === 'breadcrumb-album-link' || id === 'cancel-memory-link') {
        albumLinks.push(el);
      }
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
    querySelector(sel) {
      if (sel === '.modal-backdrop.is-open') {
        const m = elements.get('delete-memory-modal');
        return m && m.classList.contains('is-open') ? m : null;
      }
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '[data-album-link]') return albumLinks;
      if (sel === '[data-modal-open="delete-memory-modal"]' && elements.has('__delOpenBtn')) {
        return [elements.get('__delOpenBtn')];
      }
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
    addEventListener(t, fn) {
      if (!docListeners.has(t)) docListeners.set(t, []);
      docListeners.get(t).push(fn);
    },
    async dispatchEvent(ev) {
      const list = docListeners.get(ev.type) || [];
      for (const fn of list) await fn(ev);
    },
  };

  const mockedFetch = createCookieFetch(cookieJar, customFetchInterceptor);
  const windowObj = {
    location: locationObj,
    document: documentObj,
    redirects: [],
    matchMedia: () => ({ matches: true }),
    URL: {
      createObjectURL: () => 'blob:mock-edit-photo',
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
    context,
    window: windowObj,
    document: documentObj,
    elements,
    async bootPage() {
      vm.runInContext(pageName === 'memory.html' ? memoryCode : addMemoryCode, context);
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

function makeFakeImageFile(name, mimeType, sizeBytes = 320) {
  const buf = Buffer.alloc(sizeBytes, 0x33);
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
  const ph = TEST_TAG_SLUGS.map(() => '?').join(', ');
  await pool.execute(`DELETE FROM tags WHERE slug IN (${ph})`, TEST_TAG_SLUGS);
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

    const userA = await registerUser(USER_A_EMAIL, 'Memory Detail Tester A');
    const userB = await registerUser(USER_B_EMAIL, 'Memory Detail Tester B');

    const jARes = await userA.fetchWithAuth(`${BASE_URL}/api/journeys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5500' },
      body: JSON.stringify({
        title: 'Ladakh Monastery Circuit',
        destination: 'Leh',
        state: 'Ladakh',
        country: 'India',
      }),
    });
    assert.equal(jARes.status, 201);
    const journeyA = (await jARes.json()).journey;

    const jBRes = await userB.fetchWithAuth(`${BASE_URL}/api/journeys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5500' },
      body: JSON.stringify({
        title: 'User B Hidden Chapter',
        destination: 'Shillong',
        country: 'India',
      }),
    });
    assert.equal(jBRes.status, 201);
    const journeyB = (await jBRes.json()).journey;

    // Seed two memories for User A (memory1 with 3 photos, memory2 with 0 photos) & 1 for User B
    const mem1Res = await userA.fetchWithAuth(`${BASE_URL}/api/journeys/${journeyA.id}/memories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5500' },
      body: JSON.stringify({
        title: 'Thiksey Morning Chant',
        memoryDate: '2026-01-10',
        locationName: 'Thiksey Monastery, Leh',
        mood: 'Peaceful',
        shortCaption: 'Conch shells echoing across the frost.',
        story: 'Monks gathered before sunrise in saffron robes.',
        tags: ['winter-light', 'tea-house'],
        isFavourite: true,
      }),
    });
    assert.equal(mem1Res.status, 201);
    const mem1 = (await mem1Res.json()).memory;

    const fdSeed = new FormData();
    fdSeed.append('photos', makeFakeImageFile('thiksey-1.jpg', 'image/jpeg', 310));
    fdSeed.append('photos', makeFakeImageFile('thiksey-2.png', 'image/png', 320));
    fdSeed.append('photos', makeFakeImageFile('thiksey-3.webp', 'image/webp', 330));
    const seedUpRes = await userA.fetchWithAuth(`${BASE_URL}/api/memories/${mem1.id}/photos`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5500' },
      body: fdSeed,
    });
    assert.equal(seedUpRes.status, 201);
    const seededPhotos = (await seedUpRes.json()).photos;
    seededPhotos.forEach((p) => {
      extraDiskFilesToCleanup.add(path.join(backendRoot, p.filePath.replace(/^\/+/, '')));
    });

    const mem2Res = await userA.fetchWithAuth(`${BASE_URL}/api/journeys/${journeyA.id}/memories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5500' },
      body: JSON.stringify({
        title: 'Nubra Valley Dunes',
        memoryDate: '2026-01-12',
        locationName: 'Hunder Sand Dunes',
        mood: 'Adventurous',
        shortCaption: 'Silver dunes framed by snow ridges.',
      }),
    });
    assert.equal(mem2Res.status, 201);
    const mem2 = (await mem2Res.json()).memory;

    const memBRes = await userB.fetchWithAuth(`${BASE_URL}/api/journeys/${journeyB.id}/memories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5500' },
      body: JSON.stringify({
        title: 'Private Memory B',
        memoryDate: '2026-01-08',
        locationName: 'Ward Lake',
        mood: 'Peaceful',
        shortCaption: 'Private entry for User B.',
      }),
    });
    assert.equal(memBRes.status, 201);
    const memB = (await memBRes.json()).memory;

    // 1. Unauthenticated redirect check on memory.html
    {
      const unauth = buildVmHarness({
        pageName: 'memory.html',
        search: `?id=${mem1.id}`,
        cookieJar: new Map(),
      });
      await unauth.bootPage();
      assert.equal(unauth.window.redirects[0], 'login.html');
    }
    pass('Unauthenticated visitor to memory.html redirects cleanly to login.html');

    // 2. Invalid, missing, and non-owned memory IDs show #memory-not-found without sample fallback; 500 error shows Retry
    for (const badSearch of ['', '?id=manali', '?id=0', '?id=9999999', `?id=${memB.id}`]) {
      const h = buildVmHarness({
        pageName: 'memory.html',
        search: badSearch,
        cookieJar: userA.jar,
      });
      await h.bootPage();
      assert.equal(h.elements.get('memory-not-found').classList.contains('is-hidden'), false);
      assert.equal(h.elements.get('memory-detail-view').classList.contains('is-hidden'), true);
    }

    {
      let failOnce = true;
      const hErr = buildVmHarness({
        pageName: 'memory.html',
        search: `?id=${mem1.id}`,
        cookieJar: userA.jar,
        customFetchInterceptor: async (url) => {
          if (failOnce && String(url).includes(`/api/memories/${mem1.id}`)) {
            failOnce = false;
            return new Response(JSON.stringify({ status: 'error', message: 'Temporary outage' }), {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return null;
        },
      });
      await hErr.bootPage();
      assert.equal(hErr.elements.get('memory-error-state').classList.contains('is-hidden'), false);
      await hErr.elements.get('memory-retry-btn').click();
      await flushMicrotasks(20);
      assert.equal(hErr.elements.get('memory-detail-view').classList.contains('is-hidden'), false);
      assert.equal(hErr.elements.get('memory-title').textContent, 'Thiksey Morning Chant');
    }
    pass('Invalid/missing/cross-user IDs show not-found and network errors recover via Retry');

    // 3-5. Valid memory detail loads real fields, 3-photo ordered gallery, tags, favourite state, and prev/next pager
    {
      const h = buildVmHarness({
        pageName: 'memory.html',
        search: `?id=${mem1.id}`,
        cookieJar: userA.jar,
      });
      await h.bootPage();

      assert.equal(h.elements.get('memory-detail-view').classList.contains('is-hidden'), false);
      assert.equal(h.elements.get('memory-title').textContent, 'Thiksey Morning Chant');
      assert.equal(h.elements.get('memory-location').textContent, 'Thiksey Monastery, Leh');
      assert.equal(h.elements.get('memory-mood').textContent, 'Peaceful');
      assert.equal(h.elements.get('memory-story').textContent, 'Monks gathered before sunrise in saffron robes.');
      assert.equal(h.elements.get('memory-fav-btn-label').textContent, 'Saved to Favourites');
      assert.equal(h.elements.get('memory-fav-status').textContent, 'Saved in Favourites');
      assert.equal(h.elements.get('edit-memory-link').href, `add-memory.html?mode=edit&id=${mem1.id}`);
      assert.equal(h.elements.get('memory-journey-link').href, `album.html?id=${journeyA.id}`);
      assert.equal(h.elements.get('__headerBackLink').href, `album.html?id=${journeyA.id}`);

      const renderedTags = h.elements.get('memory-tags-list').children.map((c) => c.textContent);
      assert.deepEqual(renderedTags.sort(), ['tea-house', 'winter-light']);

      // Multi-photo gallery in order 0, 1, 2
      assert.equal(h.elements.get('memory-photo').hidden, false);
      assert.equal(
        h.elements.get('memory-photo').src,
        `http://localhost:5000${seededPhotos[0].filePath}`
      );
      assert.equal(h.elements.get('memory-gallery-strip').classList.contains('is-hidden'), false);
      const thumbs = h.elements.get('memory-thumbs-row').children;
      assert.equal(thumbs.length, 3);
      assert.equal(thumbs[0].classList.contains('is-active'), true);

      // Select photo 2
      await thumbs[1].click();
      assert.equal(
        h.elements.get('memory-photo').src,
        `http://localhost:5000${seededPhotos[1].filePath}`
      );
      assert.equal(thumbs[1].classList.contains('is-active'), true);
      assert.match(h.elements.get('memory-gallery-count').textContent, /Viewing 2 of 3/);

      // Prev / Next navigation (first memory -> prev disabled, next = mem2)
      assert.equal(h.elements.get('prev-memory-link').classList.contains('is-disabled'), true);
      assert.equal(h.elements.get('next-memory-link').href, `memory.html?id=${mem2.id}`);
      assert.equal(h.elements.get('__next-memory-link-title').textContent, 'Nubra Valley Dunes');
    }

    // Also verify 0-photo memory shows placeholder cleanly & prevMemory points to mem1
    {
      const h2 = buildVmHarness({
        pageName: 'memory.html',
        search: `?id=${mem2.id}`,
        cookieJar: userA.jar,
      });
      await h2.bootPage();
      assert.equal(h2.elements.get('memory-photo').hidden, true);
      assert.equal(h2.elements.get('memory-photo-placeholder').classList.contains('is-hidden'), false);
      assert.equal(h2.elements.get('memory-gallery-strip').classList.contains('is-hidden'), true);
      assert.equal(h2.elements.get('prev-memory-link').href, `memory.html?id=${mem1.id}`);
      assert.equal(h2.elements.get('next-memory-link').classList.contains('is-disabled'), true);
    }
    pass('Displays real memory fields, multi-photo gallery selection, 0-photo placeholder, tags, and prev/next links');

    // 6-8. Edit mode loads details, preserves existing photos on text update without duplicating record
    {
      const hEdit = buildVmHarness({
        pageName: 'add-memory.html',
        search: `?mode=edit&id=${mem1.id}`,
        cookieJar: userA.jar,
      });
      await hEdit.bootPage();

      assert.equal(hEdit.elements.get('add-memory-content').classList.contains('is-hidden'), false);
      assert.equal(hEdit.elements.get('add-memory-page-title').textContent, 'Edit Memory');
      assert.equal(hEdit.elements.get('save-memory-btn').textContent, 'Save Changes');
      assert.equal(hEdit.elements.get('cancel-memory-link').href, `memory.html?id=${mem1.id}`);
      assert.equal(hEdit.elements.get('memory-title').value, 'Thiksey Morning Chant');
      assert.equal(hEdit.elements.get('memory-date').value, '2026-01-10');
      assert.equal(hEdit.elements.get('memory-location').value, 'Thiksey Monastery, Leh');
      assert.equal(hEdit.elements.get('memory-favourite').checked, true);
      assert.equal(hEdit.elements.get('existing-photos-section').classList.contains('is-hidden'), false);
      assert.equal(hEdit.elements.get('existing-photos-grid').children.length, 3);
      assert.equal(hEdit.elements.get('existing-photos-count').textContent, 'Saved Photographs (3 / 10)');

      // Edit text fields without removing or adding photos
      hEdit.elements.get('memory-title').value = 'Thiksey Dawn Prayers';
      hEdit.elements.get('memory-tags').value = 'updated-tag, ridge-walk';
      await hEdit.elements.get('add-memory-form').dispatchEvent({ type: 'submit' });
      await flushMicrotasks(20);

      assert.equal(hEdit.window.redirects[0], `memory.html?id=${mem1.id}`);

      const [mRows] = await pool.query('SELECT id, title FROM memories WHERE journey_id = ? ORDER BY id ASC', [
        journeyA.id,
      ]);
      assert.equal(mRows.length, 2, 'Edit must NOT create a duplicate memory');
      assert.equal(mRows[0].id, mem1.id);
      assert.equal(mRows[0].title, 'Thiksey Dawn Prayers');

      const [pRows] = await pool.query('SELECT id FROM memory_photos WHERE memory_id = ?', [mem1.id]);
      assert.equal(pRows.length, 3, 'Existing photos must be preserved when editing text fields');
    }
    pass('Edit mode populates existing fields & photos, updates existing record without duplicating or losing photos');

    // 9-11. Edit photo removal (DELETE /photos/:photoId), resequencing, partial failure retry, and adding new photos
    {
      let failPostUploadOnce = true;
      const hEdit2 = buildVmHarness({
        pageName: 'add-memory.html',
        search: `?mode=edit&id=${mem1.id}`,
        cookieJar: userA.jar,
        customFetchInterceptor: async (url, opts) => {
          if (
            failPostUploadOnce &&
            String(url).includes(`/api/memories/${mem1.id}/photos`) &&
            (opts.method || 'GET').toUpperCase() === 'POST'
          ) {
            failPostUploadOnce = false;
            return new Response(
              JSON.stringify({ status: 'error', message: 'Simulated edit upload drop' }),
              { status: 500, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return null;
        },
      });
      await hEdit2.bootPage();

      // Remove photo index 0 (primary photo) explicitly
      const firstPhotoCard = hEdit2.elements.get('existing-photos-grid').children[0];
      const removeBtn = firstPhotoCard.querySelector('.preview-remove-btn');
      await removeBtn.click();
      await flushMicrotasks(20);

      assert.equal(hEdit2.elements.get('existing-photos-grid').children.length, 2);
      assert.equal(hEdit2.elements.get('existing-photos-count').textContent, 'Saved Photographs (2 / 10)');

      const deletedDiskPath = path.join(backendRoot, seededPhotos[0].filePath.replace(/^\/+/, ''));
      assert.equal(fs.existsSync(deletedDiskPath), false, 'Removed photo file must be unlinked');

      const [afterRemoveRows] = await pool.query(
        'SELECT id, display_order FROM memory_photos WHERE memory_id = ? ORDER BY display_order ASC',
        [mem1.id]
      );
      assert.deepEqual(
        afterRemoveRows.map((r) => ({ id: r.id, order: r.display_order })),
        [
          { id: seededPhotos[1].id, order: 0 },
          { id: seededPhotos[2].id, order: 1 },
        ]
      );

      // Queue 2 new photographs; test partial upload failure then retry via Retry button
      const photoInput = hEdit2.elements.get('memory-photos-input');
      photoInput.files = [
        makeFakeImageFile('added-1.jpg', 'image/jpeg', 300),
        makeFakeImageFile('added-2.gif', 'image/gif', 300),
      ];
      await photoInput.dispatchEvent({ type: 'change' });

      await hEdit2.elements.get('add-memory-form').dispatchEvent({ type: 'submit' });
      await flushMicrotasks(20);

      assert.equal(hEdit2.window.redirects.length, 0);
      assert.equal(hEdit2.elements.get('memory-partial-actions').classList.contains('is-hidden'), false);
      assert.equal(hEdit2.elements.get('continue-to-album-link').href, `memory.html?id=${mem1.id}`);

      await hEdit2.elements.get('retry-photos-upload-btn').click();
      await flushMicrotasks(20);
      assert.equal(hEdit2.window.redirects[0], `memory.html?id=${mem1.id}`);

      const [afterAddRows] = await pool.query(
        'SELECT file_path, display_order FROM memory_photos WHERE memory_id = ? ORDER BY display_order ASC',
        [mem1.id]
      );
      assert.equal(afterAddRows.length, 4);
      assert.deepEqual(afterAddRows.map((r) => r.display_order), [0, 1, 2, 3]);
      afterAddRows.forEach((p) => {
        const diskP = path.join(backendRoot, p.file_path.replace(/^\/+/, ''));
        assert.equal(fs.existsSync(diskP), true);
        extraDiskFilesToCleanup.add(diskP);
      });
    }
    pass('Removes photo with order resequencing, adds 2 photos, and recovers partial upload failure cleanly');

    // 12. Favourite toggle handles error without mutating UI, persists after fresh page load, leaves journey fav untouched
    {
      let failFavOnce = true;
      const hFav = buildVmHarness({
        pageName: 'memory.html',
        search: `?id=${mem1.id}`,
        cookieJar: userA.jar,
        customFetchInterceptor: async (url) => {
          if (failFavOnce && String(url).includes('/favourite')) {
            failFavOnce = false;
            return new Response(JSON.stringify({ status: 'error', message: 'Simulated fav failure' }), {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return null;
        },
      });
      await hFav.bootPage();

      // Click fav while simulated 500 -> UI remains Saved
      await hFav.elements.get('memory-fav-btn').click();
      await flushMicrotasks(15);
      assert.equal(hFav.elements.get('memory-fav-btn-label').textContent, 'Saved to Favourites');
      assert.equal(hFav.elements.get('memory-status-banner').classList.contains('is-hidden'), false);

      // Click fav again -> succeeds (toggles to false)
      await hFav.elements.get('memory-fav-btn').click();
      await flushMicrotasks(15);
      assert.equal(hFav.elements.get('memory-fav-btn-label').textContent, 'Add to Favourites');

      // Verify persisted on fresh page load ("refresh") and journey.is_favourite stayed 0
      const hReload = buildVmHarness({
        pageName: 'memory.html',
        search: `?id=${mem1.id}`,
        cookieJar: userA.jar,
      });
      await hReload.bootPage();
      assert.equal(hReload.elements.get('memory-fav-btn-label').textContent, 'Add to Favourites');
      assert.equal(hReload.elements.get('memory-fav-status').textContent, 'Not in Favourites');

      const [jRows] = await pool.query('SELECT is_favourite FROM journeys WHERE id = ?', [journeyA.id]);
      assert.equal(Number(jRows[0].is_favourite), 0);
    }
    pass('Favourite toggle handles errors accurately, persists across refresh, and leaves journey favourite unchanged');

    // 13-14. Delete confirmation modal open/cancel, failed delete retains page, confirmed delete redirects to album & cleans files
    {
      let failDelOnce = true;
      const [mem1PhotosBeforeDel] = await pool.query(
        'SELECT file_path FROM memory_photos WHERE memory_id = ?',
        [mem1.id]
      );
      const diskPathsBeforeDel = mem1PhotosBeforeDel.map((r) =>
        path.join(backendRoot, r.file_path.replace(/^\/+/, ''))
      );

      const hDel = buildVmHarness({
        pageName: 'memory.html',
        search: `?id=${mem1.id}`,
        cookieJar: userA.jar,
        customFetchInterceptor: async (url, opts) => {
          if (
            failDelOnce &&
            String(url).includes(`/api/memories/${mem1.id}`) &&
            (opts.method || 'GET').toUpperCase() === 'DELETE'
          ) {
            failDelOnce = false;
            return new Response(JSON.stringify({ status: 'error', message: 'Simulated delete error' }), {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return null;
        },
      });
      await hDel.bootPage();

      // Open modal -> cancel -> DB intact
      await hDel.document.dispatchEvent({ type: 'click', target: hDel.elements.get('__delOpenBtn') });
      assert.equal(hDel.elements.get('delete-memory-modal').classList.contains('is-open'), true);
      await hDel.document.dispatchEvent({ type: 'click', target: hDel.elements.get('__delCancelBtn') });
      assert.equal(hDel.elements.get('delete-memory-modal').classList.contains('is-open'), false);

      // Re-open -> confirm while failing -> page retained, modal error displayed
      await hDel.document.dispatchEvent({ type: 'click', target: hDel.elements.get('__delOpenBtn') });
      await hDel.elements.get('confirm-delete-memory-btn').click();
      await flushMicrotasks(15);
      assert.equal(hDel.window.redirects.length, 0);
      assert.equal(hDel.elements.get('delete-memory-error').classList.contains('is-hidden'), false);

      // Confirm again -> succeeds -> closes modal, redirects to album.html?id=<journeyA.id>, deletes photos from disk, preserves journey & sibling memory!
      await hDel.elements.get('confirm-delete-memory-btn').click();
      await flushMicrotasks(20);
      assert.equal(hDel.elements.get('delete-memory-modal').classList.contains('is-open'), false);
      assert.equal(hDel.window.redirects[0], `album.html?id=${journeyA.id}`);

      const [remMem1] = await pool.query('SELECT id FROM memories WHERE id = ?', [mem1.id]);
      const [remJourneyA] = await pool.query('SELECT id FROM journeys WHERE id = ?', [journeyA.id]);
      const [remMem2] = await pool.query('SELECT id FROM memories WHERE id = ?', [mem2.id]);
      assert.equal(remMem1.length, 0);
      assert.equal(remJourneyA.length, 1);
      assert.equal(remMem2.length, 1);

      diskPathsBeforeDel.forEach((p) => {
        assert.equal(fs.existsSync(p), false, `Deleted memory photo must be cleaned from disk: ${p}`);
      });
    }
    pass('Delete modal confirmation handles errors, redirects to parent album, cascades DB, and cleans up files');

    console.log(`ALL_MEMORY_DETAIL_AND_EDIT_FRONTEND_TESTS_PASSED (${passCount}/${passCount})`);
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
  console.error('MEMORY_DETAIL_INTEGRATION_TEST_FAILED:', err);
  process.exit(1);
});
