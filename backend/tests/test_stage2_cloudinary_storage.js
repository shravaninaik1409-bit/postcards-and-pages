const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { Writable } = require('node:stream');
const bcrypt = require('bcrypt');
const express = require('express');
const session = require('express-session');

const backendRoot = path.resolve(__dirname, '..');
require(path.join(backendRoot, 'node_modules/dotenv')).config({
  path: path.join(backendRoot, '.env'),
});

const { pool } = require(path.join(backendRoot, 'config/db'));
const {
  createMediaStorageService,
  extractScopedCloudinaryPublicId,
  resolveMediaStorageDriver,
  resolveCloudinaryConfig,
} = require(path.join(backendRoot, 'services/mediaStorageService'));
const {
  createUploadMiddleware,
  UPLOADS_ROOT,
  TEMP_UPLOAD_STAGING_DIR,
} = require(path.join(backendRoot, 'middleware/uploadMiddleware'));
const { createMemoriesController } = require(path.join(
  backendRoot,
  'controllers/memoriesController'
));
const { createJourneysController } = require(path.join(
  backendRoot,
  'controllers/journeysController'
));
const { createJourneysRouter } = require(path.join(backendRoot, 'routes/journeysRoutes'));
const { createMemoriesRouter } = require(path.join(backendRoot, 'routes/memoriesRoutes'));

const USER_A_EMAIL = 'temp.stage2.a@example.com';
const USER_B_EMAIL = 'temp.stage2.b@example.com';

function createMockCloudinary({ failOnUploadIndex = null, failDestroy = false } = {}) {
  const state = {
    configuredWith: null,
    uploads: [],
    destroys: [],
    activeUploads: 0,
    maxObservedConcurrency: 0,
    uploadCounter: 0,
    failOnUploadIndex,
    failDestroy,
    assets: new Map(),
  };

  const client = {
    config(cfg) {
      state.configuredWith = cfg;
    },
    uploader: {
      upload_stream(options, callback) {
        const index = ++state.uploadCounter;
        state.activeUploads += 1;
        state.maxObservedConcurrency = Math.max(state.maxObservedConcurrency, state.activeUploads);

        const chunks = [];
        const writable = new Writable({
          write(chunk, _enc, next) {
            chunks.push(chunk);
            next();
          },
          final(done) {
            setTimeout(() => {
              state.activeUploads -= 1;
              if (state.failOnUploadIndex && index === state.failOnUploadIndex) {
                const err = new Error('Simulated Cloudinary upload failure');
                err.http_code = 502;
                done();
                return callback(err);
              }

              const totalBytes = Buffer.concat(chunks).length;
              const publicId = `${options.folder}/${options.public_id}`;
              const secureUrl = `https://res.cloudinary.com/${state.configuredWith.cloud_name}/image/upload/v1734000000/${publicId}.jpg`;
              const record = { public_id: publicId, secure_url: secureUrl, bytes: totalBytes };
              state.uploads.push(record);
              state.assets.set(publicId, record);
              done();
              return callback(null, record);
            }, 25);
          },
        });

        // Prevent uncaught stream error if caller destroys stream
        writable.on('error', () => {});
        return writable;
      },
      destroy(publicId, options, callback) {
        const cb = typeof options === 'function' ? options : callback;
        const resultPromise = new Promise((resolve, reject) => {
          setTimeout(() => {
            if (state.failDestroy) {
              const err = new Error('Simulated Cloudinary destroy failure');
              err.code = 'ETIMEDOUT';
              return reject(err);
            }
            const existed = state.assets.delete(publicId);
            state.destroys.push({ publicId, existed });
            return resolve({ result: existed ? 'ok' : 'not found' });
          }, 5);
        });

        if (typeof cb === 'function') {
          resultPromise.then((res) => cb(null, res), (err) => cb(err));
          return undefined;
        }
        return resultPromise;
      },
    },
  };

  return { client, state };
}

function createCookieClient(baseUrl) {
  const jar = new Map();

  async function request(method, urlPath, { body, formData } = {}) {
    const headers = {};
    if (jar.size > 0) {
      headers.Cookie = Array.from(jar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    }
    const opts = { method, headers };
    if (formData) {
      opts.body = formData;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }

    const res = await fetch(`${baseUrl}${urlPath}`, opts);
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
        jar.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
      }
    }

    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    return { status: res.status, data };
  }

  return {
    get: (p) => request('GET', p),
    post: (p, body) => request('POST', p, { body }),
    postForm: (p, formData) => request('POST', p, { formData }),
    del: (p) => request('DELETE', p),
  };
}

