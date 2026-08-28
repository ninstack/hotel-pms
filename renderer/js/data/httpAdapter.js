/**
 * data/httpAdapter.js - the same ports, backed by the property server.
 *
 * Nothing here is called while CONFIG.dataSource === 'memory'. It exists
 * now so the seam is real rather than aspirational: when the API lands,
 * flip one config value and delete nothing.
 *
 * Notes for whoever wires this up:
 *  · Every mutating call carries an Idempotency-Key. Generate it ONCE when
 *    the form opens, not per attempt.
 *  · 409 from the check-in endpoint is the room-overlap exclusion
 *    constraint (SQLSTATE 23P01). Surface it as a domain error, not a crash.
 *  · Retry only idempotent verbs; a POST retry is safe only because of the
 *    key, and only when the server honours it.
 */

import { CONFIG } from '../core/config.js';
import { ERROR_CODES } from '../core/runtime.js';

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function mapStatusToCode(status, body) {
  if (body?.code) return body.code;
  switch (status) {
    case 400: return ERROR_CODES.VALIDATION;
    case 403: return ERROR_CODES.FORBIDDEN;
    case 404: return ERROR_CODES.NOT_FOUND;
    case 409: return ERROR_CODES.ROOM_CONFLICT;
    case 422: return ERROR_CODES.PRECONDITION;
    default: return ERROR_CODES.NETWORK;
  }
}

export function createHttpClient({ baseUrl, timeoutMs, retries, getToken } = {}) {
  const base = baseUrl || CONFIG.http.baseUrl;

  async function request(method, path, { body, idempotencyKey, query, attempt = 0 } = {}) {
    const url = new URL(base + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v === undefined || v === null || v === '') continue;
        if (Array.isArray(v)) v.forEach((item) => url.searchParams.append(k, item));
        else url.searchParams.set(k, v);
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs ?? CONFIG.http.timeoutMs);

    const headers = { Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    const token = getToken?.();
    if (token) headers.Authorization = `Bearer ${token}`;

    try {
      const res = await fetch(url, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });

      const text = await res.text();
      const payload = text ? JSON.parse(text) : null;

      if (!res.ok) {
        throw new HttpError(res.status, mapStatusToCode(res.status, payload),
          payload?.message || `${method} ${path} failed (${res.status})`, payload?.details);
      }
      return payload;
    } catch (error) {
      const retryable = error.name === 'AbortError' || error instanceof TypeError;
      if (retryable && attempt < (retries ?? CONFIG.http.retries)) {
        return request(method, path, { body, idempotencyKey, query, attempt: attempt + 1 });
      }
      if (error instanceof HttpError) throw error;
      throw new HttpError(0, ERROR_CODES.NETWORK,
        'Cannot reach the property server. Check the network and try again.');
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    get: (path, query) => request('GET', path, { query }),
    post: (path, body, idempotencyKey) => request('POST', path, { body, idempotencyKey }),
    patch: (path, body, idempotencyKey) => request('PATCH', path, { body, idempotencyKey }),
    del: (path, idempotencyKey) => request('DELETE', path, { idempotencyKey })
  };
}

export function createHttpAdapter(options = {}) {
  const http = createHttpClient(options);

  return {
    kind: 'http',

    rooms: {
      list: () => http.get('/rooms'),
      get: (number) => http.get(`/rooms/${encodeURIComponent(number)}`),
      update: (number, patch) => http.patch(`/rooms/${encodeURIComponent(number)}`, patch),
      assertAssignable: async (numbers) => {
        const res = await http.post('/rooms/check-availability', { roomNumbers: numbers });
        return res?.unavailable ?? [];
      }
    },

    reservations: {
      list: (filters) => http.get('/reservations', filters),
      get: (idOrNo) => http.get(`/reservations/${encodeURIComponent(idOrNo)}`),
      create: (data, key) => http.post('/reservations', data, key),
      update: (id, patch, key) => http.patch(`/reservations/${id}`, patch, key)
    },

    stays: {
      list: (filters) => http.get('/stays', filters),
      get: (id) => http.get(`/stays/${id}`),
      create: (data, key) => http.post('/stays/checkin', data, key),
      update: (id, patch, key) => http.patch(`/stays/${id}`, patch, key)
    },

    folios: {
      list: (filters) => http.get('/folios', filters),
      get: (id) => http.get(`/folios/${id}`),
      postings: (folioId) => http.get(`/folios/${folioId}/postings`),
      postingsForFolios: (ids) => http.get('/folios/postings', { folioId: ids }),
      addPostings: (folioId, list, key) => http.post(`/folios/${folioId}/postings`, { postings: list }, key),
      create: (data) => http.post('/folios', data),
      update: (id, patch) => http.patch(`/folios/${id}`, patch)
    },

    system: {
      reference: () => http.get('/reference'),
      businessDate: async () => (await http.get('/system/business-date'))?.businessDate,
      setBusinessDate: (iso, key) => http.post('/system/business-date', { businessDate: iso }, key),
      cityLedger: () => http.get('/city-ledger'),
      updateCityLedger: (id, patch) => http.patch(`/city-ledger/${id}`, patch),
      reset: async () => { throw new Error('reset is not available against a live server'); }
    }
  };
}
