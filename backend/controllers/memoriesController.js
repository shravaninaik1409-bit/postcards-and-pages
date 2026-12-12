const { pool } = require('../config/db');
const defaultMediaStorageService = require('../services/mediaStorageService');
const {
  MAX_MEMORY_PHOTOS,
  safeUnlinkUploadedFiles,
} = require('../middleware/uploadMiddleware');
const {
  parsePositiveIntId,
  escapeLikePattern,
  normalizeTagsInput,
  validateMemoryPayload,
  parseMemoryListQuery,
  parseFavouritesListSort,
} = require('../utils/memoryValidation');

const MEMORY_BASE_SELECT = `
  SELECT
    m.id,
    m.journey_id,
    m.user_id,
    m.title,
    DATE_FORMAT(m.memory_date, '%Y-%m-%d') AS memory_date,
    m.location_name,
    m.mood,
    m.short_caption,
    m.story,
    m.latitude,
    m.longitude,
    m.created_at,
    m.updated_at,
    j.title AS journey_title,
    j.destination AS journey_destination,
    j.state AS journey_state,
    j.country AS journey_country,
    CASE WHEN f.id IS NOT NULL THEN 1 ELSE 0 END AS is_favourite,
    f.created_at AS favourited_at,
    (
      SELECT mp.file_path
      FROM memory_photos mp
      WHERE mp.memory_id = m.id AND mp.user_id = m.user_id
      ORDER BY mp.display_order ASC, mp.id ASC
      LIMIT 1
    ) AS primary_photo_path,
    COALESCE(pc.photo_count, 0) AS photo_count
  FROM memories m
  INNER JOIN journeys j ON j.id = m.journey_id AND j.user_id = m.user_id
  LEFT JOIN favourites f ON f.memory_id = m.id AND f.user_id = m.user_id
  LEFT JOIN (
    SELECT memory_id, COUNT(*) AS photo_count
    FROM memory_photos
    WHERE user_id = ?
    GROUP BY memory_id
  ) pc ON pc.memory_id = m.id
`;

function formatMemoryPhoto(row) {
  return {
    id: row.id,
    memoryId: row.memory_id,
    filePath: row.file_path,
    originalName: row.original_name,
    mimeType: row.mime_type,
    fileSize: row.file_size !== null && row.file_size !== undefined ? Number(row.file_size) : null,
    displayOrder: Number(row.display_order || 0),
    createdAt: row.created_at,
  };
}

