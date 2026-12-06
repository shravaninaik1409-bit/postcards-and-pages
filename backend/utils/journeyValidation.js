const ALLOWED_FILTERS = new Set(['all', 'recent', 'favourites']);

const SORT_ORDER_MAP = Object.freeze({
  newest: 'COALESCE(j.start_date, DATE(j.created_at)) DESC, j.id DESC',
  oldest: 'COALESCE(j.start_date, DATE(j.created_at)) ASC, j.id ASC',
  alphabetical: 'j.title ASC, j.id ASC',
});

/**
 * Validates route parameters as positive unsigned 32-bit integers.
 * Rejects non-digits, leading zeros, decimals, negatives, and whitespace.
 */
function parsePositiveIntId(rawId) {
  if (typeof rawId !== 'string' || !/^[1-9]\d*$/.test(rawId)) {
    return null;
  }
  const num = Number(rawId);
  if (!Number.isSafeInteger(num) || num <= 0 || num > 4294967295) {
    return null;
  }
  return num;
}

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

function validateJourneyPayload(body) {
  const payload = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const errors = {};

  const titleCheck = validateTextField(payload.title, {
    label: 'Title',
    required: true,
    maxLength: 150,
  });
  if (!titleCheck.ok) errors.title = titleCheck.error;

  const destinationCheck = validateTextField(payload.destination, {
    label: 'Destination',
    required: true,
    maxLength: 150,
  });
  if (!destinationCheck.ok) errors.destination = destinationCheck.error;

  const countryCheck = validateTextField(payload.country, {
    label: 'Country',
    required: true,
    maxLength: 100,
  });
  if (!countryCheck.ok) errors.country = countryCheck.error;

  const stateCheck = validateTextField(payload.state, {
    label: 'State',
    required: false,
    maxLength: 100,
  });
  if (!stateCheck.ok) errors.state = stateCheck.error;

  const descriptionCheck = validateTextField(payload.description, {
    label: 'Description',
    required: false,
    maxLength: null,
  });
  if (!descriptionCheck.ok) errors.description = descriptionCheck.error;

  const startDateCheck = validateCalendarDate(payload.startDate, 'Start date');
  if (!startDateCheck.ok) errors.startDate = startDateCheck.error;

  const endDateCheck = validateCalendarDate(payload.endDate, 'End date');
  if (!endDateCheck.ok) errors.endDate = endDateCheck.error;

  if (startDateCheck.ok && endDateCheck.ok && endDateCheck.value !== null) {
    if (startDateCheck.value === null) {
      errors.endDate = 'Start date is required when an end date is provided.';
    } else if (endDateCheck.value < startDateCheck.value) {
      errors.endDate = 'End date cannot be earlier than start date.';
    }
  }

  const latCheck = validateCoordinate(payload.latitude, {
    label: 'Latitude',
    min: -90,
    max: 90,
  });
  if (!latCheck.ok) errors.latitude = latCheck.error;

  const lngCheck = validateCoordinate(payload.longitude, {
    label: 'Longitude',
    min: -180,
    max: 180,
  });
  if (!lngCheck.ok) errors.longitude = lngCheck.error;

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors, data: null };
  }

  return {
    ok: true,
    errors: {},
    data: {
      title: titleCheck.value,
      destination: destinationCheck.value,
      country: countryCheck.value,
      state: stateCheck.value,
      description: descriptionCheck.value,
      startDate: startDateCheck.value,
      endDate: endDateCheck.value,
      latitude: latCheck.value,
      longitude: lngCheck.value,
    },
  };
}

function parseListQuery(query = {}) {
  const search = typeof query.search === 'string' ? query.search.trim().slice(0, 150) : '';
  const rawFilter = typeof query.filter === 'string' ? query.filter.trim().toLowerCase() : 'all';
  const filter = ALLOWED_FILTERS.has(rawFilter) ? rawFilter : 'all';
  const rawSort = typeof query.sort === 'string' ? query.sort.trim().toLowerCase() : 'newest';
  const sort = Object.prototype.hasOwnProperty.call(SORT_ORDER_MAP, rawSort) ? rawSort : 'newest';

  return {
    search,
    filter,
    sort,
    orderBySql: SORT_ORDER_MAP[sort],
  };
}

function escapeLikePattern(value) {
  return String(value || '').replace(/[\\%_]/g, '\\$&');
}

module.exports = {
  parsePositiveIntId,
  validateJourneyPayload,
  parseListQuery,
  escapeLikePattern,
};
