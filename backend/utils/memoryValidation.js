const { parsePositiveIntId, escapeLikePattern } = require('./journeyValidation');

function validateTextField(rawValue, { label, required = false, maxLength = null }) {
  if (rawValue === undefined || rawValue === null) {
    if (required) {
      return { ok: false, error: `${label} is required.` };
    }
    return { ok: true, value: null };
  }

  if (typeof rawValue !== 'string') {
    return { ok: false, error: `${label} must be a text value.` };
  }

  const trimmed = rawValue.trim();
  if (!trimmed) {
    if (required) {
      return { ok: false, error: `${label} is required.` };
    }
    return { ok: true, value: null };
  }

  if (maxLength !== null && trimmed.length > maxLength) {
    return { ok: false, error: `${label} must be ${maxLength} characters or fewer.` };
  }

  return { ok: true, value: trimmed };
}

function validateCalendarDate(rawValue, label) {
  if (rawValue === undefined || rawValue === null) {
    return { ok: true, value: null };
  }

  if (typeof rawValue !== 'string') {
    return { ok: false, error: `${label} must be a YYYY-MM-DD date string.` };
  }

  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    return { ok: false, error: `${label} must use YYYY-MM-DD format.` };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));

  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return { ok: false, error: `${label} must be a valid calendar date.` };
  }

  return { ok: true, value: trimmed };
}

function validateCoordinate(rawValue, { label, min, max }) {
  if (rawValue === undefined || rawValue === null) {
    return { ok: true, value: null };
  }

  let numericValue;
  if (typeof rawValue === 'number') {
    numericValue = rawValue;
  } else if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed) {
      return { ok: true, value: null };
    }
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
      return { ok: false, error: `${label} must be a valid number between ${min} and ${max}.` };
    }
    numericValue = Number(trimmed);
  } else {
    return { ok: false, error: `${label} must be a valid number between ${min} and ${max}.` };
  }

  if (!Number.isFinite(numericValue) || numericValue < min || numericValue > max) {
    return { ok: false, error: `${label} must be between ${min} and ${max}.` };
  }

  return { ok: true, value: Math.round(numericValue * 1e6) / 1e6 };
}

const MAX_TAGS_PER_MEMORY = 20;
const MAX_TAG_NAME_LENGTH = 50;
const MAX_TAG_SLUG_LENGTH = 60;

const MEMORY_SORT_ORDER_MAP = Object.freeze({
  newest: 'm.memory_date DESC, m.id DESC',
  oldest: 'm.memory_date ASC, m.id ASC',
  title: 'm.title ASC, m.id ASC',
  alphabetical: 'm.title ASC, m.id ASC',
});

const FAVOURITES_SORT_ORDER_MAP = Object.freeze({
  newest: 'm.memory_date DESC, m.id DESC',
  oldest: 'm.memory_date ASC, m.id ASC',
  recent: 'f.created_at DESC, m.memory_date DESC, m.id DESC',
});

function getTodayLocalIsoDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function toCanonicalTagSlug(normalizedName) {
  const ascii = normalizedName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const slug = ascii
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_TAG_SLUG_LENGTH)
    .replace(/-+$/g, '');

  return slug;
}

/**
 * Normalizes tags supplied as an array of strings or comma-separated text.
 * Enforces schema column lengths (name <= 50, slug <= 60) and deduplicates by canonical slug.
 */