function formatMemorySummary(row, tagRows = []) {
  return {
    id: row.id,
    journeyId: row.journey_id,
    userId: row.user_id,
    journeyTitle: row.journey_title,
    title: row.title,
    memoryDate: row.memory_date,
    locationName: row.location_name,
    mood: row.mood,
    shortCaption: row.short_caption,
    story: row.story,
    latitude: row.latitude !== null && row.latitude !== undefined ? Number(row.latitude) : null,
    longitude: row.longitude !== null && row.longitude !== undefined ? Number(row.longitude) : null,
    primaryPhotoPath: row.primary_photo_path || null,
    photoCount: Number(row.photo_count || 0),
    tags: tagRows.map((t) => t.name),
    tagDetails: tagRows.map((t) => ({ id: t.id, name: t.name, slug: t.slug })),
    isFavourite: Boolean(row.is_favourite),
    favouritedAt: row.favourited_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Creates memory handlers with optional storage/pool overrides for testing.
 */
function createMemoriesController({
  mediaStorage = defaultMediaStorageService,
  dbPool = pool,
} = {}) {
/**
 * Unlinks uploaded media files only when zero DB rows in journeys or memory_photos still reference them.
 */
async function cleanupUnreferencedFiles(publicPaths) {
  const uniquePaths = Array.from(
    new Set((publicPaths || []).filter((p) => typeof p === 'string' && p.trim()))
  );
  if (uniquePaths.length === 0) return;

  for (const filePath of uniquePaths) {
    try {
      const [[journeyRefs]] = await dbPool.query(
        'SELECT COUNT(*) AS cnt FROM journeys WHERE cover_image_path = ?',
        [filePath]
      );
      const [[photoRefs]] = await dbPool.query(
        'SELECT COUNT(*) AS cnt FROM memory_photos WHERE file_path = ?',
        [filePath]
      );
      const totalRefs = Number(journeyRefs.cnt || 0) + Number(photoRefs.cnt || 0);
      if (totalRefs === 0) {
        await mediaStorage.deleteByPublicPath(filePath, { context: 'unreferenced_cleanup' });
      }
    } catch (err) {
      // Never fail HTTP response over post-commit file cleanup; log safe diagnostic
      console.error(
        'Post-commit media cleanup check error:',
        (err && (err.code || err.message)) || 'CLEANUP_CHECK_FAILED'
      );
    }
  }
}

async function fetchTagsMapForMemoryIds(executor, memoryIds) {
  const tagMap = new Map();
  if (!Array.isArray(memoryIds) || memoryIds.length === 0) {
    return tagMap;
  }

  const placeholders = memoryIds.map(() => '?').join(', ');
  const [rows] = await executor.query(
    `SELECT mt.memory_id, t.id, t.name, t.slug
     FROM memory_tags mt
     INNER JOIN tags t ON t.id = mt.tag_id
     WHERE mt.memory_id IN (${placeholders})
     ORDER BY t.name ASC, t.id ASC`,
    memoryIds
  );

  rows.forEach((row) => {
    if (!tagMap.has(row.memory_id)) {
      tagMap.set(row.memory_id, []);
    }
    tagMap.get(row.memory_id).push({
      id: row.id,
      name: row.name,
      slug: row.slug,
    });
  });

  return tagMap;
}

async function fetchMemoriesWithTags(executor, { userId, whereClauses, params, orderBySql }) {
  const [rows] = await executor.query(
    `${MEMORY_BASE_SELECT}
     WHERE ${whereClauses.join(' AND ')}
     ORDER BY ${orderBySql}`,
    [userId, ...params]
  );

  const memoryIds = rows.map((row) => row.id);
  const tagMap = await fetchTagsMapForMemoryIds(executor, memoryIds);

  return rows.map((row) => formatMemorySummary(row, tagMap.get(row.id) || []));
}

async function fetchMemoriesForJourney(journeyId, userId, executor = pool) {
  return fetchMemoriesWithTags(executor, {
    userId,
    whereClauses: ['m.journey_id = ?', 'm.user_id = ?'],
    params: [journeyId, userId],
    orderBySql: 'm.memory_date ASC, m.id ASC',
  });
}

async function fetchOwnedMemoryDetail(memoryId, userId, executor = pool) {
  const [rows] = await executor.query(
    `${MEMORY_BASE_SELECT}
     WHERE m.id = ? AND m.user_id = ?
     LIMIT 1`,
    [userId, memoryId, userId]
  );

  const row = rows[0];
  if (!row) return null;

  const [photoRows] = await executor.query(
    `SELECT id, memory_id, file_path, original_name, mime_type, file_size, display_order, created_at
     FROM memory_photos
     WHERE memory_id = ? AND user_id = ?
     ORDER BY display_order ASC, id ASC`,
    [memoryId, userId]
  );

  const tagMap = await fetchTagsMapForMemoryIds(executor, [memoryId]);
  const tagRows = tagMap.get(memoryId) || [];

  const [prevRows] = await executor.query(
    `SELECT id, title
     FROM memories
     WHERE journey_id = ? AND user_id = ?
       AND (memory_date < ? OR (memory_date = ? AND id < ?))
     ORDER BY memory_date DESC, id DESC
     LIMIT 1`,
    [row.journey_id, userId, row.memory_date, row.memory_date, memoryId]
  );

  const [nextRows] = await executor.query(
    `SELECT id, title
     FROM memories
     WHERE journey_id = ? AND user_id = ?
       AND (memory_date > ? OR (memory_date = ? AND id > ?))
     ORDER BY memory_date ASC, id ASC
     LIMIT 1`,
    [row.journey_id, userId, row.memory_date, row.memory_date, memoryId]
  );

  const summary = formatMemorySummary(row, tagRows);
  return Object.assign({}, summary, {
    journey: {
      id: row.journey_id,
      title: row.journey_title,
      destination: row.journey_destination,
      state: row.journey_state,
      country: row.journey_country,
    },
    photos: photoRows.map(formatMemoryPhoto),
    prevMemory: prevRows[0] ? { id: prevRows[0].id, title: prevRows[0].title } : null,
    nextMemory: nextRows[0] ? { id: nextRows[0].id, title: nextRows[0].title } : null,
  });
}

async function syncMemoryTags(connection, memoryId, normalizedTags) {
  await connection.query('DELETE FROM memory_tags WHERE memory_id = ?', [memoryId]);
  if (!Array.isArray(normalizedTags) || normalizedTags.length === 0) {
    return;
  }

  const tagIds = [];
  for (const tag of normalizedTags) {
    const [upsertResult] = await connection.query(
      `INSERT INTO tags (name, slug)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
      [tag.name, tag.slug]
    );
    tagIds.push(upsertResult.insertId);
  }

  const valuePlaceholders = tagIds.map(() => '(?, ?)').join(', ');
  const insertParams = [];
  tagIds.forEach((tagId) => {
    insertParams.push(memoryId, tagId);
  });

  await connection.query(
    `INSERT IGNORE INTO memory_tags (memory_id, tag_id) VALUES ${valuePlaceholders}`,
    insertParams
  );
}

/**
 * GET /api/journeys/:journeyId/memories
 * Lists memories belonging to an owned journey, ordered chronologically (ASC).
 */
async function listJourneyMemories(req, res) {
  const journeyId = parsePositiveIntId(req.params.journeyId);
  if (!journeyId) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid journey ID.',
    });
  }

  const userId = req.session.userId;

  try {
    const [journeyRows] = await pool.query(
      'SELECT id, title FROM journeys WHERE id = ? AND user_id = ? LIMIT 1',
      [journeyId, userId]
    );

    if (!journeyRows[0]) {
      return res.status(404).json({
        status: 'error',
        message: 'Journey not found.',
      });
    }

    const memories = await fetchMemoriesForJourney(journeyId, userId);

    return res.json({
      status: 'ok',
      journey: {
        id: journeyRows[0].id,
        title: journeyRows[0].title,
      },
      memories,
    });
  } catch (error) {
    console.error('List journey memories error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to load journey memories right now.',
    });
  }
}

/**
 * POST /api/journeys/:journeyId/memories
 * Creates a memory under an owned journey inside a transaction (metadata, tags, optional favourite).
 */
async function createMemory(req, res) {
  const journeyId = parsePositiveIntId(req.params.journeyId);
  if (!journeyId) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid journey ID.',
    });
  }

  const validation = validateMemoryPayload(req.body, { isUpdate: false });
  if (!validation.ok) {
    return res.status(400).json({
      status: 'error',
      message: 'Please fix the highlighted validation errors.',
      errors: validation.errors,
    });
  }

  const userId = req.session.userId;
  const {
    title,
    memoryDate,
    locationName,
    mood,
    shortCaption,
    story,
    latitude,
    longitude,
    hasTags,
    tags,
    isFavourite,
  } = validation.data;

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [journeyRows] = await connection.query(
      'SELECT id FROM journeys WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE',
      [journeyId, userId]
    );

    if (!journeyRows[0]) {
      await connection.rollback();
      return res.status(404).json({
        status: 'error',
        message: 'Journey not found.',
      });
    }

    const [insertResult] = await connection.query(
      `INSERT INTO memories
         (journey_id, user_id, title, memory_date, location_name, mood, short_caption, story, latitude, longitude)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        journeyId,
        userId,
        title,
        memoryDate,
        locationName,
        mood,
        shortCaption,
        story,
        latitude,
        longitude,
      ]
    );

    const memoryId = insertResult.insertId;

    if (hasTags) {
      await syncMemoryTags(connection, memoryId, tags);
    }

    if (isFavourite) {
      await connection.query(
        'INSERT IGNORE INTO favourites (user_id, memory_id) VALUES (?, ?)',
        [userId, memoryId]
      );
    }

    await connection.commit();

    const createdMemory = await fetchOwnedMemoryDetail(memoryId, userId);

    return res.status(201).json({
      status: 'ok',
      message: 'Memory created successfully.',
      memory: createdMemory,
    });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch (_rollbackErr) {
        // Ignore rollback failure
      }
    }
    console.error('Create memory error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to create memory right now.',
    });
  } finally {
    if (connection) connection.release();
  }
}

