const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const backendRoot = path.resolve(__dirname, '..');
require(path.join(backendRoot, 'node_modules/dotenv')).config({
  path: path.join(backendRoot, '.env'),
});
const { pool } = require(path.join(backendRoot, 'config/db'));

const TEST_PORT = 5064;
const BASE_URL = `http://localhost:${TEST_PORT}`;

const USER_A_EMAIL = 'temp.journeys.a@example.com';
const USER_B_EMAIL = 'temp.journeys.b@example.com';
const TEST_TAG_SLUG = 'temp-journey-cascade-tag';

function createCookieClient() {
  const jar = new Map();

  async function request(method, urlPath, body) {
    const headers = { Origin: 'http://localhost:5500' };
    if (jar.size > 0) {
      headers.Cookie = Array.from(jar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    }
    const fetchOpts = { method, headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      fetchOpts.body = JSON.stringify(body);
    }

    const res = await fetch(`${BASE_URL}${urlPath}`, fetchOpts);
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
        const name = first.slice(0, eq).trim();
        const val = first.slice(eq + 1).trim();
        if (!val || /Expires=Thu, 01 Jan 1970/i.test(sc) || /Max-Age=0/i.test(sc)) {
          jar.delete(name);
        } else {
          jar.set(name, val);
        }
      }
    }

    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    return { status: res.status, data };
  }

  return {
    get: (p) => request('GET', p),
    post: (p, b) => request('POST', p, b),
    put: (p, b) => request('PUT', p, b),
    patch: (p, b) => request('PATCH', p, b),
    del: (p) => request('DELETE', p),
  };
}

