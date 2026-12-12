const { pool } = require('../config/db');
const defaultMediaStorageService = require('../services/mediaStorageService');
const {
  parsePositiveIntId,
  validateJourneyPayload,
  parseListQuery,
  escapeLikePattern,
} = require('../utils/journeyValidation');
const { safeUnlinkUploadedFiles } = require('../middleware/uploadMiddleware');
const {
  createMemoriesController,
  fetchMemoriesForJourney,
} = require('./memoriesController');

const JOURNEY_BASE_SELECT = `
  SELECT
    j.id,
    j.user_id,
    j.title,
    j.destination,
    j.state,
    j.country,
    DATE_FORMAT(j.start_date, '%Y-%m-%d') AS start_date,
    DATE_FORMAT(j.end_date, '%Y-%m-%d') AS end_date,
    j.description,
    j.cover_image_path,
    j.latitude,
    j.longitude,
    j.is_favourite,
    j.created_at,
    j.updated_at,
    COALESCE(mc.memory_count, 0) AS memory_count,
    COALESCE(pc.photo_count, 0) AS photo_count
  FROM journeys j
  LEFT JOIN (
    SELECT journey_id, COUNT(*) AS memory_count
    FROM memories
    WHERE user_id = ?
    GROUP BY journey_id
  ) mc ON mc.journey_id = j.id
  LEFT JOIN (
    SELECT m.journey_id, COUNT(*) AS photo_count
    FROM memory_photos mp
    INNER JOIN memories m ON m.id = mp.memory_id AND m.user_id = mp.user_id
    WHERE mp.user_id = ?
    GROUP BY m.journey_id
  ) pc ON pc.journey_id = j.id
`;