/**
 * GET /api/memories
 * Lists all memories belonging to the authenticated user with optional parameterized filters.
 */
async function listAllMemories(req, res) {
  const queryCheck = parseMemoryListQuery(req.query);
  if (!queryCheck.ok) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid query parameters.',
      errors: queryCheck.errors,
    });
  }

  const userId = req.session.userId;
  const { search, journeyId, year, mood, favouritesOnly, orderBySql } = queryCheck.filters;

  const whereClauses = ['m.user_id = ?'];
  const params = [userId];

  if (journeyId !== null) {
    whereClauses.push('m.journey_id = ?');
    params.push(journeyId);
  }

  if (year !== null) {
    whereClauses.push('YEAR(m.memory_date) = ?');
    params.push(year);
  }

  if (mood !== null) {
    whereClauses.push('LOWER(m.mood) = LOWER(?)');
    params.push(mood);
  }

  if (favouritesOnly) {
    whereClauses.push('f.id IS NOT NULL');
  }

  if (search) {
    const likeTerm = `%${escapeLikePattern(search)}%`;
    whereClauses.push(
      "(m.title LIKE ? ESCAPE '\\\\' OR m.location_name LIKE ? ESCAPE '\\\\' OR m.short_caption LIKE ? ESCAPE '\\\\')"
    );
    params.push(likeTerm, likeTerm, likeTerm);
  }

  try {
    const memories = await fetchMemoriesWithTags(pool, {
      userId,
      whereClauses,
      params,
      orderBySql,
    });

    return res.json({
      status: 'ok',
      memories,
    });
  } catch (error) {
    console.error('List memories error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to load memories right now.',
    });
  }
}