async function waitForServerHealth(port) {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`http://localhost:${port}/api/health/db`);
      if (res.ok) {
        const data = await res.json();
        if (data.database === 'connected') return;
      }
    } catch (_e) {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for server on port ${port}`);
}

async function cleanupTestData() {
  await pool.execute('DELETE FROM users WHERE email IN (?, ?)', [USER_A_EMAIL, USER_B_EMAIL]);
  await pool.execute('DELETE FROM tags WHERE slug = ?', [TEST_TAG_SLUG]);
}

async function main() {
  await cleanupTestData();

  const serverProc = spawn(process.execPath, [path.join(backendRoot, 'server.js')], {
    env: Object.assign({}, process.env, {
      PORT: String(TEST_PORT),
      NODE_ENV: 'test',
      EMAIL_TEST_TRANSPORT: 'json',
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let serverLogs = '';
  serverProc.stdout.on('data', (c) => { serverLogs += c.toString(); });
  serverProc.stderr.on('data', (c) => { serverLogs += c.toString(); });

  try {
    await waitForServerHealth(TEST_PORT);

    const anon = createCookieClient();
    const clientA = createCookieClient();
    const clientB = createCookieClient();

    // -----------------------------------------------------------------------
    // 1. Health endpoints
    // -----------------------------------------------------------------------
    const h1 = await anon.get('/api/health');
    assert.equal(h1.status, 200);
    assert.equal(h1.data.status, 'ok');

    const h2 = await anon.get('/api/health/db');
    assert.equal(h2.status, 200);
    assert.equal(h2.data.database, 'connected');

    // -----------------------------------------------------------------------
    // 2. Unauthenticated access returns 401 across all 6 endpoints
    // -----------------------------------------------------------------------
    for (const [method, urlPath, body] of [
      ['get', '/api/journeys'],
      ['post', '/api/journeys', { title: 'Unauthed', destination: 'Goa', country: 'India' }],
      ['get', '/api/journeys/1'],
      ['put', '/api/journeys/1', { title: 'Unauthed', destination: 'Goa', country: 'India' }],
      ['patch', '/api/journeys/1/favourite', { isFavourite: true }],
      ['del', '/api/journeys/1'],
    ]) {
      const res = await anon[method](urlPath, body);
      assert.equal(res.status, 401, `Expected 401 for unauthenticated ${method.toUpperCase()} ${urlPath}`);
    }

    // -----------------------------------------------------------------------
    // 3. Register User A and User B
    // -----------------------------------------------------------------------
    const regA = await clientA.post('/api/auth/register', {
      fullName: 'Journey Tester A',
      email: USER_A_EMAIL,
      password: 'Password123',
      confirmPassword: 'Password123',
      terms: true,
    });
    assert.equal(regA.status, 201);
    const userAId = regA.data.user.id;
    await pool.execute(
      'UPDATE users SET email_verified = 1, email_verified_at = UTC_TIMESTAMP(), verification_token_hash = NULL, verification_token_expires_at = NULL WHERE id = ?',
      [userAId]
    );
    const loginA = await clientA.post('/api/auth/login', {
      email: USER_A_EMAIL,
      password: 'Password123',
    });
    assert.equal(loginA.status, 200);

    const regB = await clientB.post('/api/auth/register', {
      fullName: 'Journey Tester B',
      email: USER_B_EMAIL,
      password: 'Password123',
      confirmPassword: 'Password123',
      terms: true,
    });
    assert.equal(regB.status, 201);
    const userBId = regB.data.user.id;
    await pool.execute(
      'UPDATE users SET email_verified = 1, email_verified_at = UTC_TIMESTAMP(), verification_token_hash = NULL, verification_token_expires_at = NULL WHERE id = ?',
      [userBId]
    );
    const loginB = await clientB.post('/api/auth/login', {
      email: USER_B_EMAIL,
      password: 'Password123',
    });
    assert.equal(loginB.status, 200);

    // Empty account receives 200 with []
    const emptyB = await clientB.get('/api/journeys');
    assert.equal(emptyB.status, 200);
    assert.deepEqual(emptyB.data.journeys, []);

    // -----------------------------------------------------------------------
    // 4. Create Validation & Security Checks
    // -----------------------------------------------------------------------
    // Missing required fields
    const missingRes = await clientA.post('/api/journeys', {});
    assert.equal(missingRes.status, 400);
    assert.ok(missingRes.data.errors.title);
    assert.ok(missingRes.data.errors.destination);
    assert.ok(missingRes.data.errors.country);

    // Non-string fields rejected
    const nonStringRes = await clientA.post('/api/journeys', {
      title: { bad: true },
      destination: ['Goa'],
      country: 123,
    });
    assert.equal(nonStringRes.status, 400);
    assert.ok(nonStringRes.data.errors.title);
    assert.ok(nonStringRes.data.errors.destination);
    assert.ok(nonStringRes.data.errors.country);

    // Text exceeding column limits
    const tooLongRes = await clientA.post('/api/journeys', {
      title: 'A'.repeat(151),
      destination: 'B'.repeat(151),
      country: 'C'.repeat(101),
      state: 'D'.repeat(101),
    });
    assert.equal(tooLongRes.status, 400);
    assert.ok(tooLongRes.data.errors.title);
    assert.ok(tooLongRes.data.errors.destination);
    assert.ok(tooLongRes.data.errors.country);
    assert.ok(tooLongRes.data.errors.state);

    // Invalid calendar dates
    for (const badDate of ['2026-02-30', '2025-02-29', '2026-13-01', '12-06-2026']) {
      const r = await clientA.post('/api/journeys', {
        title: 'Date Test',
        destination: 'Manali',
        country: 'India',
        startDate: badDate,
      });
      assert.equal(r.status, 400, `Expected 400 for invalid startDate ${badDate}`);
      assert.ok(r.data.errors.startDate);
    }

    // End date without start date
    const endWithoutStart = await clientA.post('/api/journeys', {
      title: 'Date Test',
      destination: 'Manali',
      country: 'India',
      endDate: '2026-06-15',
    });
    assert.equal(endWithoutStart.status, 400);
    assert.ok(endWithoutStart.data.errors.endDate);

    // End date earlier than start date
    const reversedDates = await clientA.post('/api/journeys', {
      title: 'Date Test',
      destination: 'Manali',
      country: 'India',
      startDate: '2026-06-20',
      endDate: '2026-06-10',
    });
    assert.equal(reversedDates.status, 400);
    assert.ok(reversedDates.data.errors.endDate);

    // Invalid coordinates
    for (const badCoord of [
      { latitude: -91, longitude: 10 },
      { latitude: 91, longitude: 10 },
      { latitude: 10, longitude: -181 },
      { latitude: 10, longitude: 181 },
      { latitude: 'not-a-num', longitude: 10 },
      { latitude: 10, longitude: {} },
    ]) {
      const r = await clientA.post('/api/journeys', {
        title: 'Coord Test',
        destination: 'Manali',
        country: 'India',
        ...badCoord,
      });
      assert.equal(r.status, 400);
      assert.ok(r.data.errors.latitude || r.data.errors.longitude);
    }

    // Valid creation + forged user_id / userId / is_favourite / cover_image_path ignored
    const todayStr = new Date().toISOString().slice(0, 10);
    const createA1 = await clientA.post('/api/journeys', {
      title: '  Mountain Escape  ',
      destination: '  Manali  ',
      state: '  Himachal Pradesh  ',
      country: '  India  ',
      startDate: todayStr,
      endDate: todayStr,
      description: '  Pine trails & misty mornings  ',
      latitude: 32.2432,
      longitude: 77.1892,
      user_id: userBId,
      userId: userBId,
      is_favourite: 1,
      isFavourite: true,
      cover_image_path: '/uploads/forged.jpg',
      coverImagePath: '/uploads/forged.jpg',
    });
    assert.equal(createA1.status, 201);
    const j1 = createA1.data.journey;
    assert.equal(j1.userId, userAId);
    assert.equal(j1.title, 'Mountain Escape');
    assert.equal(j1.destination, 'Manali');
    assert.equal(j1.state, 'Himachal Pradesh');
    assert.equal(j1.country, 'India');
    assert.equal(j1.isFavourite, false);
    assert.equal(j1.coverImagePath, null);
    assert.equal(j1.memoryCount, 0);
    assert.equal(j1.photoCount, 0);

    // Old journey (> 90 days ago) for recent/sort/search tests
    const createA2 = await clientA.post('/api/journeys', {
      title: 'Alpine 100% Winter',
      destination: 'Zermatt',
      country: 'Switzerland',
      startDate: '2024-01-10',
      endDate: '2024-01-14',
      description: '',
      latitude: '',
      longitude: '',
    });
    assert.equal(createA2.status, 201);
    const j2 = createA2.data.journey;
    assert.equal(j2.description, null);
    assert.equal(j2.latitude, null);

    // User B journey (must stay isolated from User A)
    const createB1 = await clientB.post('/api/journeys', {
      title: 'User B Coastal Trip',
      destination: 'Goa',
      country: 'India',
    });
    assert.equal(createB1.status, 201);
    const jB = createB1.data.journey;

    // -----------------------------------------------------------------------
    // 5. Multi-photo Memory & Photo Count Non-Overcounting Check
    // -----------------------------------------------------------------------
    const [m1Res] = await pool.execute(
      'INSERT INTO memories (journey_id, user_id, title, memory_date, location_name, short_caption) VALUES (?, ?, ?, ?, ?, ?)',
      [j1.id, userAId, 'First Morning', '2026-12-01', 'Solang', 'Cold air']
    );
    const [m2Res] = await pool.execute(
      'INSERT INTO memories (journey_id, user_id, title, memory_date, location_name, short_caption) VALUES (?, ?, ?, ?, ?, ?)',
      [j1.id, userAId, 'River Dusk', '2026-12-02', 'Beas River', 'Lantern glow']
    );
    const mem1Id = m1Res.insertId;
    const mem2Id = m2Res.insertId;

    // Insert 3 photos on Memory 1 and 2 photos on Memory 2 -> 2 memories, 5 photos total
    for (let i = 0; i < 3; i += 1) {
      await pool.execute(
        'INSERT INTO memory_photos (memory_id, user_id, file_path, mime_type, display_order) VALUES (?, ?, ?, ?, ?)',
        [mem1Id, userAId, `/uploads/memories/test-a-${i}.jpg`, 'image/jpeg', i]
      );
    }
    for (let i = 0; i < 2; i += 1) {
      await pool.execute(
        'INSERT INTO memory_photos (memory_id, user_id, file_path, mime_type, display_order) VALUES (?, ?, ?, ?, ?)',
        [mem2Id, userAId, `/uploads/memories/test-b-${i}.png`, 'image/png', i]
      );
    }

    // Add tag + memory_tag + favourite to also test ON DELETE CASCADE later
    const [tagRes] = await pool.execute(
      'INSERT INTO tags (name, slug) VALUES (?, ?)',
      ['Cascade Tag', TEST_TAG_SLUG]
    );
    await pool.execute('INSERT INTO memory_tags (memory_id, tag_id) VALUES (?, ?)', [
      mem1Id,
      tagRes.insertId,
    ]);
    await pool.execute('INSERT INTO favourites (user_id, memory_id) VALUES (?, ?)', [
      userAId,
      mem1Id,
    ]);

    const getJ1WithCounts = await clientA.get(`/api/journeys/${j1.id}`);
    assert.equal(getJ1WithCounts.status, 200);
    assert.equal(getJ1WithCounts.data.journey.memoryCount, 2);
    assert.equal(getJ1WithCounts.data.journey.photoCount, 5);

    // -----------------------------------------------------------------------
    // 6. Retrieve, Search, Filter, Sort & Ownership Isolation
    // -----------------------------------------------------------------------
    // List isolated per user
    const listA = await clientA.get('/api/journeys');
    assert.equal(listA.status, 200);
    assert.equal(listA.data.journeys.length, 2);
    assert.ok(listA.data.journeys.every((j) => j.userId === userAId));

    const listB = await clientB.get('/api/journeys');
    assert.equal(listB.status, 200);
    assert.equal(listB.data.journeys.length, 1);
    assert.equal(listB.data.journeys[0].id, jB.id);

    // Literal '%' search escaping
    const pctSearch = await clientA.get('/api/journeys?search=100%25');
    assert.equal(pctSearch.status, 200);
    assert.equal(pctSearch.data.journeys.length, 1);
    assert.equal(pctSearch.data.journeys[0].id, j2.id);

    // Filter recent (only j1 within last 90 days)
    const recentList = await clientA.get('/api/journeys?filter=recent');
    assert.equal(recentList.status, 200);
    assert.deepEqual(recentList.data.journeys.map((j) => j.id), [j1.id]);

    // Sort oldest & alphabetical
    const oldestList = await clientA.get('/api/journeys?sort=oldest');
    assert.deepEqual(oldestList.data.journeys.map((j) => j.id), [j2.id, j1.id]);

    const alphaList = await clientA.get('/api/journeys?sort=alphabetical');
    assert.deepEqual(alphaList.data.journeys.map((j) => j.id), [j2.id, j1.id]);

    // Invalid IDs -> 400
    for (const badId of ['0', '-1', 'abc', '1.5', '12abc']) {
      const rGet = await clientA.get(`/api/journeys/${badId}`);
      assert.equal(rGet.status, 400, `Expected 400 on GET /${badId}`);
      const rPut = await clientA.put(`/api/journeys/${badId}`, {
        title: 'X',
        destination: 'Y',
        country: 'Z',
      });
      assert.equal(rPut.status, 400);
      const rPatch = await clientA.patch(`/api/journeys/${badId}/favourite`, { isFavourite: true });
      assert.equal(rPatch.status, 400);
      const rDel = await clientA.del(`/api/journeys/${badId}`);
      assert.equal(rDel.status, 400);
    }

    // Missing & cross-user IDs -> 404
    const notFoundGet = await clientA.get('/api/journeys/999999');
    assert.equal(notFoundGet.status, 404);
    const crossGet = await clientB.get(`/api/journeys/${j1.id}`);
    assert.equal(crossGet.status, 404);

    // -----------------------------------------------------------------------
    // 7. Favourite Endpoint (PATCH /api/journeys/:id/favourite)
    // -----------------------------------------------------------------------
    for (const badFav of ['true', 'false', 1, 0, null, undefined]) {
      const badFavRes = await clientA.patch(`/api/journeys/${j1.id}/favourite`, { isFavourite: badFav });
      assert.equal(badFavRes.status, 400);
    }

    const favTrue1 = await clientA.patch(`/api/journeys/${j1.id}/favourite`, { isFavourite: true });
    assert.equal(favTrue1.status, 200);
    assert.deepEqual(favTrue1.data.journey, { id: j1.id, isFavourite: true });

    // Repeating same value still returns 200
    const favTrueRepeat = await clientA.patch(`/api/journeys/${j1.id}/favourite`, { isFavourite: true });
    assert.equal(favTrueRepeat.status, 200);
    assert.equal(favTrueRepeat.data.journey.isFavourite, true);

    const favFilterList = await clientA.get('/api/journeys?filter=favourites');
    assert.deepEqual(favFilterList.data.journeys.map((j) => j.id), [j1.id]);

    // Cross-user favourite rejected with 404
    const crossFav = await clientB.patch(`/api/journeys/${j1.id}/favourite`, { isFavourite: false });
    assert.equal(crossFav.status, 404);

    const favFalse = await clientA.patch(`/api/journeys/${j1.id}/favourite`, { isFavourite: false });
    assert.equal(favFalse.status, 200);
    assert.equal(favFalse.data.journey.isFavourite, false);

    // Set true again before PUT test to confirm PUT does not alter is_favourite
    await clientA.patch(`/api/journeys/${j1.id}/favourite`, { isFavourite: true });

    // -----------------------------------------------------------------------
    // 8. Update Endpoint (PUT /api/journeys/:id)
    // -----------------------------------------------------------------------
    const badUpdate = await clientA.put(`/api/journeys/${j1.id}`, {
      title: '',
      destination: 'Manali',
      country: 'India',
    });
    assert.equal(badUpdate.status, 400);

    const crossUpdate = await clientB.put(`/api/journeys/${j1.id}`, {
      title: 'Hijacked',
      destination: 'Nowhere',
      country: 'None',
    });
    assert.equal(crossUpdate.status, 404);

    const validUpdate = await clientA.put(`/api/journeys/${j1.id}`, {
      title: 'Mountain Escape Revised',
      destination: 'Old Manali',
      state: '',
      country: 'India',
      startDate: '2026-11-14',
      endDate: '2026-11-19',
      description: 'Updated cedar notes',
      latitude: 32.25,
      longitude: 77.19,
      user_id: userBId,
      userId: userBId,
      is_favourite: 0,
      isFavourite: false,
      cover_image_path: '/uploads/evil.jpg',
      coverImagePath: '/uploads/evil.jpg',
    });
    assert.equal(validUpdate.status, 200);
    const updatedJ1 = validUpdate.data.journey;
    assert.equal(updatedJ1.title, 'Mountain Escape Revised');
    assert.equal(updatedJ1.destination, 'Old Manali');
    assert.equal(updatedJ1.state, null);
    assert.equal(updatedJ1.startDate, '2026-11-14');
    assert.equal(updatedJ1.endDate, '2026-11-19');
    assert.equal(updatedJ1.userId, userAId);
    assert.equal(updatedJ1.isFavourite, true, 'PUT must not overwrite is_favourite');
    assert.equal(updatedJ1.coverImagePath, null, 'PUT must not overwrite cover_image_path');

    // -----------------------------------------------------------------------
    // 9. Delete Endpoint (DELETE /api/journeys/:id) & Cascade Check
    // -----------------------------------------------------------------------
    const crossDelete = await clientB.del(`/api/journeys/${j1.id}`);
    assert.equal(crossDelete.status, 404);

    const delRes = await clientA.del(`/api/journeys/${j1.id}`);
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.deletedId, j1.id);

    // Verify cascade cleared memories, memory_photos, memory_tags, and favourites
    const [remMem] = await pool.execute('SELECT COUNT(*) AS cnt FROM memories WHERE journey_id = ?', [j1.id]);
    assert.equal(remMem[0].cnt, 0);
    const [remPhotos] = await pool.execute('SELECT COUNT(*) AS cnt FROM memory_photos WHERE memory_id IN (?, ?)', [
      mem1Id,
      mem2Id,
    ]);
    assert.equal(remPhotos[0].cnt, 0);
    const [remTags] = await pool.execute('SELECT COUNT(*) AS cnt FROM memory_tags WHERE memory_id = ?', [mem1Id]);
    assert.equal(remTags[0].cnt, 0);
    const [remFavs] = await pool.execute('SELECT COUNT(*) AS cnt FROM favourites WHERE memory_id = ?', [mem1Id]);
    assert.equal(remFavs[0].cnt, 0);

    // Deleted journey cannot be retrieved or deleted again
    const afterDelGet = await clientA.get(`/api/journeys/${j1.id}`);
    assert.equal(afterDelGet.status, 404);
    const afterDelDel = await clientA.del(`/api/journeys/${j1.id}`);
    assert.equal(afterDelDel.status, 404);

    console.log('ALL_JOURNEYS_API_TESTS_PASSED');
  } finally {
    if (serverLogs && !process.exitCode) {
      // Only print server logs on errors in catch
    }
    await cleanupTestData();
    const [remUsers] = await pool.execute('SELECT COUNT(*) AS cnt FROM users WHERE email IN (?, ?)', [
      USER_A_EMAIL,
      USER_B_EMAIL,
    ]);
    const [remTestTags] = await pool.execute('SELECT COUNT(*) AS cnt FROM tags WHERE slug = ?', [TEST_TAG_SLUG]);
    console.log(`CLEANUP_USERS_REMAINING=${remUsers[0].cnt} CLEANUP_TAGS_REMAINING=${remTestTags[0].cnt}`);
    serverProc.kill();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