async function seedUsers() {
  await pool.execute('DELETE FROM users WHERE email IN (?, ?)', [USER_A_EMAIL, USER_B_EMAIL]);
  const hash = await bcrypt.hash('Stage2Test!Password', 10);

  const [resA] = await pool.execute(
    `INSERT INTO users (full_name, email, password_hash, email_verified, email_verified_at)
     VALUES (?, ?, ?, 1, UTC_TIMESTAMP())`,
    ['Stage 2 User A', USER_A_EMAIL, hash]
  );
  await pool.execute('INSERT INTO user_preferences (user_id) VALUES (?)', [resA.insertId]);

  const [resB] = await pool.execute(
    `INSERT INTO users (full_name, email, password_hash, email_verified, email_verified_at)
     VALUES (?, ?, ?, 1, UTC_TIMESTAMP())`,
    ['Stage 2 User B', USER_B_EMAIL, hash]
  );
  await pool.execute('INSERT INTO user_preferences (user_id) VALUES (?)', [resB.insertId]);

  return { userAId: resA.insertId, userBId: resB.insertId };
}

function makeTestApp({ mockCloudinary, dbPoolOverride = pool, extraEnv = {} }) {
  const env = Object.assign(
    {
      NODE_ENV: 'production',
      MEDIA_STORAGE_DRIVER: 'cloudinary',
      CLOUDINARY_CLOUD_NAME: 'test-postcards-cloud',
      CLOUDINARY_API_KEY: 'test-api-key-only',
      CLOUDINARY_API_SECRET: 'test-api-secret-never-logged',
      CLOUDINARY_FOLDER: 'postcards-and-pages',
      CLOUDINARY_UPLOAD_CONCURRENCY: '2',
    },
    extraEnv
  );

  const capturedLogs = [];
  const logger = {
    error: (...args) => capturedLogs.push(args.join(' ')),
    warn: (...args) => capturedLogs.push(args.join(' ')),
  };

  const mediaStorage = createMediaStorageService({
    env,
    cloudinaryLib: mockCloudinary.client,
    logger,
  });

  const uploadMw = createUploadMiddleware({ storageService: mediaStorage });
  const memoriesController = createMemoriesController({
    mediaStorage,
    dbPool: dbPoolOverride,
  });
  const journeysController = createJourneysController({
    mediaStorage,
    dbPool: dbPoolOverride,
    cleanupFiles: memoriesController.cleanupUnreferencedFiles,
  });

  const app = express();
  app.use(express.json());
  app.use(
    session({
      name: 'postcards.sid',
      secret: 'stage2-test-session-secret',
      resave: false,
      saveUninitialized: false,
    })
  );

  // Test-only auth helper route for establishing user session
  app.post('/__test/login', (req, res) => {
    req.session.userId = req.body.userId;
    req.session.save(() => res.json({ status: 'ok' }));
  });

  app.use(
    '/api/journeys',
    createJourneysRouter({
      journeysController,
      memoriesController,
      uploadJourneyCover: uploadMw.uploadJourneyCover,
    })
  );
  app.use(
    '/api/memories',
    createMemoriesRouter({
      memoriesController,
      uploadMemoryPhotos: uploadMw.uploadMemoryPhotos,
    })
  );

  return { app, mediaStorage, capturedLogs };
}