function normalizeTagsInput(rawTags) {
  if (rawTags === undefined || rawTags === null) {
    return { ok: true, provided: false, tags: [], error: null };
  }

  let rawItems;
  if (typeof rawTags === 'string') {
    rawItems = rawTags.split(',');
  } else if (Array.isArray(rawTags)) {
    rawItems = rawTags;
  } else {
    return {
      ok: false,
      provided: true,
      tags: [],
      error: 'Tags must be an array of tag names or a comma-separated string.',
    };
  }

  const normalized = [];
  const seenSlugs = new Set();

  for (const item of rawItems) {
    if (typeof item !== 'string') {
      return {
        ok: false,
        provided: true,
        tags: [],
        error: 'Each tag must be a text value.',
      };
    }

    const cleanName = item.trim().replace(/\s+/g, ' ');
    if (!cleanName) continue;

    if (cleanName.length > MAX_TAG_NAME_LENGTH) {
      return {
        ok: false,
        provided: true,
        tags: [],
        error: `Each tag must be ${MAX_TAG_NAME_LENGTH} characters or fewer.`,
      };
    }

    const slug = toCanonicalTagSlug(cleanName);
    if (!slug) {
      return {
        ok: false,
        provided: true,
        tags: [],
        error: 'Each tag must contain at least one letter or number.',
      };
    }

    if (seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);
    normalized.push({ name: cleanName, slug });

    if (normalized.length > MAX_TAGS_PER_MEMORY) {
      return {
        ok: false,
        provided: true,
        tags: [],
        error: `You can attach at most ${MAX_TAGS_PER_MEMORY} tags per memory.`,
      };
    }
  }

  return { ok: true, provided: true, tags: normalized, error: null };
}

function validateMemoryPayload(body, options = {}) {
  const isUpdate = Boolean(options.isUpdate);
  const payload = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const errors = {};

  const titleCheck = validateTextField(payload.title, {
    label: 'Title',
    required: true,
    maxLength: 150,
  });
  if (!titleCheck.ok) errors.title = titleCheck.error;

  const locationCheck = validateTextField(payload.locationName, {
    label: 'Location',
    required: true,
    maxLength: 180,
  });
  if (!locationCheck.ok) errors.locationName = locationCheck.error;

  const captionCheck = validateTextField(payload.shortCaption, {
    label: 'Short caption',
    required: true,
    maxLength: 140,
  });
  if (!captionCheck.ok) errors.shortCaption = captionCheck.error;

  const moodCheck = validateTextField(payload.mood, {
    label: 'Mood',
    required: false,
    maxLength: 40,
  });
  if (!moodCheck.ok) errors.mood = moodCheck.error;

  const storyCheck = validateTextField(payload.story, {
    label: 'Story',
    required: false,
    maxLength: null,
  });
  if (!storyCheck.ok) errors.story = storyCheck.error;

  const dateCheck = validateCalendarDate(payload.memoryDate, 'Memory date');
  if (!dateCheck.ok) {
    errors.memoryDate = dateCheck.error;
  } else if (dateCheck.value === null) {
    errors.memoryDate = 'Memory date is required.';
  } else if (dateCheck.value > getTodayLocalIsoDate()) {
    errors.memoryDate = 'Memory date cannot be in the future.';
  }

  const hasLatitude =
    Object.prototype.hasOwnProperty.call(payload, 'latitude') && payload.latitude !== undefined;
  const latCheck = hasLatitude
    ? validateCoordinate(payload.latitude, { label: 'Latitude', min: -90, max: 90 })
    : { ok: true, value: undefined };
  if (!latCheck.ok) errors.latitude = latCheck.error;

  const hasLongitude =
    Object.prototype.hasOwnProperty.call(payload, 'longitude') && payload.longitude !== undefined;
  const lngCheck = hasLongitude
    ? validateCoordinate(payload.longitude, { label: 'Longitude', min: -180, max: 180 })
    : { ok: true, value: undefined };
  if (!lngCheck.ok) errors.longitude = lngCheck.error;

  const hasTags = Object.prototype.hasOwnProperty.call(payload, 'tags') && payload.tags !== undefined;
  const tagsCheck = hasTags
    ? normalizeTagsInput(payload.tags)
    : { ok: true, provided: false, tags: [], error: null };
  if (!tagsCheck.ok) errors.tags = tagsCheck.error;

  const hasFavourite =
    Object.prototype.hasOwnProperty.call(payload, 'isFavourite') &&
    payload.isFavourite !== undefined;
  if (hasFavourite && typeof payload.isFavourite !== 'boolean') {
    errors.isFavourite = 'isFavourite must be a boolean (true or false).';
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors, data: null };
  }

  return {
    ok: true,
    errors: {},
    data: {
      title: titleCheck.value,
      memoryDate: dateCheck.value,
      locationName: locationCheck.value,
      mood: moodCheck.value,
      shortCaption: captionCheck.value,
      story: storyCheck.value,
      hasLatitude,
      latitude: hasLatitude ? latCheck.value : isUpdate ? undefined : null,
      hasLongitude,
      longitude: hasLongitude ? lngCheck.value : isUpdate ? undefined : null,
      hasTags: tagsCheck.provided,
      tags: tagsCheck.tags,
      hasFavourite,
      isFavourite: hasFavourite ? payload.isFavourite : false,
    },
  };
}