/**
 * GET /api/memories/:id
 * Fetches a single owned memory with photos, tags, parent journey, and previous/next links.
 */
async function getMemoryById(req, res) {
  const memoryId = parsePositiveIntId(req.params.id);
  if (!memoryId) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid memory ID.',
    });
  }

  try {
    const memory = await fetchOwnedMemoryDetail(memoryId, req.session.userId);
    if (!memory) {
      return res.status(404).json({
        status: 'error',
        message: 'Memory not found.',
      });
    }

    return res.json({
      status: 'ok',
      memory,
    });
  } catch (error) {
    console.error('Get memory error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to load memory details right now.',
    });
  }
}

/**
 * PUT /api/memories/:id
 * Updates editable fields and tags on an owned memory while preserving user_id, journey_id,
 * existing photos, and omitted coordinates.
 */
async function updateMemory(req, res) {
  const memoryId = parsePositiveIntId(req.params.id);
  if (!memoryId) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid memory ID.',
    });
  }

  const validation = validateMemoryPayload(req.body, { isUpdate: true });
  if (!validation.ok) {
    return res.status(400).json({
      status: 'error',
      message: 'Please fix the highlighted validation errors.',
      errors: validation.errors,
    });
  }

  const userId = req.session.userId;
  const {
    title,
    memoryDate,
    locationName,
    mood,
    shortCaption,
    story,
    hasLatitude,
    latitude,
    hasLongitude,
    longitude,
    hasTags,
    tags,
    hasFavourite,
    isFavourite,
  } = validation.data;

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [existingRows] = await connection.query(
      'SELECT id, latitude, longitude FROM memories WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE',
      [memoryId, userId]
    );

    if (!existingRows[0]) {
      await connection.rollback();
      return res.status(404).json({
        status: 'error',
        message: 'Memory not found.',
      });
    }

    const nextLatitude = hasLatitude ? latitude : existingRows[0].latitude;
    const nextLongitude = hasLongitude ? longitude : existingRows[0].longitude;

    await connection.query(
      `UPDATE memories
       SET title = ?,
           memory_date = ?,
           location_name = ?,
           mood = ?,
           short_caption = ?,
           story = ?,
           latitude = ?,
           longitude = ?
       WHERE id = ? AND user_id = ?`,
      [
        title,
        memoryDate,
        locationName,
        mood,
        shortCaption,
        story,
        nextLatitude,
        nextLongitude,
        memoryId,
        userId,
      ]
    );

    if (hasTags) {
      await syncMemoryTags(connection, memoryId, tags);
    }

    if (hasFavourite) {
      if (isFavourite) {
        await connection.query(
          'INSERT IGNORE INTO favourites (user_id, memory_id) VALUES (?, ?)',
          [userId, memoryId]
        );
      } else {
        await connection.query(
          'DELETE FROM favourites WHERE user_id = ? AND memory_id = ?',
          [userId, memoryId]
        );
      }
    }

    await connection.commit();

    const updatedMemory = await fetchOwnedMemoryDetail(memoryId, userId);

    return res.json({
      status: 'ok',
      message: 'Memory updated successfully.',
      memory: updatedMemory,
    });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch (_rollbackErr) {
        // Ignore rollback failure
      }
    }
    console.error('Update memory error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to update memory right now.',
    });
  } finally {
    if (connection) connection.release();
  }
}