function startApp(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

function makeFakeImageBlob(sizeBytes = 64) {
  const buf = Buffer.alloc(sizeBytes, 0xab);
  return new Blob([buf], { type: 'image/jpeg' });
}

function listFilesSnapshot(dirPath) {
  if (!fs.existsSync(dirPath)) return [];
  return fs.readdirSync(dirPath).sort();
}

async function runConfigAndUrlScopeUnitTests() {
  assert.equal(resolveMediaStorageDriver({}), 'local');
  assert.equal(resolveMediaStorageDriver({ MEDIA_STORAGE_DRIVER: 'local' }), 'local');
  assert.equal(resolveMediaStorageDriver({ MEDIA_STORAGE_DRIVER: 'cloudinary' }), 'cloudinary');
  assert.throws(() => resolveMediaStorageDriver({ MEDIA_STORAGE_DRIVER: 's3' }), /INVALID_STORAGE_DRIVER|Unsupported/);

  // Missing Cloudinary secrets throws safe code without leaking values
  assert.throws(
    () => resolveCloudinaryConfig({ CLOUDINARY_CLOUD_NAME: 'demo' }),
    (err) => err.code === 'CLOUDINARY_NOT_CONFIGURED' && err.status === 503
  );

  const cfg = {
    cloudName: 'my-cloud',
    folder: 'postcards-and-pages',
  };

  assert.equal(
    extractScopedCloudinaryPublicId(
      'https://res.cloudinary.com/my-cloud/image/upload/v1734000000/postcards-and-pages/memories/abc-123.jpg',
      cfg
    ),
    'postcards-and-pages/memories/abc-123'
  );
  assert.equal(
    extractScopedCloudinaryPublicId(
      'https://res.cloudinary.com/my-cloud/image/upload/postcards-and-pages/journeys/cover-1.webp',
      cfg
    ),
    'postcards-and-pages/journeys/cover-1'
  );

  // Reject wrong cloud, wrong folder, query strings, non-https, or traversal
  assert.equal(
    extractScopedCloudinaryPublicId(
      'https://res.cloudinary.com/other-cloud/image/upload/v1/postcards-and-pages/memories/a.jpg',
      cfg
    ),
    null
  );
  assert.equal(
    extractScopedCloudinaryPublicId(
      'https://res.cloudinary.com/my-cloud/image/upload/v1/other-app/memories/a.jpg',
      cfg
    ),
    null
  );
  assert.equal(
    extractScopedCloudinaryPublicId(
      'http://res.cloudinary.com/my-cloud/image/upload/v1/postcards-and-pages/memories/a.jpg',
      cfg
    ),
    null
  );
  assert.equal(
    extractScopedCloudinaryPublicId(
      'https://evil.example.com/my-cloud/image/upload/v1/postcards-and-pages/memories/a.jpg',
      cfg
    ),
    null
  );
  assert.equal(
    extractScopedCloudinaryPublicId(
      'https://res.cloudinary.com/my-cloud/image/upload/v1/postcards-and-pages/memories/../secret.jpg',
      cfg
    ),
    null
  );
}

async function main() {
  const preMemUploads = listFilesSnapshot(path.join(UPLOADS_ROOT, 'memories'));
  const preJourneyUploads = listFilesSnapshot(path.join(UPLOADS_ROOT, 'journeys'));

  await runConfigAndUrlScopeUnitTests();
  console.log('PASS [1]: Storage driver resolution, secret-free config checks, and scoped URL validation verified');

  const { userAId, userBId } = await seedUsers();

  try {
    // -------------------------------------------------------------------------
    // Scenario 1: Full Cloudinary lifecycle (auth, ownership, validation,
    // bounded concurrency, upload, retrieval, replacement, 10-photo cap, delete)
    // -------------------------------------------------------------------------
    const mock1 = createMockCloudinary();
    const { app: app1, mediaStorage: storage1, capturedLogs: logs1 } = makeTestApp({
      mockCloudinary: mock1,
    });
    const srv1 = await startApp(app1);

    try {
      const anon = createCookieClient(srv1.baseUrl);
      const clientA = createCookieClient(srv1.baseUrl);
      const clientB = createCookieClient(srv1.baseUrl);

      await clientA.post('/__test/login', { userId: userAId });
      await clientB.post('/__test/login', { userId: userBId });

      // Create journey & memory for User A
      const jRes = await clientA.post('/api/journeys', {
        title: 'Cloudinary Kyoto',
        destination: 'Kyoto',
        country: 'Japan',
      });
      assert.equal(jRes.status, 201);
      const journeyId = jRes.data.journey.id;

      const mRes = await clientA.post(`/api/journeys/${journeyId}/memories`, {
        title: 'Fushimi Inari Dawn',
        memoryDate: '2025-04-10',
        locationName: 'Fushimi Inari',
        shortCaption: 'Quiet morning gates',
      });
      assert.equal(mRes.status, 201);
      const memoryId = mRes.data.memory.id;

      // Auth & ownership checks BEFORE Cloudinary upload
      const unauthCoverForm = new FormData();
      unauthCoverForm.append('coverImage', makeFakeImageBlob(), 'cover.jpg');
      const unauthCover = await anon.postForm(`/api/journeys/${journeyId}/cover`, unauthCoverForm);
      assert.equal(unauthCover.status, 401);

      const unownedCoverForm = new FormData();
      unownedCoverForm.append('coverImage', makeFakeImageBlob(), 'cover.jpg');
      const unownedCover = await clientB.postForm(`/api/journeys/${journeyId}/cover`, unownedCoverForm);
      assert.equal(unownedCover.status, 404);

      const unownedPhotoForm = new FormData();
      unownedPhotoForm.append('photos', makeFakeImageBlob(), 'photo.jpg');
      const unownedPhoto = await clientB.postForm(`/api/memories/${memoryId}/photos`, unownedPhotoForm);
      assert.equal(unownedPhoto.status, 404);
      assert.equal(mock1.state.uploads.length, 0, 'Unauthenticated/unowned requests must never upload to Cloudinary');

      // File validation (bad extension/MIME, oversized >8 MB) before Cloudinary upload
      const badTypeForm = new FormData();
      badTypeForm.append('photos', new Blob([Buffer.from('not-img')], { type: 'text/plain' }), 'notes.txt');
      const badTypeRes = await clientA.postForm(`/api/memories/${memoryId}/photos`, badTypeForm);
      assert.equal(badTypeRes.status, 400);

      const tooBigForm = new FormData();
      tooBigForm.append('coverImage', makeFakeImageBlob(8 * 1024 * 1024 + 1024), 'huge.jpg');
      const tooBigRes = await clientA.postForm(`/api/journeys/${journeyId}/cover`, tooBigForm);
      assert.equal(tooBigRes.status, 400);
      assert.equal(mock1.state.uploads.length, 0, 'Invalid files must never upload to Cloudinary');

      // Journey cover upload + retrieval
      const coverForm1 = new FormData();
      coverForm1.append('coverImage', makeFakeImageBlob(128), 'kyoto-cover-1.jpg');
      const coverUp1 = await clientA.postForm(`/api/journeys/${journeyId}/cover`, coverForm1);
      assert.equal(coverUp1.status, 200);
      const coverUrl1 = coverUp1.data.journey.coverImagePath;
      assert.match(
        coverUrl1,
        /^https:\/\/res\.cloudinary\.com\/test-postcards-cloud\/image\/upload\/v\d+\/postcards-and-pages\/journeys\//
      );

      const getJourney = await clientA.get(`/api/journeys/${journeyId}`);
      assert.equal(getJourney.status, 200);
      assert.equal(getJourney.data.journey.coverImagePath, coverUrl1);

      // Replace journey cover -> old Cloudinary asset destroyed
      const coverForm2 = new FormData();
      coverForm2.append('coverImage', makeFakeImageBlob(128), 'kyoto-cover-2.jpg');
      const coverUp2 = await clientA.postForm(`/api/journeys/${journeyId}/cover`, coverForm2);
      assert.equal(coverUp2.status, 200);
      const coverUrl2 = coverUp2.data.journey.coverImagePath;
      assert.notEqual(coverUrl2, coverUrl1);
      assert.equal(mock1.state.destroys.length, 1);
      assert.ok(coverUrl1.includes(mock1.state.destroys[0].publicId));

      // Upload 5 memory photos -> verify bounded concurrency <= 2 & sequential order
      const batch5 = new FormData();
      for (let i = 0; i < 5; i += 1) {
        batch5.append('photos', makeFakeImageBlob(100 + i), `p-${i}.jpg`);
      }
      const up5 = await clientA.postForm(`/api/memories/${memoryId}/photos`, batch5);
      assert.equal(up5.status, 201);
      assert.equal(up5.data.uploadedPhotos.length, 5);
      assert.ok(
        mock1.state.maxObservedConcurrency <= 2,
        `Expected bounded upload concurrency <= 2, got ${mock1.state.maxObservedConcurrency}`
      );
      up5.data.photos.forEach((p, idx) => {
        assert.equal(p.displayOrder, idx);
        assert.match(
          p.filePath,
          /^https:\/\/res\.cloudinary\.com\/test-postcards-cloud\/image\/upload\/v\d+\/postcards-and-pages\/memories\//
        );
      });

      const getMem = await clientA.get(`/api/memories/${memoryId}`);
      assert.equal(getMem.status, 200);
      assert.equal(getMem.data.memory.photos.length, 5);

      // Upload 6 more photos -> exceeds 10-photo cap -> must reject BEFORE uploading to Cloudinary
      const uploadsBeforeCap = mock1.state.uploads.length;
      const batch6 = new FormData();
      for (let i = 0; i < 6; i += 1) {
        batch6.append('photos', makeFakeImageBlob(90), `extra-${i}.jpg`);
      }
      const capErr = await clientA.postForm(`/api/memories/${memoryId}/photos`, batch6);
      assert.equal(capErr.status, 400);
      assert.equal(
        mock1.state.uploads.length,
        uploadsBeforeCap,
        'Exceeding 10-photo cap must not upload any photos to Cloudinary'
      );

      // Reference safety: if another DB row shares the exact same URL, deleting one must NOT destroy Cloudinary asset
      const sharedPhoto = up5.data.photos[0];
      const m2Res = await clientA.post(`/api/journeys/${journeyId}/memories`, {
        title: 'Shared URL Guard',
        memoryDate: '2025-04-11',
        locationName: 'Arashiyama',
        shortCaption: 'Ref count test',
      });
      assert.equal(m2Res.status, 201);
      const memory2Id = m2Res.data.memory.id;
      await pool.execute(
        `INSERT INTO memory_photos (memory_id, user_id, file_path, mime_type, display_order)
         VALUES (?, ?, ?, 'image/jpeg', 0)`,
        [memory2Id, userAId, sharedPhoto.filePath]
      );

      const destroysBeforeShared = mock1.state.destroys.length;
      const delSharedFromM1 = await clientA.del(`/api/memories/${memoryId}/photos/${sharedPhoto.id}`);
      assert.equal(delSharedFromM1.status, 200);
      assert.equal(
        mock1.state.destroys.length,
        destroysBeforeShared,
        'Must NEVER delete Cloudinary asset while another DB record still references it'
      );

      // Now delete memory2 (last reference to sharedPhoto.filePath) -> asset IS destroyed
      const delM2 = await clientA.del(`/api/memories/${memory2Id}`);
      assert.equal(delM2.status, 200);
      assert.equal(mock1.state.destroys.length, destroysBeforeShared + 1);

      // Delete journey -> cascades memory1 (remaining 4 photos) + cover2 (total 5 more destroys)
      const destroysBeforeJourneyDel = mock1.state.destroys.length;
      const delJourney = await clientA.del(`/api/journeys/${journeyId}`);
      assert.equal(delJourney.status, 200);
      assert.equal(mock1.state.destroys.length, destroysBeforeJourneyDel + 5);
      assert.equal(mock1.state.assets.size, 0, 'All Cloudinary assets for deleted journey must be cleaned up');

      // Ensure no API secret ever appeared in logs
      assert.ok(
        logs1.every((line) => !line.includes('test-api-secret-never-logged')),
        'Cloudinary API secret must never appear in logs'
      );
      assert.equal(storage1.getPendingCleanupFailures().length, 0);
    } finally {
      await srv1.close();
    }
    console.log('PASS [2]: Auth, ownership, validation, bounded concurrency, 10-photo cap, ref-counting, cover replacement, and cascade deletion verified');

    // -------------------------------------------------------------------------
    // Scenario 2: Partial batch upload failure cleans up all uploaded assets
    // -------------------------------------------------------------------------
    const mockPartial = createMockCloudinary({ failOnUploadIndex: 3 });
    const { app: appPartial } = makeTestApp({
      mockCloudinary: mockPartial,
      extraEnv: { CLOUDINARY_UPLOAD_CONCURRENCY: '1' },
    });
    const srvPartial = await startApp(appPartial);

    try {
      const clientA = createCookieClient(srvPartial.baseUrl);
      await clientA.post('/__test/login', { userId: userAId });
      const jRes = await clientA.post('/api/journeys', {
        title: 'Partial Batch Rollback',
        destination: 'Osaka',
        country: 'Japan',
      });
      const mRes = await clientA.post(`/api/journeys/${jRes.data.journey.id}/memories`, {
        title: 'Dotonbori Night',
        memoryDate: '2025-05-01',
        locationName: 'Osaka',
        shortCaption: 'Batch failure test',
      });
      const memoryId = mRes.data.memory.id;

      const batch3 = new FormData();
      batch3.append('photos', makeFakeImageBlob(60), '1.jpg');
      batch3.append('photos', makeFakeImageBlob(60), '2.jpg');
      batch3.append('photos', makeFakeImageBlob(60), '3.jpg');

      const failRes = await clientA.postForm(`/api/memories/${memoryId}/photos`, batch3);
      assert.equal(failRes.status, 500);
      assert.equal(mockPartial.state.uploads.length, 2, 'First 2 uploads succeeded before 3rd failed');
      assert.equal(mockPartial.state.destroys.length, 2, 'Both partial-batch Cloudinary uploads must be rolled back');
      assert.equal(mockPartial.state.assets.size, 0);

      const getMemAfter = await clientA.get(`/api/memories/${memoryId}`);
      assert.equal(getMemAfter.data.memory.photos.length, 0, 'DB must have 0 photo rows after partial batch failure');
    } finally {
      await srvPartial.close();
    }
    console.log('PASS [3]: Partial batch failure cleans up every newly uploaded Cloudinary asset and rolls back DB');

    // -------------------------------------------------------------------------
    // Scenario 3: DB failure after Cloudinary upload rolls back Cloudinary assets
    // -------------------------------------------------------------------------
    const mockDbFail = createMockCloudinary();
    const failingPoolProxy = {
      query: (...args) => pool.query(...args),
      execute: (...args) => pool.execute(...args),
      async getConnection() {
        const realConn = await pool.getConnection();
        return {
          beginTransaction: () => realConn.beginTransaction(),
          rollback: () => realConn.rollback(),
          commit: () => realConn.commit(),
          release: () => realConn.release(),
          async query(sql, params) {
            if (typeof sql === 'string' && sql.includes('INSERT INTO memory_photos')) {
              const err = new Error('Simulated DB insert failure');
              err.code = 'ER_SIMULATED_FAIL';
              throw err;
            }
            return realConn.query(sql, params);
          },
        };
      },
    };
    const { app: appDbFail } = makeTestApp({
      mockCloudinary: mockDbFail,
      dbPoolOverride: failingPoolProxy,
    });
    const srvDbFail = await startApp(appDbFail);

    try {
      const clientA = createCookieClient(srvDbFail.baseUrl);
      await clientA.post('/__test/login', { userId: userAId });
      const jRes = await clientA.post('/api/journeys', {
        title: 'DB Rollback Test',
        destination: 'Nara',
        country: 'Japan',
      });
      const mRes = await clientA.post(`/api/journeys/${jRes.data.journey.id}/memories`, {
        title: 'Deer Park',
        memoryDate: '2025-05-02',
        locationName: 'Nara',
        shortCaption: 'DB rollback test',
      });
      const memoryId = mRes.data.memory.id;

      const batch2 = new FormData();
      batch2.append('photos', makeFakeImageBlob(70), 'a.jpg');
      batch2.append('photos', makeFakeImageBlob(70), 'b.jpg');

      const dbFailRes = await clientA.postForm(`/api/memories/${memoryId}/photos`, batch2);
      assert.equal(dbFailRes.status, 500);
      assert.equal(mockDbFail.state.uploads.length, 2);
      assert.equal(mockDbFail.state.destroys.length, 2, 'DB failure must clean up newly uploaded Cloudinary assets');
      assert.equal(mockDbFail.state.assets.size, 0);
    } finally {
      await srvDbFail.close();
    }
    console.log('PASS [4]: Database rollback after upload cleans up newly uploaded Cloudinary assets');

    // -------------------------------------------------------------------------
    // Scenario 4: Cleanup failure safety + retry metadata + legacy /uploads/...
    // -------------------------------------------------------------------------
    const mockFailDestroy = createMockCloudinary({ failDestroy: true });
    const {
      app: appCleanup,
      mediaStorage: storageCleanup,
      capturedLogs: cleanupLogs,
    } = makeTestApp({ mockCloudinary: mockFailDestroy });
    const srvCleanup = await startApp(appCleanup);

    try {
      const clientA = createCookieClient(srvCleanup.baseUrl);
      await clientA.post('/__test/login', { userId: userAId });
      const jRes = await clientA.post('/api/journeys', {
        title: 'Cleanup Retry & Legacy',
        destination: 'Sapporo',
        country: 'Japan',
      });
      const journeyId = jRes.data.journey.id;

      // Upload a Cloudinary cover, then replace it while destroy fails
      const f1 = new FormData();
      f1.append('coverImage', makeFakeImageBlob(80), 'c1.jpg');
      const r1 = await clientA.postForm(`/api/journeys/${journeyId}/cover`, f1);
      assert.equal(r1.status, 200);
      const oldCloudUrl = r1.data.journey.coverImagePath;

      const f2 = new FormData();
      f2.append('coverImage', makeFakeImageBlob(80), 'c2.jpg');
      const r2 = await clientA.postForm(`/api/journeys/${journeyId}/cover`, f2);
      assert.equal(r2.status, 200, 'Replacement must succeed safely even if old Cloudinary destroy fails');

      const failures = storageCleanup.getPendingCleanupFailures();
      assert.equal(failures.length, 1);
      assert.equal(failures[0].provider, 'cloudinary');
      assert.equal(failures[0].publicPath, oldCloudUrl);
      assert.ok(failures[0].publicId.startsWith('postcards-and-pages/journeys/'));
      assert.equal(failures[0].errorCode, 'ETIMEDOUT');
      assert.ok(failures[0].failedAt);
      assert.ok(
        cleanupLogs.every((line) => !line.includes('test-api-secret-never-logged')),
        'Retry log must never contain Cloudinary secrets'
      );

      // Legacy local `/uploads/...` path in Cloudinary mode: safe cleanup without error
      const legacyRelPath = `/uploads/memories/temp-stage2-legacy-${Date.now()}.jpg`;
      const legacyAbsPath = path.join(UPLOADS_ROOT, 'memories', path.basename(legacyRelPath));
      fs.mkdirSync(path.dirname(legacyAbsPath), { recursive: true });
      fs.writeFileSync(legacyAbsPath, Buffer.from('legacy-test'));

      const mLegacy = await clientA.post(`/api/journeys/${journeyId}/memories`, {
        title: 'Legacy Local Path',
        memoryDate: '2025-05-03',
        locationName: 'Otaru',
        shortCaption: 'Legacy path test',
      });
      await pool.execute(
        `INSERT INTO memory_photos (memory_id, user_id, file_path, mime_type, display_order)
         VALUES (?, ?, ?, 'image/jpeg', 0)`,
        [mLegacy.data.memory.id, userAId, legacyRelPath]
      );
      const delLegacyMem = await clientA.del(`/api/memories/${mLegacy.data.memory.id}`);
      assert.equal(delLegacyMem.status, 200);
      assert.equal(fs.existsSync(legacyAbsPath), false, 'Legacy local file unreferenced after delete should unlink cleanly');

      // Missing legacy file path in DB should not throw when deleted
      const mMissing = await clientA.post(`/api/journeys/${journeyId}/memories`, {
        title: 'Missing Legacy File',
        memoryDate: '2025-05-04',
        locationName: 'Hakodate',
        shortCaption: 'Missing file test',
      });
      await pool.execute(
        `INSERT INTO memory_photos (memory_id, user_id, file_path, mime_type, display_order)
         VALUES (?, ?, '/uploads/memories/does-not-exist-stage2.jpg', 'image/jpeg', 0)`,
        [mMissing.data.memory.id, userAId]
      );
      const delMissingMem = await clientA.del(`/api/memories/${mMissing.data.memory.id}`);
      assert.equal(delMissingMem.status, 200);
    } finally {
      await srvCleanup.close();
    }
    console.log('PASS [5]: Cleanup failures preserve secret-free retry metadata and legacy /uploads/... paths work safely');

    // Verify no temp staged files leaked in TEMP_UPLOAD_STAGING_DIR and existing local images untouched
    const stagedFiles = listFilesSnapshot(TEMP_UPLOAD_STAGING_DIR);
    assert.equal(stagedFiles.length, 0, 'Temporary upload staging directory must have zero leaked files');
    assert.deepEqual(listFilesSnapshot(path.join(UPLOADS_ROOT, 'memories')), preMemUploads);
    assert.deepEqual(listFilesSnapshot(path.join(UPLOADS_ROOT, 'journeys')), preJourneyUploads);
    console.log('PASS [6]: Temp staging cleaned up completely and existing local uploads untouched');

    console.log('ALL_STAGE2_CLOUDINARY_STORAGE_TESTS_PASSED (6/6)');
  } finally {
    await pool.execute('DELETE FROM users WHERE email IN (?, ?)', [USER_A_EMAIL, USER_B_EMAIL]);
    await pool.end();
  }
}

main().catch((err) => {
  console.error('STAGE2_TEST_FAILED:', err);
  process.exit(1);
});