function parseMemoryListQuery(query = {}) {
  const errors = {};

  const search = typeof query.search === 'string' ? query.search.trim().slice(0, 150) : '';

  let journeyId = null;
  if (query.journeyId !== undefined && query.journeyId !== null) {
    const rawJourney = String(query.journeyId).trim();
    if (rawJourney && rawJourney.toLowerCase() !== 'all') {
      journeyId = parsePositiveIntId(rawJourney);
      if (!journeyId) {
        errors.journeyId = 'journeyId filter must be a positive integer.';
      }
    }
  }

  let year = null;
  if (query.year !== undefined && query.year !== null) {
    const rawYear = String(query.year).trim();
    if (rawYear && rawYear.toLowerCase() !== 'all') {
      if (!/^\d{4}$/.test(rawYear)) {
        errors.year = 'year filter must be a 4-digit year.';
      } else {
        year = Number(rawYear);
      }
    }
  }

  let mood = null;
  if (query.mood !== undefined && query.mood !== null) {
    const rawMood = String(query.mood).trim();
    if (rawMood && rawMood.toLowerCase() !== 'all') {
      if (rawMood.length > 40) {
        errors.mood = 'mood filter must be 40 characters or fewer.';
      } else {
        mood = rawMood;
      }
    }
  }

  let favouritesOnly = false;
  if (query.favouritesOnly !== undefined && query.favouritesOnly !== null) {
    const rawFav = String(query.favouritesOnly).trim().toLowerCase();
    if (rawFav === 'true' || rawFav === '1') {
      favouritesOnly = true;
    } else if (rawFav && rawFav !== 'false' && rawFav !== '0') {
      errors.favouritesOnly = 'favouritesOnly must be true or false.';
    }
  }

  const rawSort = typeof query.sort === 'string' ? query.sort.trim().toLowerCase() : 'newest';
  const sort = Object.prototype.hasOwnProperty.call(MEMORY_SORT_ORDER_MAP, rawSort)
    ? rawSort
    : 'newest';

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors, filters: null };
  }

  return {
    ok: true,
    errors: {},
    filters: {
      search,
      journeyId,
      year,
      mood,
      favouritesOnly,
      sort,
      orderBySql: MEMORY_SORT_ORDER_MAP[sort],
    },
  };
}

function parseFavouritesListSort(query = {}) {
  const rawSort = typeof query.sort === 'string' ? query.sort.trim().toLowerCase() : 'newest';
  const sort = Object.prototype.hasOwnProperty.call(FAVOURITES_SORT_ORDER_MAP, rawSort)
    ? rawSort
    : 'newest';
  return {
    sort,
    orderBySql: FAVOURITES_SORT_ORDER_MAP[sort],
  };
}

module.exports = {
  MAX_TAGS_PER_MEMORY,
  MAX_TAG_NAME_LENGTH,
  MAX_TAG_SLUG_LENGTH,
  parsePositiveIntId,
  escapeLikePattern,
  normalizeTagsInput,
  validateMemoryPayload,
  parseMemoryListQuery,
  parseFavouritesListSort,
};