/**
 * DELETE /api/memories/:id
 * Deletes an owned memory transactionally (cascading DB child rows) and unlinks unreferenced files post-commit.
 */
async function deleteMemory(req, res) {
  const memoryId = parsePositiveIntId(req.params.id);
  if (!memoryId) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid memory ID.',
    });
  }

  const userId = req.session.userId;
  let connection;

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [memoryRows] = await connection.query(
      'SELECT id, journey_id FROM memories WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE',
      [memoryId, userId]
    );

    if (!memoryRows[0]) {
      await connection.rollback();
      return res.status(404).json({
        status: 'error',
        message: 'Memory not found.',
      });
    }

    const journeyId = memoryRows[0].journey_id;

    const [photoRows] = await connection.query(
      'SELECT file_path FROM memory_photos WHERE memory_id = ? AND user_id = ?',
      [memoryId, userId]
    );
    const filesToCheck = photoRows.map((r) => r.file_path).filter(Boolean);

    const [delResult] = await connection.query(
      'DELETE FROM memories WHERE id = ? AND user_id = ?',
      [memoryId, userId]
    );

    if (delResult.affectedRows === 0) {
      await connection.rollback();
      return res.status(404).json({
        status: 'error',
        message: 'Memory not found.',
      });
    }

    await connection.commit();
    await cleanupUnreferencedFiles(filesToCheck);

    return res.json({
      status: 'ok',
      message: 'Memory deleted successfully.',
      deletedId: memoryId,
      journeyId,
    });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch (_rollbackErr) {
        // Ignore rollback failure
      }
    }
    console.error('Delete memory error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to delete memory right now.',
    });
  } finally {
    if (connection) connection.release();
  }
}

/**
 * Middleware executed BEFORE Multer so invalid IDs or unowned memories never write files to disk.
 */
