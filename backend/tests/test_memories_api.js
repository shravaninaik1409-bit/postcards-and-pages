const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const backendRoot = path.resolve(__dirname, '..');
require(path.join(backendRoot, 'node_modules/dotenv')).config({
  path: path.join(backendRoot, '.env'),
});
const { pool } = require(path.join(backendRoot, 'config/db'));
const memoriesController = require(path.join(backendRoot, 'controllers/memoriesController'));

const TEST_PORT = 5068;
const BASE_URL = `http://localhost:${TEST_PORT}`;

const USER_A_EMAIL = 'temp.memories.a@example.com';
const USER_B_EMAIL = 'temp.memories.b@example.com';
const MEMORIES_UPLOAD_DIR = path.join(backendRoot, 'uploads', 'memories');
const CREATED_TAG_SLUGS = [
  'mountain-trail',
  'morning-mist',
  'spiti-valley',
  'slow-travel',
  'cafe-notes',
];

function createCookieClient() {
  const jar = new Map();

  async function request(method, urlPath, body, isMultipart = false) {
    const headers = { Origin: 'http://localhost:5500' };
    if (jar.size > 0) {
      headers.Cookie = Array.from(jar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    }
    const fetchOpts = { method, headers };
    if (body !== undefined) {
      if (isMultipart) {
        fetchOpts.body = body;
      } else {
        headers['Content-Type'] = 'application/json';
        fetchOpts.body = JSON.stringify(body);
      }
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
        const k = first.slice(0, eq).trim();
        const v = first.slice(eq + 1).trim();
        if (!valIsEmpty(v) && !/Expires=Thu, 01 Jan 1970/i.test(sc) && !/Max-Age=0/i.test(sc)) {
          jar.set(k, v);
        } else {
          jar.delete(k);
        }
      }
    }

    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (_e) {
      data = { raw: text };
    }
    return { status: res.status, data };
  }

  return {
    get: (p) => request('GET', p),
    post: (p, b) => request('POST', p, b, false),
    postForm: (p, fd) => request('POST', p, fd, true),
    put: (p, b) => request('PUT', p, b, false),
    patch: (p, b) => request('PATCH', p, b, false),
    del: (p) => request('DELETE', p),
  };
}

