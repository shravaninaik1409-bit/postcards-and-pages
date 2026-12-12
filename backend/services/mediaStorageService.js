const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { v2: defaultCloudinary } = require('cloudinary');

const UPLOADS_ROOT = path.resolve(__dirname, '..', 'uploads');
const ALLOWED_CATEGORIES = new Set(['memories', 'journeys']);
const ALLOWED_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const ALLOWED_PUBLIC_ID_REGEX = /^[a-zA-Z0-9/_-]+$/;
const SAFE_FOLDER_REGEX = /^[a-zA-Z0-9/_-]+$/;
const MAX_STORED_URL_LENGTH = 255;
const DEFAULT_CLOUDINARY_FOLDER = 'postcards-and-pages';
const DEFAULT_UPLOAD_CONCURRENCY = 2;
const DEFAULT_GLOBAL_UPLOAD_CONCURRENCY = 3;
const MAX_PENDING_CLEANUP_RECORDS = 500;

class MediaStorageError extends Error {
  constructor(message, code = 'MEDIA_STORAGE_ERROR', status = 500) {
    super(message);
    this.name = 'MediaStorageError';
    this.code = code;
    this.status = status;
  }
}

function resolveMediaStorageDriver(env = process.env) {
  const raw = String((env && env.MEDIA_STORAGE_DRIVER) || '').trim().toLowerCase();
  if (!raw) {
    return 'local';
  }
  if (raw === 'local' || raw === 'cloudinary') {
    return raw;
  }
  throw new MediaStorageError(
    `Unsupported MEDIA_STORAGE_DRIVER "${raw}". Expected "local" or "cloudinary".`,
    'INVALID_STORAGE_DRIVER',
    500
  );
}

function normalizeFolder(rawFolder) {
  const trimmed = String(rawFolder || DEFAULT_CLOUDINARY_FOLDER)
    .trim()
    .replace(/^\/+|\/+$/g, '');
  if (!trimmed || trimmed.includes('..') || !SAFE_FOLDER_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function parseConcurrency(rawValue, fallback, max = 5) {
  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return fallback;
  }
  return Math.min(parsed, max);
}

/**
 * Validates and returns Cloudinary configuration from environment variables.
 * Never embeds API keys or secrets in error messages.
 */
function resolveCloudinaryConfig(env = process.env) {
  const source = env || {};
  const cloudName = String(source.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = String(source.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = String(source.CLOUDINARY_API_SECRET || '').trim();
  const folder = normalizeFolder(source.CLOUDINARY_FOLDER);
  const uploadConcurrency = parseConcurrency(
    source.CLOUDINARY_UPLOAD_CONCURRENCY,
    DEFAULT_UPLOAD_CONCURRENCY,
    4
  );

  const missing = [];
  if (!cloudName) missing.push('CLOUDINARY_CLOUD_NAME');
  if (!apiKey) missing.push('CLOUDINARY_API_KEY');
  if (!apiSecret) missing.push('CLOUDINARY_API_SECRET');

  if (missing.length > 0) {
    throw new MediaStorageError(
      `Cloudinary storage is not configured properly. Missing: ${missing.join(', ')}.`,
      'CLOUDINARY_NOT_CONFIGURED',
      503
    );
  }

  if (!folder) {
    throw new MediaStorageError(
      'Invalid CLOUDINARY_FOLDER configuration.',
      'CLOUDINARY_CONFIG_INVALID',
      500
    );
  }

  return {
    cloudName,
    apiKey,
    apiSecret,
    folder,
    uploadConcurrency,
  };
}

function toLocalPublicPath(category, filename) {
  if (!ALLOWED_CATEGORIES.has(category)) {
    throw new MediaStorageError('Invalid upload media category.', 'INVALID_CATEGORY', 400);
  }
  return `/uploads/${category}/${path.basename(String(filename || ''))}`;
}

function resolveSafeUploadDiskPath(publicPath) {
  if (typeof publicPath !== 'string') return null;
  const trimmed = publicPath.trim().replace(/\\/g, '/');
  if (!trimmed) return null;

  const relative = trimmed.startsWith('/uploads/')
    ? trimmed.slice('/uploads/'.length)
    : trimmed.startsWith('uploads/')
      ? trimmed.slice('uploads/'.length)
      : null;

  if (!relative || relative.includes('\0')) return null;

  const resolved = path.resolve(UPLOADS_ROOT, relative);
  if (!resolved.startsWith(`${UPLOADS_ROOT}${path.sep}`)) {
    return null;
  }
  return resolved;
}

async function safeUnlinkLocalPath(publicPath) {
  const diskPath = resolveSafeUploadDiskPath(publicPath);
  if (!diskPath) return { deleted: false, skipped: true };
  try {
    await fs.promises.unlink(diskPath);
    return { deleted: true };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { deleted: false, notFound: true };
    }
    return { deleted: false, errorCode: (err && err.code) || 'LOCAL_UNLINK_FAILED' };
  }
}

async function safeUnlinkTempFiles(files) {
  if (!Array.isArray(files) || files.length === 0) return;
  await Promise.all(
    files.map(async (file) => {
      if (!file || !file.path) return;
      try {
        await fs.promises.unlink(file.path);
      } catch (_err) {
        // Ignore missing or already-removed temporary files
      }
    })
  );
}

/**
 * Validates that a Cloudinary URL belongs to the configured cloud name and
 * one of the expected application folders (<folder>/memories or <folder>/journeys),
 * returning the scoped public_id or null if invalid.
 */
function extractScopedCloudinaryPublicId(publicPath, config) {
  if (typeof publicPath !== 'string' || !config || !config.cloudName || !config.folder) {
    return null;
  }
  const trimmed = publicPath.trim();
  if (!trimmed || trimmed.includes('\0')) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (_err) {
    return null;
  }

  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'res.cloudinary.com') {
    return null;
  }
  if (parsed.search || parsed.hash) {
    return null;
  }

  const rawSegments = parsed.pathname.split('/').filter(Boolean);
  // Expected: [<cloudName>, 'image', 'upload', ('v12345',)? ...publicIdParts]
  if (rawSegments.length < 5) return null;
  if (rawSegments[0] !== config.cloudName) return null;
  if (rawSegments[1] !== 'image' || rawSegments[2] !== 'upload') return null;

  let rest = rawSegments.slice(3);
  if (/^v\d+$/.test(rest[0])) {
    rest = rest.slice(1);
  }
  if (rest.length < 2) return null;
  if (rest.some((seg) => seg === '.' || seg === '..' || seg.includes('\\'))) {
    return null;
  }

  const joined = rest.join('/');
  const ext = path.posix.extname(joined).toLowerCase();
  if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
    return null;
  }

  const publicId = joined.slice(0, -ext.length);
  if (!publicId || !ALLOWED_PUBLIC_ID_REGEX.test(publicId)) {
    return null;
  }

  const expectedPrefixes = [
    `${config.folder}/memories/`,
    `${config.folder}/journeys/`,
  ];
  if (!expectedPrefixes.some((prefix) => publicId.startsWith(prefix))) {
    return null;
  }

  return publicId;
}