async function ensureOwnedMemoryForUpload(req, res, next) {
  const memoryId = parsePositiveIntId(req.params.id);
  if (!memoryId) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid memory ID.',
    });
  }

  try {
    const [rows] = await pool.query(
      'SELECT id, journey_id FROM memories WHERE id = ? AND user_id = ? LIMIT 1',
      [memoryId, req.session.userId]
    );

    if (!rows[0]) {
      return res.status(404).json({
        status: 'error',
        message: 'Memory not found.',
      });
    }

    req.ownedMemory = {
      id: rows[0].id,
      journeyId: rows[0].journey_id,
    };
    return next();
  } catch (error) {
    console.error('Memory upload ownership check error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to verify memory right now.',
    });
  }
}

/**
 * POST /api/memories/:id/photos
 * Inserts uploaded memory photographs transactionally, enforcing the 10-photo total limit per memory.
 */
async function uploadMemoryPhotosHandler(req, res) {
  const uploadedFiles = Array.isArray(req.files) ? req.files : [];
  if (uploadedFiles.length === 0) {
    return res.status(400).json({
      status: 'error',
      message: 'Please select at least one photograph to upload.',
    });
  }

  const memoryId = req.ownedMemory ? req.ownedMemory.id : parsePositiveIntId(req.params.id);
  const userId = req.session.userId;
  let connection;
  let persistedAssets = [];

  try {
    connection = await dbPool.getConnection();
    await connection.beginTransaction();

    const [memoryCheck] = await connection.query(
      'SELECT id FROM memories WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE',
      [memoryId, userId]
    );
    if (!memoryCheck[0]) {
      await connection.rollback();
      await safeUnlinkUploadedFiles(uploadedFiles);
      return res.status(404).json({
        status: 'error',
        message: 'Memory not found.',
      });
    }

    const [existingPhotos] = await connection.query(
      `SELECT id, display_order
       FROM memory_photos
       WHERE memory_id = ? AND user_id = ?
       ORDER BY display_order ASC, id ASC
       FOR UPDATE`,
      [memoryId, userId]
    );

    if (existingPhotos.length + uploadedFiles.length > MAX_MEMORY_PHOTOS) {
      await connection.rollback();
      await safeUnlinkUploadedFiles(uploadedFiles);
      return res.status(400).json({
        status: 'error',
        message: `You can store a maximum of ${MAX_MEMORY_PHOTOS} photographs per memory.`,
      });
    }

    persistedAssets = await mediaStorage.persistUploadedFiles(uploadedFiles, {
      category: 'memories',
    });

    const startOrder =
      existingPhotos.length === 0
        ? 0
        : Math.max(...existingPhotos.map((p) => Number(p.display_order || 0))) + 1;

    const insertedIds = [];
    for (let i = 0; i < uploadedFiles.length; i += 1) {
      const file = uploadedFiles[i];
      const publicPath = persistedAssets[i] ? persistedAssets[i].publicPath : null;
      const originalName =
        typeof file.originalname === 'string' && file.originalname.trim()
          ? file.originalname.trim().slice(0, 255)
          : null;
      const mimeType = String(file.mimetype || '').trim().toLowerCase().slice(0, 50);
      const fileSize = Number.isFinite(file.size) ? file.size : null;
      const displayOrder = startOrder + i;

      const [insertRes] = await connection.query(
        `INSERT INTO memory_photos
           (memory_id, user_id, file_path, original_name, mime_type, file_size, display_order)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [memoryId, userId, publicPath, originalName, mimeType, fileSize, displayOrder]
      );
      insertedIds.push(insertRes.insertId);
    }

    await connection.commit();

    const [allPhotoRows] = await dbPool.query(
      `SELECT id, memory_id, file_path, original_name, mime_type, file_size, display_order, created_at
       FROM memory_photos
       WHERE memory_id = ? AND user_id = ?
       ORDER BY display_order ASC, id ASC`,
      [memoryId, userId]
    );
    const photos = allPhotoRows.map(formatMemoryPhoto);
    const uploadedPhotos = photos.filter((p) => insertedIds.includes(p.id));

    return res.status(201).json({
      status: 'ok',
      message: `${uploadedPhotos.length} ${
        uploadedPhotos.length === 1 ? 'photograph' : 'photographs'
      } uploaded successfully.`,
      uploadedPhotos,
      photos,
    });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch (_rollbackErr) {
        // Ignore rollback failure
      }
    }
    await safeUnlinkUploadedFiles(uploadedFiles);
    if (Array.isArray(persistedAssets) && persistedAssets.length > 0) {
      await mediaStorage.rollbackUploadedAssets(persistedAssets, 'memory_photos_db_rollback');
    }
    console.error('Upload memory photos error:', error.code || error.message);
    const statusCode = error && error.status === 503 ? 503 : 500;
    return res.status(statusCode).json({
      status: 'error',
      message: 'Unable to save memory photographs right now.',
    });
  } finally {
    if (connection) connection.release();
  }
}

/**
 * DELETE /api/memories/:id/photos/:photoId
 * Removes one owned photo, resequences remaining photos to 0, 1, 2..., and cleans up unreferenced disk file.
 */
async function deleteMemoryPhoto(req, res) {
  const memoryId = parsePositiveIntId(req.params.id);
  const photoId = parsePositiveIntId(req.params.photoId);
  if (!memoryId || !photoId) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid memory or photograph ID.',
    });
  }

  const userId = req.session.userId;
  let connection;

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [targetRows] = await connection.query(
      `SELECT id, file_path
       FROM memory_photos
       WHERE id = ? AND memory_id = ? AND user_id = ?
       LIMIT 1
       FOR UPDATE`,
      [photoId, memoryId, userId]
    );

    if (!targetRows[0]) {
      await connection.rollback();
      return res.status(404).json({
        status: 'error',
        message: 'Photograph not found.',
      });
    }

    const deletedFilePath = targetRows[0].file_path;

    await connection.query(
      'DELETE FROM memory_photos WHERE id = ? AND memory_id = ? AND user_id = ?',
      [photoId, memoryId, userId]
    );

    const [remainingRows] = await connection.query(
      `SELECT id, display_order
       FROM memory_photos
       WHERE memory_id = ? AND user_id = ?
       ORDER BY display_order ASC, id ASC
       FOR UPDATE`,
      [memoryId, userId]
    );

    for (let idx = 0; idx < remainingRows.length; idx += 1) {
      if (Number(remainingRows[idx].display_order) !== idx) {
        await connection.query(
          'UPDATE memory_photos SET display_order = ? WHERE id = ? AND user_id = ?',
          [idx, remainingRows[idx].id, userId]
        );
      }
    }

    await connection.commit();

    if (deletedFilePath) {
      await cleanupUnreferencedFiles([deletedFilePath]);
    }

    const [updatedPhotoRows] = await pool.query(
      `SELECT id, memory_id, file_path, original_name, mime_type, file_size, display_order, created_at
       FROM memory_photos
       WHERE memory_id = ? AND user_id = ?
       ORDER BY display_order ASC, id ASC`,
      [memoryId, userId]
    );

    return res.json({
      status: 'ok',
      message: 'Photograph removed successfully.',
      deletedPhotoId: photoId,
      photos: updatedPhotoRows.map(formatMemoryPhoto),
    });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch (_rollbackErr) {
        // Ignore rollback failure
      }
    }
    console.error('Delete memory photo error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to remove photograph right now.',
    });
  } finally {
    if (connection) connection.release();
  }
}

/**
 * PUT /api/memories/:id/tags
 * Normalizes, upserts, and synchronizes tags for an owned memory transactionally.
 */
async function updateMemoryTags(req, res) {
  const memoryId = parsePositiveIntId(req.params.id);
  if (!memoryId) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid memory ID.',
    });
  }

  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (!Object.prototype.hasOwnProperty.call(body, 'tags') || body.tags === undefined) {
    return res.status(400).json({
      status: 'error',
      message: 'Please fix the highlighted validation errors.',
      errors: {
        tags: 'tags is required (provide an array of tag names or a comma-separated string).',
      },
    });
  }

  const tagsCheck = normalizeTagsInput(body.tags);
  if (!tagsCheck.ok) {
    return res.status(400).json({
      status: 'error',
      message: 'Please fix the highlighted validation errors.',
      errors: { tags: tagsCheck.error },
    });
  }

  const userId = req.session.userId;
  let connection;

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [memoryRows] = await connection.query(
      'SELECT id FROM memories WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE',
      [memoryId, userId]
    );

    if (!memoryRows[0]) {
      await connection.rollback();
      return res.status(404).json({
        status: 'error',
        message: 'Memory not found.',
      });
    }

    await syncMemoryTags(connection, memoryId, tagsCheck.tags);
    await connection.commit();

    const tagMap = await fetchTagsMapForMemoryIds(pool, [memoryId]);
    const savedTagDetails = tagMap.get(memoryId) || [];

    return res.json({
      status: 'ok',
      message: 'Tags updated successfully.',
      tags: savedTagDetails.map((t) => t.name),
      tagDetails: savedTagDetails,
    });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch (_rollbackErr) {
        // Ignore rollback failure
      }
    }
    console.error('Update memory tags error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to update tags right now.',
    });
  } finally {
    if (connection) connection.release();
  }
}

/**
 * GET /api/favourites
 * Lists all favourited memories owned by the authenticated user.
 */
async function listFavourites(req, res) {
  const userId = req.session.userId;
  const { orderBySql } = parseFavouritesListSort(req.query);

  try {
    const favourites = await fetchMemoriesWithTags(pool, {
      userId,
      whereClauses: ['m.user_id = ?', 'f.id IS NOT NULL'],
      params: [userId],
      orderBySql,
    });

    return res.json({
      status: 'ok',
      favourites,
    });
  } catch (error) {
    console.error('List favourites error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to load favourite memories right now.',
    });
  }
}

/**
 * PATCH /api/memories/:id/favourite
 * Idempotently adds or removes a memory in the favourites table without altering journeys.is_favourite.
 */
async function updateMemoryFavourite(req, res) {
  const memoryId = parsePositiveIntId(req.params.id);
  if (!memoryId) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid memory ID.',
    });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (typeof body.isFavourite !== 'boolean') {
    return res.status(400).json({
      status: 'error',
      message: 'Please fix the highlighted validation errors.',
      errors: {
        isFavourite: 'isFavourite must be a boolean (true or false).',
      },
    });
  }

  const userId = req.session.userId;

  try {
    const [existingRows] = await pool.query(
      'SELECT id FROM memories WHERE id = ? AND user_id = ? LIMIT 1',
      [memoryId, userId]
    );

    if (!existingRows[0]) {
      return res.status(404).json({
        status: 'error',
        message: 'Memory not found.',
      });
    }

    if (body.isFavourite) {
      await pool.query(
        'INSERT IGNORE INTO favourites (user_id, memory_id) VALUES (?, ?)',
        [userId, memoryId]
      );
    } else {
      await pool.query(
        'DELETE FROM favourites WHERE user_id = ? AND memory_id = ?',
        [userId, memoryId]
      );
    }

    return res.json({
      status: 'ok',
      message: body.isFavourite
        ? 'Memory added to favourites.'
        : 'Memory removed from favourites.',
      memory: {
        id: memoryId,
        isFavourite: body.isFavourite,
      },
    });
  } catch (error) {
    console.error('Update memory favourite error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to update favourite status right now.',
    });
  }
}

  return {
    cleanupUnreferencedFiles,
    fetchMemoriesForJourney,
    listJourneyMemories,
    createMemory,
    listAllMemories,
    getMemoryById,
    updateMemory,
    deleteMemory,
    ensureOwnedMemoryForUpload,
    uploadMemoryPhotosHandler,
    deleteMemoryPhoto,
    updateMemoryTags,
    listFavourites,
    updateMemoryFavourite,
  };
}

const defaultMemoriesController = createMemoriesController();

module.exports = {
  createMemoriesController,
  ...defaultMemoriesController,
};