function valIsEmpty(v) {
  return v === undefined || v === null || v === '';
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

function makeFakeImageFile(name, mimeType, sizeBytes = 256) {
  const buf = Buffer.alloc(sizeBytes, 0x42);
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
  if (CREATED_TAG_SLUGS.length > 0) {
    const placeholders = CREATED_TAG_SLUGS.map(() => '?').join(', ');
    await pool.execute(`DELETE FROM tags WHERE slug IN (${placeholders})`, CREATED_TAG_SLUGS);
  }
}

async function main() {
  const [preMemRows] = await pool.query('SELECT COUNT(*) AS cnt FROM memories');
  const [preJourneyRows] = await pool.query('SELECT COUNT(*) AS cnt FROM journeys');
  const preExistingMemCount = Number(preMemRows[0].cnt);
  const preExistingJourneyCount = Number(preJourneyRows[0].cnt);
  const preExistingMemoryFiles = fs.existsSync(MEMORIES_UPLOAD_DIR)
    ? new Set(fs.readdirSync(MEMORIES_UPLOAD_DIR))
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
  serverProc.stderr.on('data', (chunk) => {
    process.stderr.write(`[server-err] ${chunk}`);
  });

  let passedCount = 0;
  const pass = (label) => {
    passedCount += 1;
    console.log(`PASS [${passedCount}]: ${label}`);
  };

  try {
    await waitForServerHealth(TEST_PORT);

    // -----------------------------------------------------------------------
    // 1. All endpoints reject unauthenticated requests (401)
    // -----------------------------------------------------------------------
    {
      const anon = createCookieClient();
      const unauthChecks = [
        anon.get('/api/journeys/1/memories'),
        anon.post('/api/journeys/1/memories', {}),
        anon.get('/api/memories'),
        anon.get('/api/memories/1'),
        anon.put('/api/memories/1', {}),
        anon.del('/api/memories/1'),
        anon.post('/api/memories/1/photos', {}),
        anon.del('/api/memories/1/photos/1'),
        anon.put('/api/memories/1/tags', { tags: ['test'] }),
        anon.get('/api/favourites'),
        anon.patch('/api/memories/1/favourite', { isFavourite: true }),
      ];
      const results = await Promise.all(unauthChecks);
      results.forEach((r) => assert.equal(r.status, 401));
      pass('All memory, photo, tag, and favourite endpoints return 401 when unauthenticated');
    }

    // Register User A & User B and create journeys
    const clientA = createCookieClient();
    const regA = await clientA.post('/api/auth/register', {
      fullName: 'Memories Tester A',
      email: USER_A_EMAIL,
      password: 'Password123!',
      confirmPassword: 'Password123!',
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
      password: 'Password123!',
    });
    assert.equal(loginA.status, 200);

    const clientB = createCookieClient();
    const regB = await clientB.post('/api/auth/register', {
      fullName: 'Memories Tester B',
      email: USER_B_EMAIL,
      password: 'Password123!',
      confirmPassword: 'Password123!',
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
      password: 'Password123!',
    });
    assert.equal(loginB.status, 200);

    const jA1Res = await clientA.post('/api/journeys', {
      title: 'Spiti Autumn Loop',
      destination: 'Kaza',
      state: 'Himachal Pradesh',
      country: 'India',
    });
    assert.equal(jA1Res.status, 201);
    const jA1 = jA1Res.data.journey;

    const jA2Res = await clientA.post('/api/journeys', {
      title: 'Gokarna Coastline',
      destination: 'Gokarna',
      country: 'India',
    });
    assert.equal(jA2Res.status, 201);
    const jA2 = jA2Res.data.journey;

    const jB1Res = await clientB.post('/api/journeys', {
      title: 'User B Hidden Journey',
      destination: 'Ooty',
      country: 'India',
    });
    assert.equal(jB1Res.status, 201);
    const jB1 = jB1Res.data.journey;

    // -----------------------------------------------------------------------
    // 2. Creating a memory with valid data + ignoring spoofed user_id
    // -----------------------------------------------------------------------
    const mem1Res = await clientA.post(`/api/journeys/${jA1.id}/memories`, {
      user_id: userBId,
      userId: userBId,
      title: 'Key Monastery Dawn',
      memoryDate: '2025-10-12',
      locationName: 'Key Village, Spiti',
      mood: 'Peaceful',
      shortCaption: 'Prayer flags catching golden winter sun.',
      story: 'Butter tea on the terrace overlooking the braided river.',
      latitude: 32.2977,
      longitude: 78.0124,
      tags: 'Mountain Trail, morning mist, Spiti Valley',
      isFavourite: true,
    });
  assert.equal(mem1Res.status, 201, `mem1 create failed: ${JSON.stringify(mem1Res.data)}`);
    const mem1 = mem1Res.data.memory;
    assert.equal(mem1.userId, userAId);
    assert.equal(mem1.journeyId, jA1.id);
    assert.equal(mem1.title, 'Key Monastery Dawn');
    assert.equal(mem1.memoryDate, '2025-10-12');
    assert.equal(mem1.isFavourite, true);
    assert.equal(mem1.latitude, 32.2977);
    assert.equal(mem1.longitude, 78.0124);
    assert.deepEqual(mem1.tags, ['morning mist', 'Mountain Trail', 'Spiti Valley']);
    pass('Creates memory transactionally with tags and favourite state anchored to session user');

    // Second & third memories for chronological ordering, prev/next links, and search wildcard escaping
    const mem2Res = await clientA.post(`/api/journeys/${jA1.id}/memories`, {
      title: 'Chandratal 100% Reflection',
      memoryDate: '2025-10-14',
      locationName: 'Chandratal Lake_Camp',
      mood: 'Adventurous',
      shortCaption: 'Still alpine water under high stars.',
      tags: ['Spiti Valley'],
      isFavourite: false,
    });
    assert.equal(mem2Res.status, 201);
    const mem2 = mem2Res.data.memory;

    const mem3Res = await clientA.post(`/api/journeys/${jA2.id}/memories`, {
      title: 'Om Beach Dusk',
      memoryDate: '2026-01-05',
      locationName: 'Gokarna Shore',
      mood: 'Reflective',
      shortCaption: 'Tide marks fading along warm sand.',
    });
    assert.equal(mem3Res.status, 201);
    const mem3 = mem3Res.data.memory;

    const memBRes = await clientB.post(`/api/journeys/${jB1.id}/memories`, {
      title: 'Private Nilgiri Tea',
      memoryDate: '2025-11-01',
      locationName: 'Coonoor Hills',
      mood: 'Peaceful',
      shortCaption: 'Not visible to user A.',
      isFavourite: true,
    });
    assert.equal(memBRes.status, 201);
    const memB = memBRes.data.memory;

    // -----------------------------------------------------------------------
    // 3. Invalid dates, text lengths, moods, coordinates, and IDs
    // -----------------------------------------------------------------------
    {
      const invalidCases = [
        await clientA.post(`/api/journeys/${jA1.id}/memories`, {
          title: 'Invalid Leap Date',
          memoryDate: '2025-02-29',
          locationName: 'Kaza',
          shortCaption: 'Invalid date',
        }),
        await clientA.post(`/api/journeys/${jA1.id}/memories`, {
          title: 'Future Date',
          memoryDate: '2099-01-01',
          locationName: 'Kaza',
          shortCaption: 'Future date',
        }),
        await clientA.post(`/api/journeys/${jA1.id}/memories`, {
          title: 'x'.repeat(151),
          memoryDate: '2025-10-10',
          locationName: 'Kaza',
          shortCaption: 'Long title',
        }),
        await clientA.post(`/api/journeys/${jA1.id}/memories`, {
          title: 'Long Location',
          memoryDate: '2025-10-10',
          locationName: 'y'.repeat(181),
          shortCaption: 'Long loc',
        }),
        await clientA.post(`/api/journeys/${jA1.id}/memories`, {
          title: 'Long Caption',
          memoryDate: '2025-10-10',
          locationName: 'Kaza',
          shortCaption: 'z'.repeat(141),
        }),
        await clientA.post(`/api/journeys/${jA1.id}/memories`, {
          title: 'Long Mood',
          memoryDate: '2025-10-10',
          locationName: 'Kaza',
          shortCaption: 'Valid caption',
          mood: 'm'.repeat(41),
        }),
        await clientA.post(`/api/journeys/${jA1.id}/memories`, {
          title: 'Bad Coords',
          memoryDate: '2025-10-10',
          locationName: 'Kaza',
          shortCaption: 'Valid caption',
          latitude: 95,
        }),
        await clientA.post('/api/journeys/not-a-number/memories', {
          title: 'Valid',
          memoryDate: '2025-10-10',
          locationName: 'Kaza',
          shortCaption: 'Valid caption',
        }),
        await clientA.get('/api/memories/0'),
        await clientA.get('/api/memories?year=abcd'),
        await clientA.get('/api/memories?journeyId=abc'),
      ];
      invalidCases.forEach((r) => assert.equal(r.status, 400));
      pass('Rejects invalid dates, future dates, lengths, moods, coordinates, IDs, and filters with 400');
    }

    // -----------------------------------------------------------------------
    // 4. Creating a memory for a non-owned journey (404)
    // -----------------------------------------------------------------------
    {
      const crossCreate = await clientB.post(`/api/journeys/${jA1.id}/memories`, {
        title: 'Intruder Memory',
        memoryDate: '2025-10-10',
        locationName: 'Nowhere',
        shortCaption: 'Should be blocked',
      });
      assert.equal(crossCreate.status, 404);
      pass('Rejects creating a memory on a non-owned journey with 404');
    }

    // -----------------------------------------------------------------------
    // 5. Listing only logged-in user memories + search wildcard safety + filters
    // -----------------------------------------------------------------------
    {
      const jMems = await clientA.get(`/api/journeys/${jA1.id}/memories`);
      assert.equal(jMems.status, 200);
      assert.equal(jMems.data.memories.length, 2);
      assert.deepEqual(
        jMems.data.memories.map((m) => m.id),
        [mem1.id, mem2.id]
      );

      const crossJMems = await clientB.get(`/api/journeys/${jA1.id}/memories`);
      assert.equal(crossJMems.status, 404);

      const allA = await clientA.get('/api/memories');
      assert.equal(allA.status, 200);
      assert.equal(allA.data.memories.length, 3);
      assert.equal(allA.data.memories.some((m) => m.id === memB.id), false);

      // Search with literal '%' and '_' should only match mem2
      const pctSearch = await clientA.get('/api/memories?search=100%25');
      assert.equal(pctSearch.status, 200);
      assert.deepEqual(pctSearch.data.memories.map((m) => m.id), [mem2.id]);

      const underscoreSearch = await clientA.get('/api/memories?search=Lake_Camp');
      assert.equal(underscoreSearch.status, 200);
      assert.deepEqual(underscoreSearch.data.memories.map((m) => m.id), [mem2.id]);

      const year2026 = await clientA.get('/api/memories?year=2026&sort=oldest');
      assert.equal(year2026.status, 200);
      assert.deepEqual(year2026.data.memories.map((m) => m.id), [mem3.id]);

      const moodPeaceful = await clientA.get('/api/memories?mood=peaceful&favouritesOnly=true');
      assert.equal(moodPeaceful.status, 200);
      assert.deepEqual(moodPeaceful.data.memories.map((m) => m.id), [mem1.id]);

      pass('Lists only user memories with chronological ordering, filters, and SQL wildcard escaping');
    }

    // -----------------------------------------------------------------------
    // 6. Fetching one memory + prev/next navigation + cross-user isolation
    // -----------------------------------------------------------------------
    {
      const get1 = await clientA.get(`/api/memories/${mem1.id}`);
      assert.equal(get1.status, 200);
      assert.equal(get1.data.memory.journey.title, 'Spiti Autumn Loop');
      assert.equal(get1.data.memory.prevMemory, null);
      assert.deepEqual(get1.data.memory.nextMemory, { id: mem2.id, title: mem2.title });

      const get2 = await clientA.get(`/api/memories/${mem2.id}`);
      assert.equal(get2.status, 200);
      assert.deepEqual(get2.data.memory.prevMemory, { id: mem1.id, title: mem1.title });
      assert.equal(get2.data.memory.nextMemory, null);

      const crossGet = await clientB.get(`/api/memories/${mem1.id}`);
      assert.equal(crossGet.status, 404);
      pass('Fetches single memory with parent journey, prev/next links, and 404 cross-user isolation');
    }

    // -----------------------------------------------------------------------
    // 7. Updating a memory preserves ownership, journey, photos, and omitted coordinates
    // -----------------------------------------------------------------------
    {
      const crossUpd = await clientB.put(`/api/memories/${mem1.id}`, {
        title: 'Hijacked',
        memoryDate: '2025-10-12',
        locationName: 'X',
        shortCaption: 'X',
      });
      assert.equal(crossUpd.status, 404);

      const updRes = await clientA.put(`/api/memories/${mem1.id}`, {
        user_id: userBId,
        journey_id: jA2.id,
        journeyId: jA2.id,
        title: 'Key Monastery Golden Hour',
        memoryDate: '2025-10-13',
        locationName: 'Kaza Ridge, Spiti',
        mood: 'Reflective',
        shortCaption: 'Warm lamps glowing across the snow line.',
        story: 'Updated reflective entry.',
        tags: ['Slow Travel', 'Spiti Valley'],
        // Omit latitude, longitude, and isFavourite -> must preserve existing values!
      });
      assert.equal(updRes.status, 200);
      const updated = updRes.data.memory;
      assert.equal(updated.userId, userAId);
      assert.equal(updated.journeyId, jA1.id);
      assert.equal(updated.title, 'Key Monastery Golden Hour');
      assert.equal(updated.latitude, 32.2977);
      assert.equal(updated.longitude, 78.0124);
      assert.equal(updated.isFavourite, true);
      assert.deepEqual(updated.tags, ['Slow Travel', 'Spiti Valley']);
      pass('PUT /api/memories/:id updates fields & tags while preserving user, journey, favourite, and omitted coords');
    }

    // -----------------------------------------------------------------------
    // 8. Normalizing, deduplicating, updating, and rejecting invalid tags
    // -----------------------------------------------------------------------
    {
      const tagRes = await clientA.put(`/api/memories/${mem2.id}/tags`, {
        tags: ['  Mountain   Trail ', 'mountain-trail', '   ', 'Café Notes!', 'cafe notes'],
      });
      assert.equal(tagRes.status, 200);
      assert.equal(tagRes.data.tagDetails.length, 2);
      assert.deepEqual(
        tagRes.data.tagDetails.map((t) => t.slug).sort(),
        ['cafe-notes', 'mountain-trail']
      );

      const badTagLen = await clientA.put(`/api/memories/${mem2.id}/tags`, {
        tags: ['a'.repeat(51)],
      });
      assert.equal(badTagLen.status, 400);

      const badTagSym = await clientA.put(`/api/memories/${mem2.id}/tags`, {
        tags: ['!!!'],
      });
      assert.equal(badTagSym.status, 400);

      const clearTags = await clientA.put(`/api/memories/${mem2.id}/tags`, { tags: [] });
      assert.equal(clearTags.status, 200);
      assert.deepEqual(clearTags.data.tags, []);
      pass('Normalizes, deduplicates, clears, and validates tag lengths/slugs cleanly');
    }

    // -----------------------------------------------------------------------
    // 9-10. Favourites add/remove, journey independence, idempotency
    // -----------------------------------------------------------------------
    {
      // Repeated add favourite -> idempotent, no duplicate error
      const favTrue1 = await clientA.patch(`/api/memories/${mem2.id}/favourite`, { isFavourite: true });
      const favTrue2 = await clientA.patch(`/api/memories/${mem2.id}/favourite`, { isFavourite: true });
      assert.equal(favTrue1.status, 200);
      assert.equal(favTrue2.status, 200);

      const [favCount] = await pool.query(
        'SELECT COUNT(*) AS cnt FROM favourites WHERE user_id = ? AND memory_id = ?',
        [userAId, mem2.id]
      );
      assert.equal(Number(favCount[0].cnt), 1);

      const favList = await clientA.get('/api/favourites');
      assert.equal(favList.status, 200);
      assert.deepEqual(
        favList.data.favourites.map((m) => m.id).sort((a, b) => a - b),
        [mem1.id, mem2.id].sort((a, b) => a - b)
      );
      assert.equal(favList.data.favourites.some((m) => m.id === memB.id), false);

      // Verify journeys.is_favourite stayed untouched (false)
      const [jFavCheck] = await pool.query('SELECT is_favourite FROM journeys WHERE id = ?', [jA1.id]);
      assert.equal(Number(jFavCheck[0].is_favourite), 0);

      // Repeated remove favourite -> idempotent
      const favFalse1 = await clientA.patch(`/api/memories/${mem2.id}/favourite`, { isFavourite: false });
      const favFalse2 = await clientA.patch(`/api/memories/${mem2.id}/favourite`, { isFavourite: false });
      assert.equal(favFalse1.status, 200);
      assert.equal(favFalse2.status, 200);

      const crossFav = await clientB.patch(`/api/memories/${mem1.id}/favourite`, { isFavourite: true });
      assert.equal(crossFav.status, 404);
      pass('Favourites listing and repeated toggle requests are idempotent and independent of journey favourites');
    }

    // -----------------------------------------------------------------------
    // 11-13. Photo uploads (JPEG, PNG, WebP, GIF), rejections, 10-photo cap
    // -----------------------------------------------------------------------
    let uploadedMem1Photos = [];
    {
      const fd = new FormData();
      fd.append('photos', makeFakeImageFile('one.jpg', 'image/jpeg', 300));
      fd.append('photos', makeFakeImageFile('two.png', 'image/png', 320));
      fd.append('photos', makeFakeImageFile('three.webp', 'image/webp', 340));
      fd.append('photos', makeFakeImageFile('four.gif', 'image/gif', 360));

      const upRes = await clientA.postForm(`/api/memories/${mem1.id}/photos`, fd);
      assert.equal(upRes.status, 201);
      assert.equal(upRes.data.photos.length, 4);
      assert.deepEqual(
        upRes.data.photos.map((p) => p.displayOrder),
        [0, 1, 2, 3]
      );
      uploadedMem1Photos = upRes.data.photos;

      // Verify HTTP static serving & UUID filename
      assert.match(uploadedMem1Photos[0].filePath, /^\/uploads\/memories\/[0-9a-f-]+\.jpg$/);
      const serveCheck = await fetch(`${BASE_URL}${uploadedMem1Photos[0].filePath}`);
      assert.equal(serveCheck.status, 200);

      // Invalid MIME, >8MB, cross-user 404, and >10 total limit must leave ZERO extra files
      const diskBefore = new Set(fs.readdirSync(MEMORIES_UPLOAD_DIR));

      const badMimeFd = new FormData();
      badMimeFd.append('photos', makeFakeImageFile('evil.svg', 'image/svg+xml', 150));
      assert.equal((await clientA.postForm(`/api/memories/${mem1.id}/photos`, badMimeFd)).status, 400);

      const bigFd = new FormData();
      bigFd.append('photos', makeFakeImageFile('huge.jpg', 'image/jpeg', 8 * 1024 * 1024 + 512));
      assert.equal((await clientA.postForm(`/api/memories/${mem1.id}/photos`, bigFd)).status, 400);

      const crossPhotoFd = new FormData();
      crossPhotoFd.append('photos', makeFakeImageFile('steal.jpg', 'image/jpeg', 200));
      assert.equal((await clientB.postForm(`/api/memories/${mem1.id}/photos`, crossPhotoFd)).status, 404);

      // 4 existing + 7 new = 11 > 10 -> rejected cleanly without keeping any of the 7!
      const overCapFd = new FormData();
      for (let i = 0; i < 7; i += 1) {
        overCapFd.append('photos', makeFakeImageFile(`extra-${i}.jpg`, 'image/jpeg', 180));
      }
      const overCapRes = await clientA.postForm(`/api/memories/${mem1.id}/photos`, overCapFd);
      assert.equal(overCapRes.status, 400);

      const diskAfter = new Set(fs.readdirSync(MEMORIES_UPLOAD_DIR));
      assert.deepEqual([...diskAfter].sort(), [...diskBefore].sort());

      // Adding 6 more reaches exactly 10 (4 + 6 = 10)
      const cap6Fd = new FormData();
      for (let i = 0; i < 6; i += 1) {
        cap6Fd.append('photos', makeFakeImageFile(`fit-${i}.jpg`, 'image/jpeg', 180));
      }
      const cap6Res = await clientA.postForm(`/api/memories/${mem1.id}/photos`, cap6Fd);
      assert.equal(cap6Res.status, 201);
      assert.equal(cap6Res.data.photos.length, 10);
      assert.deepEqual(
        cap6Res.data.photos.map((p) => p.displayOrder),
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
      );
      uploadedMem1Photos = cap6Res.data.photos;
      pass('Uploads JPEG/PNG/WebP/GIF with sequential display_order, enforces 8 MB/MIME/10-photo cap without disk leaks');
    }

    // -----------------------------------------------------------------------
    // 14. Failed DB operations clean up newly uploaded files
    // -----------------------------------------------------------------------
    {
      if (!fs.existsSync(MEMORIES_UPLOAD_DIR)) {
        fs.mkdirSync(MEMORIES_UPLOAD_DIR, { recursive: true });
      }
      const tempOrphanName = `${crypto.randomUUID()}.jpg`;
      const tempOrphanPath = path.join(MEMORIES_UPLOAD_DIR, tempOrphanName);
      fs.writeFileSync(tempOrphanPath, 'simulated-multer-upload');

      // Invoke controller handler against a non-existent memory ID (simulating deleted/missing memory after Multer)
      const mockReq = {
        params: { id: '99999999' },
        session: { userId: userAId },
        files: [
          {
            path: tempOrphanPath,
            filename: tempOrphanName,
            originalname: 'orphan.jpg',
            mimetype: 'image/jpeg',
            size: 23,
          },
        ],
      };
      let statusCode = 0;
      let payload = null;
      const mockRes = {
        status(code) {
          statusCode = code;
          return {
            json(body) {
              payload = body;
            },
          };
        },
      };

      await memoriesController.uploadMemoryPhotosHandler(mockReq, mockRes);
      assert.equal(statusCode, 404);
      assert.equal(payload.status, 'error');
      assert.equal(fs.existsSync(tempOrphanPath), false, 'Failed DB write must unlink newly uploaded temp file');
      pass('Cleans up newly uploaded files automatically when database write fails/rolls back');
    }

    // -----------------------------------------------------------------------
    // 15. Removing a photo resequences display_order and removes unreferenced file
    // -----------------------------------------------------------------------
    {
      const firstPhoto = uploadedMem1Photos[0];
      const secondPhoto = uploadedMem1Photos[1];
      const firstDiskPath = path.join(backendRoot, firstPhoto.filePath.replace(/^\/+/, ''));

      const crossDelPhoto = await clientB.del(`/api/memories/${mem1.id}/photos/${firstPhoto.id}`);
      assert.equal(crossDelPhoto.status, 404);
      assert.equal(fs.existsSync(firstDiskPath), true);

      const delPhotoRes = await clientA.del(`/api/memories/${mem1.id}/photos/${firstPhoto.id}`);
      assert.equal(delPhotoRes.status, 200);
      assert.equal(delPhotoRes.data.photos.length, 9);
      assert.deepEqual(
        delPhotoRes.data.photos.map((p) => p.displayOrder),
        [0, 1, 2, 3, 4, 5, 6, 7, 8]
      );
      assert.equal(delPhotoRes.data.photos[0].id, secondPhoto.id);
      assert.equal(fs.existsSync(firstDiskPath), false);
      uploadedMem1Photos = delPhotoRes.data.photos;
      pass('DELETE /api/memories/:id/photos/:photoId removes file and resequences display_order from 0');
    }

    // -----------------------------------------------------------------------
    // 18. Journey Detail API includes memories array cleanly
    // -----------------------------------------------------------------------
    {
      const jDetailRes = await clientA.get(`/api/journeys/${jA1.id}`);
      assert.equal(jDetailRes.status, 200);
      const journey = jDetailRes.data.journey;
      assert.equal(journey.memoryCount, 2);
      assert.equal(journey.photoCount, 9);
      assert.equal(Array.isArray(journey.memories), true);
      assert.equal(journey.memories.length, 2);
      assert.equal(journey.memories[0].id, mem1.id);
      assert.equal(journey.memories[0].primaryPhotoPath, uploadedMem1Photos[0].filePath);
      assert.equal(journey.memories[0].shortCaption, 'Warm lamps glowing across the snow line.');
      assert.equal(journey.memories[0].locationName, 'Kaza Ridge, Spiti');
      assert.equal(journey.memories[0].memoryDate, '2025-10-13');
      assert.equal(journey.memories[0].photoCount, 9);
      assert.equal(journey.memories[0].isFavourite, true);
      assert.equal(journey.memories[1].id, mem2.id);
      assert.equal(journey.memories[1].primaryPhotoPath, null);
      pass('GET /api/journeys/:id returns embedded memories array formatted for album.js');
    }

    // -----------------------------------------------------------------------
    // 16-17. Deleting a memory cascades DB relations & checks cross-table file references
    // -----------------------------------------------------------------------
    {
      // Share photo index 1 with jA2.cover_image_path so deleting mem1 preserves that referenced file,
      // while deleting mem1 removes all other unreferenced mem1 photo files!
      const sharedPublicPath = uploadedMem1Photos[1].filePath;
      const sharedDiskPath = path.join(backendRoot, sharedPublicPath.replace(/^\/+/, ''));
      const unsharedDiskPath = path.join(backendRoot, uploadedMem1Photos[0].filePath.replace(/^\/+/, ''));

      await pool.execute('UPDATE journeys SET cover_image_path = ? WHERE id = ?', [
        sharedPublicPath,
        jA2.id,
      ]);

      const crossDelMem = await clientB.del(`/api/memories/${mem1.id}`);
      assert.equal(crossDelMem.status, 404);

      const delMemRes = await clientA.del(`/api/memories/${mem1.id}`);
      assert.equal(delMemRes.status, 200);
      assert.equal(delMemRes.data.deletedId, mem1.id);

      const [remMem] = await pool.query('SELECT COUNT(*) AS cnt FROM memories WHERE id = ?', [mem1.id]);
      const [remPhotos] = await pool.query('SELECT COUNT(*) AS cnt FROM memory_photos WHERE memory_id = ?', [mem1.id]);
      const [remTags] = await pool.query('SELECT COUNT(*) AS cnt FROM memory_tags WHERE memory_id = ?', [mem1.id]);
      const [remFavs] = await pool.query('SELECT COUNT(*) AS cnt FROM favourites WHERE memory_id = ?', [mem1.id]);
      assert.equal(Number(remMem[0].cnt), 0);
      assert.equal(Number(remPhotos[0].cnt), 0);
      assert.equal(Number(remTags[0].cnt), 0);
      assert.equal(Number(remFavs[0].cnt), 0);

      assert.equal(fs.existsSync(unsharedDiskPath), false, 'Unreferenced photo file must be deleted');
      assert.equal(fs.existsSync(sharedDiskPath), true, 'File still referenced by journey cover must be preserved');

      // Delete jA2 now -> sharedDiskPath becomes unreferenced and is cleaned up!
      const delJa2Res = await clientA.del(`/api/journeys/${jA2.id}`);
      assert.equal(delJa2Res.status, 200);
      assert.equal(fs.existsSync(sharedDiskPath), false, 'File should be deleted once final journey reference is removed');

      pass('DELETE /api/memories/:id cascades DB rows and preserves shared files while cleaning unreferenced files');
    }

    console.log(`ALL_MEMORIES_API_TESTS_PASSED (${passedCount}/${passedCount})`);
  } finally {
    serverProc.kill();
    await cleanupTestData();

    const [postMemRows] = await pool.query('SELECT COUNT(*) AS cnt FROM memories');
    const [postJourneyRows] = await pool.query('SELECT COUNT(*) AS cnt FROM journeys');
    assert.equal(
      Number(postMemRows[0].cnt),
      preExistingMemCount,
      `Expected memories count to return to ${preExistingMemCount}`
    );
    assert.equal(
      Number(postJourneyRows[0].cnt),
      preExistingJourneyCount,
      `Expected journeys count to return to ${preExistingJourneyCount}`
    );

    const postMemoryFiles = fs.existsSync(MEMORIES_UPLOAD_DIR)
      ? new Set(fs.readdirSync(MEMORIES_UPLOAD_DIR))
      : new Set();
    assert.deepEqual(
      [...postMemoryFiles].sort(),
      [...preExistingMemoryFiles].sort(),
      'Expected zero leftover test files in backend/uploads/memories/'
    );

    await pool.end();
  }
}

main().catch((err) => {
  console.error('MEMORIES_API_TEST_FAILED:', err);
  process.exit(1);
});
