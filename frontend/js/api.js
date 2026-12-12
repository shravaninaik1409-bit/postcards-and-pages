/* ==========================================================================
   POSTCARDS & PAGES — SHARED API & SESSION HELPER
   Lightweight wrapper around fetch() for cookie-based Express authentication
   ========================================================================== */

(function (global) {
  'use strict';

  function isLocalRuntimeHost() {
    const loc = global.location;
    const origin = loc && typeof loc.origin === 'string' ? loc.origin : '';
    let hostname = loc && typeof loc.hostname === 'string' ? loc.hostname.toLowerCase() : '';
    if (!hostname && origin) {
      try {
        hostname = new URL(origin).hostname.toLowerCase();
      } catch (_err) {
        hostname = '';
      }
    }
    return !hostname || hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  }

  function resolveApiBaseUrl() {
    if (
      typeof global.POSTCARDS_API_BASE_URL === 'string' &&
      global.POSTCARDS_API_BASE_URL.trim()
    ) {
      return global.POSTCARDS_API_BASE_URL.trim().replace(/\/+$/, '');
    }
    return isLocalRuntimeHost() ? 'http://localhost:5000/api' : '/api';
  }

  function resolveApiOrigin(apiBaseUrl) {
    if (/^https?:\/\//i.test(apiBaseUrl)) {
      return typeof URL === 'function'
        ? new URL(apiBaseUrl).origin
        : apiBaseUrl.replace(/\/api\/?$/, '');
    }
    const locOrigin =
      global.location &&
      typeof global.location.origin === 'string' &&
      global.location.origin !== 'null'
        ? global.location.origin.replace(/\/+$/, '')
        : '';
    return locOrigin;
  }

  const API_BASE_URL = resolveApiBaseUrl();
  const API_ORIGIN = resolveApiOrigin(API_BASE_URL);

  function buildUrl(endpoint) {
    const cleanEndpoint = String(endpoint || '').trim();
    if (!cleanEndpoint) {
      return API_BASE_URL;
    }
    return cleanEndpoint.startsWith('/')
      ? `${API_BASE_URL}${cleanEndpoint}`
      : `${API_BASE_URL}/${cleanEndpoint}`;
  }

  function resolveMediaUrl(mediaPath) {
    if (mediaPath === null || mediaPath === undefined) {
      return '';
    }
    const cleanPath = String(mediaPath).trim();
    if (!cleanPath) {
      return '';
    }

    if (/^(javascript|vbscript):/i.test(cleanPath)) {
      return '';
    }

    if (/^https?:\/\//i.test(cleanPath) || /^blob:/i.test(cleanPath)) {
      return cleanPath;
    }

    if (cleanPath.startsWith('../') || cleanPath.startsWith('./') || /^assets\//i.test(cleanPath)) {
      return cleanPath;
    }

    if (cleanPath.startsWith('/') && !cleanPath.startsWith('//')) {
      return `${API_ORIGIN}${cleanPath}`;
    }

    if (/^uploads\//i.test(cleanPath)) {
      return `${API_ORIGIN}/${cleanPath}`;
    }

    return cleanPath;
  }

  function createApiError(message, details) {
    const error = new Error(message || 'Something went wrong. Please try again.');
    error.name = 'PostcardsApiError';
    if (details && typeof details === 'object') {
      error.status = details.status ?? 0;
      error.data = details.data ?? null;
      error.errors = details.errors ?? null;
      error.isNetworkError = Boolean(details.isNetworkError);
    }
    return error;
  }

  async function request(endpoint, options = {}) {
    const url = buildUrl(endpoint);
    const headers = Object.assign(
      {
        Accept: 'application/json',
      },
      options.headers || {}
    );

    const fetchOptions = Object.assign({}, options, {
      credentials: 'include',
      headers,
    });

    const isFormData =
      (typeof FormData !== 'undefined' && fetchOptions.body instanceof FormData) ||
      (Boolean(fetchOptions.body) &&
        typeof fetchOptions.body === 'object' &&
        Object.prototype.toString.call(fetchOptions.body) === '[object FormData]');

    if (isFormData) {
      delete headers['Content-Type'];
      delete headers['content-type'];
    } else if (fetchOptions.body !== undefined && typeof fetchOptions.body !== 'string') {
      if (!headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = 'application/json';
      }
      fetchOptions.body = JSON.stringify(fetchOptions.body);
    }

    let response;
    try {
      response = await fetch(url, fetchOptions);
    } catch (_networkErr) {
      throw createApiError(
        'Unable to reach the server right now. Please check your connection and try again.',
        { status: 0, isNetworkError: true }
      );
    }

    if (response.status === 204 || response.status === 205) {
      return null;
    }

    let rawText = '';
    try {
      rawText = await response.text();
    } catch (_readErr) {
      throw createApiError('Failed to read the server response. Please try again.', {
        status: response.status,
      });
    }

    let data = null;
    if (rawText && rawText.trim()) {
      try {
        data = JSON.parse(rawText);
      } catch (_parseErr) {
        if (!response.ok) {
          throw createApiError(
            `The server returned an unexpected error (HTTP ${response.status}). Please try again.`,
            { status: response.status }
          );
        }
        throw createApiError('The server returned an invalid response format.', {
          status: response.status,
        });
      }
    }

    if (!response.ok) {
      const serverMessage =
        (data && typeof data.message === 'string' && data.message.trim()) ||
        `Request failed with status ${response.status}.`;
      throw createApiError(serverMessage, {
        status: response.status,
        data,
        errors: data && data.errors && typeof data.errors === 'object' ? data.errors : null,
      });
    }

    return data;
  }

  function get(endpoint, options = {}) {
    return request(endpoint, Object.assign({}, options, { method: 'GET' }));
  }

  function post(endpoint, body, options = {}) {
    return request(endpoint, Object.assign({}, options, { method: 'POST', body }));
  }

  function put(endpoint, body, options = {}) {
    return request(endpoint, Object.assign({}, options, { method: 'PUT', body }));
  }

  function patch(endpoint, body, options = {}) {
    return request(endpoint, Object.assign({}, options, { method: 'PATCH', body }));
  }

  function del(endpoint, options = {}) {
    return request(endpoint, Object.assign({}, options, { method: 'DELETE' }));
  }

  async function getCurrentUser() {
    try {
      const data = await get('/auth/me');
      return {
        authenticated: Boolean(data && data.user),
        user: data && data.user ? data.user : null,
        preferences: data && data.preferences ? data.preferences : null,
      };
    } catch (error) {
      if (error && error.status === 401) {
        return {
          authenticated: false,
          user: null,
          preferences: null,
        };
      }
      throw error;
    }
  }

  function logout() {
    return post('/auth/logout', {});
  }

  async function redirectIfAuthenticated(redirectUrl = 'dashboard.html', onConnectionError) {
    try {
      const session = await getCurrentUser();
      if (session && session.authenticated) {
        global.location.href = redirectUrl;
        return true;
      }
      return false;
    } catch (error) {
      if (typeof onConnectionError === 'function') {
        onConnectionError(error);
      }
      return false;
    }
  }

  global.PostcardsAPI = {
    API_BASE_URL,
    request,
    get,
    post,
    put,
    patch,
    del,
    getCurrentUser,
    logout,
    redirectIfAuthenticated,
    resolveMediaUrl,
  };
})(window);
