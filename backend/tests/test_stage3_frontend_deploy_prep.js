const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const backendRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(backendRoot, '..');
const frontendRoot = path.join(repoRoot, 'frontend');

const { buildVerificationUrl } = require(path.join(backendRoot, 'services/emailService'));
const {
  buildFrontendDashboardUrl,
  buildFrontendLoginErrorUrl,
} = require(path.join(backendRoot, 'services/googleAuthService'));

function loadFrontendScriptsInVm({ locationObj, overrideApiBaseUrl, fetchImpl } = {}) {
  const fetchCalls = [];
  const defaultFetch = async (url, options) => {
    fetchCalls.push({ url, options });
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ status: 'ok', user: null });
      },
    };
  };

  const sandbox = {
    URL,
    URLSearchParams,
    console,
    FormData,
    location: locationObj,
    fetch: fetchImpl || defaultFetch,
    document: {
      readyState: 'complete',
      addEventListener() {},
      getElementById() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
    },
    history: {
      replaceState() {},
    },
    addEventListener() {},
  };
  sandbox.window = sandbox;
  if (overrideApiBaseUrl !== undefined) {
    sandbox.POSTCARDS_API_BASE_URL = overrideApiBaseUrl;
  }

  vm.createContext(sandbox);
  const apiCode = fs.readFileSync(path.join(frontendRoot, 'js/api.js'), 'utf8');
  vm.runInContext(apiCode, sandbox, { filename: 'frontend/js/api.js' });

  return { sandbox, fetchCalls };
}