function formatJourney(row) {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    destination: row.destination,
    state: row.state,
    country: row.country,
    startDate: row.start_date,
    endDate: row.end_date,
    description: row.description,
    coverImagePath: row.cover_image_path,
    latitude: row.latitude !== null && row.latitude !== undefined ? Number(row.latitude) : null,
    longitude: row.longitude !== null && row.longitude !== undefined ? Number(row.longitude) : null,
    isFavourite: Boolean(row.is_favourite),
    memoryCount: Number(row.memory_count || 0),
    photoCount: Number(row.photo_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function createJourneysController({
  mediaStorage = defaultMediaStorageService,
  dbPool = pool,
  cleanupFiles,
} = {}) {
  const activeCleanupFiles =
    typeof cleanupFiles === 'function'
      ? cleanupFiles
      : createMemoriesController({ mediaStorage, dbPool }).cleanupUnreferencedFiles;

async function fetchOwnedJourney(journeyId, userId) {
  const [rows] = await pool.query(
    `${JOURNEY_BASE_SELECT}
     WHERE j.id = ? AND j.user_id = ?
     LIMIT 1`,
    [userId, userId, journeyId, userId]
  );
  return rows[0] ? formatJourney(rows[0]) : null;
}

/**
 * GET /api/journeys
 * Lists authenticated user's journeys with optional search, filter, and allowlisted sort.
 */
async function listJourneys(req, res) {
  const userId = req.session.userId;
  const { search, filter, orderBySql } = parseListQuery(req.query);

  const whereClauses = ['j.user_id = ?'];
  const params = [userId, userId, userId];

  if (filter === 'favourites') {
    whereClauses.push('j.is_favourite = 1');
  } else if (filter === 'recent') {
    whereClauses.push(
      'COALESCE(j.start_date, DATE(j.created_at)) BETWEEN DATE_SUB(CURDATE(), INTERVAL 90 DAY) AND CURDATE()'
    );
  }

  if (search) {
    const likeTerm = `%${escapeLikePattern(search)}%`;
    whereClauses.push("(j.title LIKE ? ESCAPE '\\\\' OR j.destination LIKE ? ESCAPE '\\\\')");
    params.push(likeTerm, likeTerm);
  }

  try {
    const [rows] = await pool.query(
      `${JOURNEY_BASE_SELECT}
       WHERE ${whereClauses.join(' AND ')}
       ORDER BY ${orderBySql}`,
      params
    );

    return res.json({
      status: 'ok',
      journeys: rows.map(formatJourney),
    });
  } catch (error) {
    console.error('List journeys error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to load journeys right now.',
    });
  }
}

/**
 * POST /api/journeys
 * Creates a journey owned by the authenticated user.
 */
async function createJourney(req, res) {
  const validation = validateJourneyPayload(req.body);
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
    destination,
    country,
    state,
    description,
    startDate,
    endDate,
    latitude,
    longitude,
  } = validation.data;

  try {
    const [insertResult] = await pool.query(
      `INSERT INTO journeys
         (user_id, title, destination, state, country, start_date, end_date, description, latitude, longitude)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [userId, title, destination, state, country, startDate, endDate, description, latitude, longitude]
    );

    const createdJourney = await fetchOwnedJourney(insertResult.insertId, userId);

    return res.status(201).json({
      status: 'ok',
      message: 'Journey created successfully.',
      journey: createdJourney,
    });
  } catch (error) {
    console.error('Create journey error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to create journey right now.',
    });
  }
}

/**
 * GET /api/journeys/:id
 * Retrieves a single journey owned by the authenticated user.
 */
async function getJourneyById(req, res) {
  const journeyId = parsePositiveIntId(req.params.id);
  if (!journeyId) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid journey ID.',
    });
  }

  try {
    const userId = req.session.userId;
    const journey = await fetchOwnedJourney(journeyId, userId);
    if (!journey) {
      return res.status(404).json({
        status: 'error',
        message: 'Journey not found.',
      });
    }

    journey.memories = await fetchMemoriesForJourney(journeyId, userId);

    return res.json({
      status: 'ok',
      journey,
    });
  } catch (error) {
    console.error('Get journey error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to load journey details right now.',
    });
  }
}

/**
 * PUT /api/journeys/:id
 * Updates editable fields on an owned journey without modifying user_id, is_favourite, or cover_image_path.
 */
async function updateJourney(req, res) {
  const journeyId = parsePositiveIntId(req.params.id);
  if (!journeyId) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid journey ID.',
    });
  }

  const userId = req.session.userId;

  try {
    const [existingRows] = await pool.query(
      'SELECT id FROM journeys WHERE id = ? AND user_id = ? LIMIT 1',
      [journeyId, userId]
    );

    if (!existingRows[0]) {
      return res.status(404).json({
        status: 'error',
        message: 'Journey not found.',
      });
    }

    const validation = validateJourneyPayload(req.body);
    if (!validation.ok) {
      return res.status(400).json({
        status: 'error',
        message: 'Please fix the highlighted validation errors.',
        errors: validation.errors,
      });
    }

    const {
      title,
      destination,
      country,
      state,
      description,
      startDate,
      endDate,
      latitude,
      longitude,
    } = validation.data;

    await pool.query(
      `UPDATE journeys
       SET title = ?,
           destination = ?,
           state = ?,
           country = ?,
           start_date = ?,
           end_date = ?,
           description = ?,
           latitude = ?,
           longitude = ?
       WHERE id = ? AND user_id = ?`,
      [
        title,
        destination,
        state,
        country,
        startDate,
        endDate,
        description,
        latitude,
        longitude,
        journeyId,
        userId,
      ]
    );

    const updatedJourney = await fetchOwnedJourney(journeyId, userId);

    return res.json({
      status: 'ok',
      message: 'Journey updated successfully.',
      journey: updatedJourney,
    });
  } catch (error) {
    console.error('Update journey error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to update journey right now.',
    });
  }
}

/**
 * PATCH /api/journeys/:id/favourite
 * Updates is_favourite with a strict boolean for an owned journey.
 */
async function updateJourneyFavourite(req, res) {
  const journeyId = parsePositiveIntId(req.params.id);
  if (!journeyId) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid journey ID.',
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
      'SELECT id FROM journeys WHERE id = ? AND user_id = ? LIMIT 1',
      [journeyId, userId]
    );

    if (!existingRows[0]) {
      return res.status(404).json({
        status: 'error',
        message: 'Journey not found.',
      });
    }

    await pool.query(
      'UPDATE journeys SET is_favourite = ? WHERE id = ? AND user_id = ?',
      [body.isFavourite ? 1 : 0, journeyId, userId]
    );

    return res.json({
      status: 'ok',
      message: 'Favourite status updated successfully.',
      journey: {
        id: journeyId,
        isFavourite: body.isFavourite,
      },
    });
  } catch (error) {
    console.error('Update journey favourite error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to update favourite status right now.',
    });
  }
}

/**
 * Middleware executed before Multer so invalid IDs or non-owned journeys never write files.
 */
async function ensureOwnedJourneyForUpload(req, res, next) {
  const journeyId = parsePositiveIntId(req.params.id);
  if (!journeyId) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid journey ID.',
    });
  }

  try {
    const [rows] = await pool.query(
      'SELECT id, cover_image_path FROM journeys WHERE id = ? AND user_id = ? LIMIT 1',
      [journeyId, req.session.userId]
    );

    if (!rows[0]) {
      return res.status(404).json({
        status: 'error',
        message: 'Journey not found.',
      });
    }

    req.ownedJourney = {
      id: rows[0].id,
      coverImagePath: rows[0].cover_image_path,
    };
    return next();
  } catch (error) {
    console.error('Journey cover ownership check error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to verify journey right now.',
    });
  }
}

/**
 * POST /api/journeys/:id/cover
 * Saves a cover photograph for an owned journey and cleans up replaced cover if unreferenced.
 */
async function uploadJourneyCover(req, res) {
  if (!req.file) {
    return res.status(400).json({
      status: 'error',
      message: 'Please select a cover photograph to upload.',
    });
  }

  const journeyId = req.ownedJourney ? req.ownedJourney.id : parsePositiveIntId(req.params.id);
  const userId = req.session.userId;
  let persistedAsset = null;

  try {
    const [ownedRows] = await dbPool.query(
      'SELECT id, cover_image_path FROM journeys WHERE id = ? AND user_id = ? LIMIT 1',
      [journeyId, userId]
    );
    if (!ownedRows[0]) {
      await safeUnlinkUploadedFiles([req.file]);
      return res.status(404).json({
        status: 'error',
        message: 'Journey not found.',
      });
    }

    const oldCoverPath = ownedRows[0].cover_image_path;
    persistedAsset = await mediaStorage.persistUploadedFile(req.file, {
      category: 'journeys',
    });
    const newCoverPath = persistedAsset.publicPath;

    const [updateResult] = await dbPool.query(
      'UPDATE journeys SET cover_image_path = ? WHERE id = ? AND user_id = ?',
      [newCoverPath, journeyId, userId]
    );

    if (updateResult.affectedRows === 0) {
      await safeUnlinkUploadedFiles([req.file]);
      await mediaStorage.rollbackUploadedAssets([persistedAsset], 'journey_cover_missing_rollback');
      return res.status(404).json({
        status: 'error',
        message: 'Journey not found.',
      });
    }

    if (oldCoverPath && oldCoverPath !== newCoverPath) {
      await activeCleanupFiles([oldCoverPath]);
    }

    const updatedJourney = await fetchOwnedJourney(journeyId, userId);

    return res.json({
      status: 'ok',
      message: 'Cover photograph uploaded successfully.',
      journey: updatedJourney,
    });
  } catch (error) {
    await safeUnlinkUploadedFiles([req.file]);
    if (persistedAsset) {
      await mediaStorage.rollbackUploadedAssets([persistedAsset], 'journey_cover_db_rollback');
    }
    console.error('Upload journey cover error:', error.code || error.message);
    const statusCode = error && error.status === 503 ? 503 : 500;
    return res.status(statusCode).json({
      status: 'error',
      message: 'Unable to save cover photograph right now.',
    });
  }
}

/**
 * DELETE /api/journeys/:id
 * Deletes an owned journey (child DB rows cascade via foreign keys) and safely removes
 * unreferenced upload files after commit.
 */
async function deleteJourney(req, res) {
  const journeyId = parsePositiveIntId(req.params.id);
  if (!journeyId) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid journey ID.',
    });
  }

  const userId = req.session.userId;
  let connection;

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [journeyRows] = await connection.query(
      'SELECT id, cover_image_path FROM journeys WHERE id = ? AND user_id = ? LIMIT 1',
      [journeyId, userId]
    );

    if (!journeyRows[0]) {
      await connection.rollback();
      return res.status(404).json({
        status: 'error',
        message: 'Journey not found.',
      });
    }

    const [photoRows] = await connection.query(
      `SELECT mp.file_path
       FROM memory_photos mp
       INNER JOIN memories m ON m.id = mp.memory_id AND m.user_id = mp.user_id
       WHERE m.journey_id = ? AND m.user_id = ?`,
      [journeyId, userId]
    );

    const filesToCheck = [];
    if (journeyRows[0].cover_image_path) {
      filesToCheck.push(journeyRows[0].cover_image_path);
    }
    photoRows.forEach((row) => {
      if (row && row.file_path) filesToCheck.push(row.file_path);
    });

    const [result] = await connection.query(
      'DELETE FROM journeys WHERE id = ? AND user_id = ?',
      [journeyId, userId]
    );

    if (result.affectedRows === 0) {
      await connection.rollback();
      return res.status(404).json({
        status: 'error',
        message: 'Journey not found.',
      });
    }

    await connection.commit();
    await activeCleanupFiles(filesToCheck);

    return res.json({
      status: 'ok',
      message: 'Journey deleted successfully.',
      deletedId: journeyId,
    });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch (_rollbackErr) {
        // Ignore rollback failure
      }
    }
    console.error('Delete journey error:', error.code || error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unable to delete journey right now.',
    });
  } finally {
    if (connection) connection.release();
  }
}

  return {
    listJourneys,
    createJourney,
    getJourneyById,
    updateJourney,
    updateJourneyFavourite,
    ensureOwnedJourneyForUpload,
    uploadJourneyCover,
    deleteJourney,
  };
}

const defaultJourneysController = createJourneysController();

module.exports = {
  createJourneysController,
  ...defaultJourneysController,
};
