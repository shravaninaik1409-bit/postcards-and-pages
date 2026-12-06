const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');

const UPLOADS_ROOT = path.resolve(__dirname, '..', 'uploads');
const MEMORIES_UPLOAD_DIR = path.join(UPLOADS_ROOT, 'memories');
const JOURNEYS_UPLOAD_DIR = path.join(UPLOADS_ROOT, 'journeys');

const MAX_FILE_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB per photograph
const MAX_MEMORY_PHOTOS = 10;

const ALLOWED_MIME_TYPES = Object.freeze({
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
});

const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

function ensureUploadDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

// Ensure upload directories exist on startup
ensureUploadDir(MEMORIES_UPLOAD_DIR);
ensureUploadDir(JOURNEYS_UPLOAD_DIR);

function createUploadValidationError(message, code = 'INVALID_FILE_TYPE') {
  const error = new Error(message);
  error.status = 400;
  error.code = code;
  return error;
}

function generateStoredFilename(mimeType) {
  const ext = ALLOWED_MIME_TYPES[mimeType];
  const uniqueId =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : crypto.randomBytes(16).toString('hex');
  return `${uniqueId}${ext}`;
}

function createImageDiskStorage(targetDir) {
  return multer.diskStorage({
    destination(_req, _file, cb) {
      try {
        ensureUploadDir(targetDir);
        cb(null, targetDir);
      } catch (err) {
        cb(err);
      }
    },
    filename(_req, file, cb) {
      const normalizedMime = String(file.mimetype || '').trim().toLowerCase();
      if (!ALLOWED_MIME_TYPES[normalizedMime]) {
        return cb(
          createUploadValidationError(
            'Unsupported file type. Only JPEG, PNG, WebP, and GIF images are allowed.'
          )
        );
      }
      return cb(null, generateStoredFilename(normalizedMime));
    },
  });
}

const memoryStorage = createImageDiskStorage(MEMORIES_UPLOAD_DIR);
const journeyCoverStorage = createImageDiskStorage(JOURNEYS_UPLOAD_DIR);

function imageFileFilter(_req, file, cb) {
  const normalizedMime = String(file.mimetype || '').trim().toLowerCase();
  if (!ALLOWED_MIME_TYPES[normalizedMime]) {
    return cb(
      createUploadValidationError(
        'Unsupported file type. Only JPEG, PNG, WebP, and GIF images are allowed.'
      )
    );
  }

  const originalExt = path.extname(String(file.originalname || '')).toLowerCase();
  if (originalExt && !ALLOWED_EXTENSIONS.has(originalExt)) {
    return cb(
      createUploadValidationError(
        'Unsupported file extension. Only JPG, JPEG, PNG, WebP, and GIF photographs are allowed.'
      )
    );
  }

  return cb(null, true);
}

const memoryUpload = multer({
  storage: memoryStorage,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: MAX_MEMORY_PHOTOS,
  },
  fileFilter: imageFileFilter,
});

const rawUploadMemoryPhotos = memoryUpload.array('photos', MAX_MEMORY_PHOTOS);

const journeyCoverUpload = multer({
  storage: journeyCoverStorage,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
  fileFilter: imageFileFilter,
});

const rawUploadJourneyCover = journeyCoverUpload.single('coverImage');

async function safeUnlinkUploadedFiles(files) {
  if (!Array.isArray(files) || files.length === 0) return;
  await Promise.all(
    files.map(async (file) => {
      if (!file || !file.path) return;
      try {
        await fs.promises.unlink(file.path);
      } catch (_err) {
        // Ignore cleanup errors for missing or already-removed files
      }
    })
  );
}

function formatUploadError(err, options = {}) {
  const fieldHint = options.fieldHint || 'photos';
  const maxFiles = options.maxFiles || MAX_MEMORY_PHOTOS;

  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return {
        status: 400,
        message: 'Each uploaded photograph must be 8 MB or smaller.',
      };
    }
    if (err.code === 'LIMIT_FILE_COUNT') {
      return {
        status: 400,
        message:
          maxFiles === 1
            ? 'Please upload only one cover photograph at a time.'
            : `You can upload a maximum of ${maxFiles} photographs at a time.`,
      };
    }
    if (err.code === 'LIMIT_UNEXPECTED_FILE') {
      return {
        status: 400,
        message:
          maxFiles === 1
            ? `Upload rejected: use the "${fieldHint}" field with a single image.`
            : `Upload rejected: use the "${fieldHint}" field and select at most ${maxFiles} photographs.`,
      };
    }
    return {
      status: 400,
      message: err.message || 'Invalid photograph upload request.',
    };
  }

  if (err && err.status === 400) {
    return {
      status: 400,
      message: err.message || 'Invalid photograph upload.',
    };
  }

  return {
    status: 500,
    message: 'Unable to process uploaded photographs right now.',
  };
}

/**
 * Express middleware handling up to 10 memory photographs under field "photos".
 * Cleans up any partially written files and returns structured JSON on upload errors.
 */
function uploadMemoryPhotos(req, res, next) {
  rawUploadMemoryPhotos(req, res, async (err) => {
    if (!err) {
      return next();
    }

    await safeUnlinkUploadedFiles(req.files);
    const formatted = formatUploadError(err, {
      fieldHint: 'photos',
      maxFiles: MAX_MEMORY_PHOTOS,
    });
    return res.status(formatted.status).json({
      status: 'error',
      message: formatted.message,
    });
  });
}

/**
 * Express middleware handling a single journey cover image under field "coverImage".
 * Cleans up any partially written file and returns structured JSON on upload errors.
 */
function uploadJourneyCover(req, res, next) {
  rawUploadJourneyCover(req, res, async (err) => {
    if (!err) {
      return next();
    }

    const uploadedList = req.file ? [req.file] : req.files;
    await safeUnlinkUploadedFiles(uploadedList);
    const formatted = formatUploadError(err, {
      fieldHint: 'coverImage',
      maxFiles: 1,
    });
    return res.status(formatted.status).json({
      status: 'error',
      message: formatted.message,
    });
  });
}

function toMemoryPublicPath(filename) {
  return `/uploads/memories/${path.basename(String(filename || ''))}`;
}

function toJourneyCoverPublicPath(filename) {
  return `/uploads/journeys/${path.basename(String(filename || ''))}`;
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

async function safeUnlinkPublicUpload(publicPath) {
  const diskPath = resolveSafeUploadDiskPath(publicPath);
  if (!diskPath) return;
  try {
    await fs.promises.unlink(diskPath);
  } catch (_err) {
    // Ignore missing or already-removed files
  }
}

module.exports = {
  UPLOADS_ROOT,
  MEMORIES_UPLOAD_DIR,
  JOURNEYS_UPLOAD_DIR,
  MAX_FILE_SIZE_BYTES,
  MAX_MEMORY_PHOTOS,
  ALLOWED_MIME_TYPES,
  uploadMemoryPhotos,
  uploadJourneyCover,
  safeUnlinkUploadedFiles,
  safeUnlinkPublicUpload,
  resolveSafeUploadDiskPath,
  toMemoryPublicPath,
  toJourneyCoverPublicPath,
};