function createConcurrencySemaphore(maxConcurrent) {
  let active = 0;
  const queue = [];

  function release() {
    active = Math.max(0, active - 1);
    const next = queue.shift();
    if (next) next();
  }

  return async function runWithLimit(task) {
    if (active >= maxConcurrent) {
      await new Promise((resolve) => queue.push(resolve));
    }
    active += 1;
    try {
      return await task();
    } finally {
      release();
    }
  };
}

function invokeCloudinaryDestroy(cloudinaryClient, publicId, options) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (err, result) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(result);
    };

    try {
      const maybePromise = cloudinaryClient.uploader.destroy(publicId, options, done);
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(
          (res) => done(null, res),
          (err) => done(err)
        );
      }
    } catch (err) {
      done(err);
    }
  });
}

function createMediaStorageService({
  env = process.env,
  cloudinaryLib = defaultCloudinary,
  logger = console,
} = {}) {
  const globalUploadGate = createConcurrencySemaphore(DEFAULT_GLOBAL_UPLOAD_CONCURRENCY);
  const pendingCleanupFailures = [];

  function getDriver() {
    return resolveMediaStorageDriver(env);
  }

  function recordCleanupFailure(entry) {
    if (pendingCleanupFailures.length >= MAX_PENDING_CLEANUP_RECORDS) {
      pendingCleanupFailures.shift();
    }
    pendingCleanupFailures.push(entry);
    if (logger && typeof logger.error === 'function') {
      logger.error('[mediaStorage] Cleanup failed; retry metadata recorded:', JSON.stringify(entry));
    }
  }

  function getConfiguredCloudinary() {
    const config = resolveCloudinaryConfig(env);
    if (cloudinaryLib && typeof cloudinaryLib.config === 'function') {
      cloudinaryLib.config({
        cloud_name: config.cloudName,
        api_key: config.apiKey,
        api_secret: config.apiSecret,
        secure: true,
      });
    }
    return { client: cloudinaryLib, config };
  }

  function generateAssetId() {
    return typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : crypto.randomBytes(16).toString('hex');
  }

  async function uploadSingleToCloudinary(file, category) {
    const { client, config } = getConfiguredCloudinary();
    const folder = `${config.folder}/${category}`;
    const publicIdLeaf = generateAssetId();
    const expectedPublicId = `${folder}/${publicIdLeaf}`;

    const uploadOptions = {
      folder,
      public_id: publicIdLeaf,
      resource_type: 'image',
      overwrite: false,
      unique_filename: false,
      use_filename: false,
    };

    const result = await globalUploadGate(
      () =>
        new Promise((resolve, reject) => {
          let settled = false;
          const finish = (err, res) => {
            if (settled) return;
            settled = true;
            if (err) reject(err);
            else resolve(res);
          };

          let uploadStream;
          try {
            uploadStream = client.uploader.upload_stream(uploadOptions, finish);
          } catch (err) {
            return finish(err);
          }

          uploadStream.on('error', (err) => finish(err));

          if (file && file.path) {
            const readStream = fs.createReadStream(file.path);
            readStream.on('error', (err) => {
              if (typeof uploadStream.destroy === 'function') {
                uploadStream.destroy(err);
              }
              finish(err);
            });
            readStream.pipe(uploadStream);
          } else if (file && Buffer.isBuffer(file.buffer)) {
            uploadStream.end(file.buffer);
          } else {
            finish(new MediaStorageError('Uploaded file payload is missing.', 'INVALID_UPLOAD_PAYLOAD', 400));
          }
        })
    );

    const secureUrl = result && typeof result.secure_url === 'string' ? result.secure_url.trim() : '';
    const returnedPublicId =
      result && typeof result.public_id === 'string' ? result.public_id.trim() : expectedPublicId;

    if (!secureUrl || !extractScopedCloudinaryPublicId(secureUrl, config)) {
      if (returnedPublicId) {
        await destroyCloudinaryAsset(returnedPublicId, secureUrl || null, 'invalid_url_rollback');
      }
      throw new MediaStorageError(
        'Cloudinary returned an invalid media URL.',
        'CLOUDINARY_INVALID_RESPONSE',
        502
      );
    }

    if (secureUrl.length > MAX_STORED_URL_LENGTH) {
      await destroyCloudinaryAsset(returnedPublicId, secureUrl, 'url_length_rollback');
      throw new MediaStorageError(
        'Generated media URL exceeds storage limit.',
        'CLOUDINARY_URL_TOO_LONG',
        500
      );
    }

    return {
      provider: 'cloudinary',
      publicPath: secureUrl,
      publicId: returnedPublicId,
      resourceType: 'image',
    };
  }

  async function destroyCloudinaryAsset(publicId, publicPath = null, context = 'cleanup') {
    let config;
    let client;
    try {
      const resolved = getConfiguredCloudinary();
      client = resolved.client;
      config = resolved.config;
    } catch (configErr) {
      recordCleanupFailure({
        provider: 'cloudinary',
        publicId,
        publicPath,
        resourceType: 'image',
        context,
        errorCode: configErr.code || 'CLOUDINARY_NOT_CONFIGURED',
        failedAt: new Date().toISOString(),
      });
      return { deleted: false, errorCode: configErr.code || 'CLOUDINARY_NOT_CONFIGURED' };
    }

    const expectedPrefixes = [`${config.folder}/memories/`, `${config.folder}/journeys/`];
    if (
      typeof publicId !== 'string' ||
      !ALLOWED_PUBLIC_ID_REGEX.test(publicId) ||
      !expectedPrefixes.some((prefix) => publicId.startsWith(prefix))
    ) {
      return { deleted: false, skipped: true, reason: 'INVALID_SCOPED_PUBLIC_ID' };
    }

    let lastErrorCode = 'CLOUDINARY_DESTROY_FAILED';
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const res = await invokeCloudinaryDestroy(client, publicId, {
          resource_type: 'image',
          invalidate: true,
        });
        const outcome = res && typeof res.result === 'string' ? res.result.toLowerCase() : '';
        if (outcome === 'ok' || outcome === 'not found') {
          return { deleted: outcome === 'ok', notFound: outcome === 'not found' };
        }
        lastErrorCode = outcome ? `CLOUDINARY_RESULT_${outcome.toUpperCase()}` : 'CLOUDINARY_DESTROY_UNKNOWN';
      } catch (err) {
        lastErrorCode =
          (err && typeof err.code === 'string' && err.code) ||
          (err && err.http_code ? `HTTP_${err.http_code}` : 'CLOUDINARY_DESTROY_ERROR');
      }
    }

    recordCleanupFailure({
      provider: 'cloudinary',
      publicId,
      publicPath,
      resourceType: 'image',
      context,
      errorCode: lastErrorCode,
      failedAt: new Date().toISOString(),
    });
    return { deleted: false, errorCode: lastErrorCode };
  }

  async function rollbackUploadedAssets(assets, context = 'upload_rollback') {
    if (!Array.isArray(assets) || assets.length === 0) return;

    await Promise.all(
      assets.map(async (asset) => {
        if (!asset) return;
        if (asset.provider === 'cloudinary' && asset.publicId) {
          await destroyCloudinaryAsset(asset.publicId, asset.publicPath || null, context);
        } else if (asset.publicPath) {
          await safeUnlinkLocalPath(asset.publicPath);
        }
      })
    );
  }

  /**
   * Persists validated Multer files under the active storage driver.
   * Uploads in bounded concurrent batches and rolls back all newly uploaded
   * Cloudinary assets if any item in the batch fails.
   */
  async function persistUploadedFiles(files, { category } = {}) {
    if (!ALLOWED_CATEGORIES.has(category)) {
      throw new MediaStorageError('Invalid upload media category.', 'INVALID_CATEGORY', 400);
    }

    const fileList = Array.isArray(files) ? files : [];
    if (fileList.length === 0) return [];

    const driver = getDriver();
    if (driver === 'local') {
      return fileList.map((file) => ({
        provider: 'local',
        publicPath: toLocalPublicPath(category, file.filename),
        publicId: null,
        resourceType: 'image',
      }));
    }

    const { config } = getConfiguredCloudinary();
    const concurrency = Math.min(config.uploadConcurrency, fileList.length);
    const results = new Array(fileList.length);
    const succeededAssets = [];
    let nextIndex = 0;
    let firstError = null;

    async function worker() {
      while (true) {
        if (firstError) return;
        const currentIndex = nextIndex;
        nextIndex += 1;
        if (currentIndex >= fileList.length) return;

        const file = fileList[currentIndex];
        try {
          const uploaded = await uploadSingleToCloudinary(file, category);
          results[currentIndex] = uploaded;
          succeededAssets.push(uploaded);
        } catch (err) {
          if (!firstError) {
            firstError = err;
          }
          return;
        } finally {
          await safeUnlinkTempFiles([file]);
        }
      }
    }

    try {
      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      if (firstError) {
        await rollbackUploadedAssets(succeededAssets, 'partial_batch_rollback');
        throw firstError;
      }
      return results;
    } catch (err) {
      await safeUnlinkTempFiles(fileList);
      throw err;
    }
  }

  async function persistUploadedFile(file, options = {}) {
    if (!file) return null;
    const [saved] = await persistUploadedFiles([file], options);
    return saved || null;
  }

  /**
   * Deletes an unreferenced stored image path safely:
   * - Local `/uploads/...` paths are unlinked from backend/uploads
   * - Scoped Cloudinary `https://res.cloudinary.com/<cloud>/image/upload/...` URLs
   *   are validated against configured cloud + app folders before destroy()
   */
  async function deleteByPublicPath(publicPath, { context = 'unreferenced_cleanup' } = {}) {
    if (typeof publicPath !== 'string') {
      return { deleted: false, skipped: true };
    }
    const trimmed = publicPath.trim();
    if (!trimmed) {
      return { deleted: false, skipped: true };
    }

    if (trimmed.startsWith('/uploads/') || trimmed.startsWith('uploads/')) {
      return safeUnlinkLocalPath(trimmed);
    }

    if (/^https:\/\//i.test(trimmed)) {
      let config;
      try {
        config = resolveCloudinaryConfig(env);
      } catch (configErr) {
        recordCleanupFailure({
          provider: 'cloudinary',
          publicId: null,
          publicPath: trimmed,
          resourceType: 'image',
          context,
          errorCode: configErr.code || 'CLOUDINARY_NOT_CONFIGURED',
          failedAt: new Date().toISOString(),
        });
        return { deleted: false, errorCode: configErr.code || 'CLOUDINARY_NOT_CONFIGURED' };
      }

      const publicId = extractScopedCloudinaryPublicId(trimmed, config);
      if (!publicId) {
        return { deleted: false, skipped: true, reason: 'UNSCOPED_CLOUDINARY_URL' };
      }
      return destroyCloudinaryAsset(publicId, trimmed, context);
    }

    return { deleted: false, skipped: true };
  }

  return {
    getDriver,
    getCloudinaryConfig: () => resolveCloudinaryConfig(env),
    persistUploadedFile,
    persistUploadedFiles,
    rollbackUploadedAssets,
    deleteByPublicPath,
    getPendingCleanupFailures: () => pendingCleanupFailures.slice(),
    clearPendingCleanupFailures: () => {
      pendingCleanupFailures.length = 0;
    },
  };
}

const defaultMediaStorageService = createMediaStorageService();

module.exports = {
  UPLOADS_ROOT,
  ALLOWED_CATEGORIES,
  ALLOWED_IMAGE_EXTENSIONS,
  MAX_STORED_URL_LENGTH,
  MediaStorageError,
  resolveMediaStorageDriver,
  resolveCloudinaryConfig,
  toLocalPublicPath,
  resolveSafeUploadDiskPath,
  safeUnlinkLocalPath,
  safeUnlinkTempFiles,
  extractScopedCloudinaryPublicId,
  createMediaStorageService,
  ...defaultMediaStorageService,
};