async function testApiJsResolution() {
  // 1. Localhost with full URL (and without .hostname, matching existing VM tests)
  const localVm = loadFrontendScriptsInVm({
    locationObj: {
      origin: 'http://localhost:5500',
      href: 'http://localhost:5500/pages/dashboard.html',
    },
  });
  assert.equal(localVm.sandbox.PostcardsAPI.API_BASE_URL, 'http://localhost:5000/api');
  assert.equal(
    localVm.sandbox.PostcardsAPI.resolveMediaUrl('/uploads/memories/sample.jpg'),
    'http://localhost:5000/uploads/memories/sample.jpg'
  );
  assert.equal(
    localVm.sandbox.PostcardsAPI.resolveMediaUrl('https://res.cloudinary.com/demo/image/upload/v1/a.jpg'),
    'https://res.cloudinary.com/demo/image/upload/v1/a.jpg'
  );
  await localVm.sandbox.PostcardsAPI.get('/auth/me');
  assert.equal(localVm.fetchCalls[0].url, 'http://localhost:5000/api/auth/me');
  assert.equal(localVm.fetchCalls[0].options.credentials, 'include');

  // 2. 127.0.0.1 local dev
  const loopbackVm = loadFrontendScriptsInVm({
    locationObj: {
      origin: 'http://127.0.0.1:5500',
      hostname: '127.0.0.1',
      href: 'http://127.0.0.1:5500/pages/login.html',
    },
  });
  assert.equal(loopbackVm.sandbox.PostcardsAPI.API_BASE_URL, 'http://localhost:5000/api');

  // 3. Deployed Vercel origin -> relative /api same-origin rewrite
  const vercelVm = loadFrontendScriptsInVm({
    locationObj: {
      origin: 'https://postcards-pages.vercel.app',
      hostname: 'postcards-pages.vercel.app',
      href: 'https://postcards-pages.vercel.app/pages/dashboard.html',
    },
  });
  assert.equal(vercelVm.sandbox.PostcardsAPI.API_BASE_URL, '/api');
  assert.equal(
    vercelVm.sandbox.PostcardsAPI.resolveMediaUrl('https://res.cloudinary.com/demo/image/upload/v1/a.jpg'),
    'https://res.cloudinary.com/demo/image/upload/v1/a.jpg'
  );
  assert.equal(
    vercelVm.sandbox.PostcardsAPI.resolveMediaUrl('/uploads/memories/legacy.jpg'),
    'https://postcards-pages.vercel.app/uploads/memories/legacy.jpg'
  );
  await vercelVm.sandbox.PostcardsAPI.get('/auth/me');
  assert.equal(vercelVm.fetchCalls[0].url, '/api/auth/me');
  assert.equal(vercelVm.fetchCalls[0].options.credentials, 'include');

  // 4. Network failure message contains no hardcoded localhost:5000
  const failingVercelVm = loadFrontendScriptsInVm({
    locationObj: {
      origin: 'https://postcards-pages.vercel.app',
      hostname: 'postcards-pages.vercel.app',
      href: 'https://postcards-pages.vercel.app/pages/login.html',
    },
    fetchImpl: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  await assert.rejects(
    () => failingVercelVm.sandbox.PostcardsAPI.get('/auth/me'),
    (err) => !String(err.message).includes('localhost:5000')
  );

  // 5. Explicit override takes precedence
  const customVm = loadFrontendScriptsInVm({
    locationObj: {
      origin: 'https://postcards-pages.vercel.app',
      hostname: 'postcards-pages.vercel.app',
    },
    overrideApiBaseUrl: 'https://api.custom.example/api/',
  });
  assert.equal(customVm.sandbox.PostcardsAPI.API_BASE_URL, 'https://api.custom.example/api');
}

function testBackendFrontendPagesPathSupport() {
  // Unset FRONTEND_PAGES_PATH preserves local /frontend/pages behavior
  assert.equal(
    buildVerificationUrl('abc123', { FRONTEND_BASE_URL: 'http://localhost:5500' }),
    'http://localhost:5500/frontend/pages/verify-email.html?token=abc123'
  );
  assert.equal(
    buildFrontendDashboardUrl({ FRONTEND_BASE_URL: 'http://localhost:5500' }),
    'http://localhost:5500/frontend/pages/dashboard.html'
  );
  assert.equal(
    buildFrontendLoginErrorUrl('google_cancelled', { FRONTEND_BASE_URL: 'http://localhost:5500' }),
    'http://localhost:5500/frontend/pages/login.html?googleError=google_cancelled'
  );

  // Set FRONTEND_PAGES_PATH=/pages produces root-relative /pages URLs for Vercel frontend root
  const prodEnv = {
    FRONTEND_BASE_URL: 'https://postcards-pages.vercel.app/',
    FRONTEND_PAGES_PATH: '/pages',
  };
  assert.equal(
    buildVerificationUrl('tok999', prodEnv),
    'https://postcards-pages.vercel.app/pages/verify-email.html?token=tok999'
  );
  assert.equal(
    buildFrontendDashboardUrl(prodEnv),
    'https://postcards-pages.vercel.app/pages/dashboard.html'
  );
  assert.equal(
    buildFrontendLoginErrorUrl('google_invalid_state', prodEnv),
    'https://postcards-pages.vercel.app/pages/login.html?googleError=google_invalid_state'
  );
}

function testVercelJsonAndStaticMarkup() {
  const vercelJsonPath = path.join(frontendRoot, 'vercel.json');
  assert.equal(fs.existsSync(vercelJsonPath), true, 'frontend/vercel.json must exist');
  const vercelConfig = JSON.parse(fs.readFileSync(vercelJsonPath, 'utf8'));

  assert.ok(Array.isArray(vercelConfig.redirects));
  assert.ok(
    vercelConfig.redirects.some(
      (r) => r.source === '/' && r.destination === '/pages/index.html'
    ),
    'vercel.json must redirect / to /pages/index.html'
  );
  assert.ok(
    vercelConfig.redirects.some(
      (r) => r.source === '/frontend/pages/:path*' && r.destination === '/pages/:path*'
    ),
    'vercel.json must redirect legacy /frontend/pages/* paths'
  );

  assert.ok(Array.isArray(vercelConfig.rewrites));
  const apiRewrite = vercelConfig.rewrites.find((r) => r.source === '/api/:path*');
  assert.ok(apiRewrite, 'vercel.json must rewrite /api/:path*');
  assert.match(apiRewrite.destination, /^https:\/\/REPLACE_WITH_YOUR_RAILWAY_BACKEND_URL/);
  assert.ok(apiRewrite.destination.endsWith('/api/:path*'));

  // All HTML pages must have zero hardcoded localhost:5000 references
  const pagesDir = path.join(frontendRoot, 'pages');
  const htmlFiles = fs.readdirSync(pagesDir).filter((f) => f.endsWith('.html'));
  for (const file of htmlFiles) {
    const html = fs.readFileSync(path.join(pagesDir, file), 'utf8');
    assert.equal(
      html.includes('localhost:5000'),
      false,
      `${file} must not contain hardcoded localhost:5000`
    );
  }

  // Landing page Our Philosophy section & image preserved untouched
  const indexHtml = fs.readFileSync(path.join(pagesDir, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('Our Philosophy'));
  assert.ok(indexHtml.includes('More Than Just Photographs'));
  assert.ok(indexHtml.includes('../assets/images/philosophy-journal.jpg'));

  // Auth/API JS files must not contain hardcoded localhost:5000 error copy
  const jsFiles = fs.readdirSync(path.join(frontendRoot, 'js')).filter((f) => f.endsWith('.js'));
  for (const file of jsFiles) {
    const js = fs.readFileSync(path.join(frontendRoot, 'js', file), 'utf8');
    assert.equal(
      js.includes('verify the backend is running on http://localhost:5000'),
      false,
      `${file} must not show localhost:5000 error copy`
    );
    if (!['api.js', 'login.js', 'register.js'].includes(file)) {
      assert.equal(
        js.includes('localhost:5000'),
        false,
        `${file} must not contain localhost:5000`
      );
    }
  }
}

async function main() {
  await testApiJsResolution();
  console.log('PASS [1]: frontend/js/api.js resolves localhost:5000 locally and /api on deployed origins');

  testBackendFrontendPagesPathSupport();
  console.log('PASS [2]: emailService and googleAuthService support FRONTEND_PAGES_PATH while preserving local defaults');

  testVercelJsonAndStaticMarkup();
  console.log('PASS [3]: frontend/vercel.json, HTML/JS localhost cleanup, and landing page philosophy section verified');

  console.log('ALL_STAGE3_FRONTEND_DEPLOY_PREP_TESTS_PASSED (3/3)');
}

main().catch((err) => {
  console.error('STAGE3_TEST_FAILED:', err);
  process.exit(1);
});
