// Talks to the Express API. Session lives in an httpOnly cookie.
async function request(method, path, body, opts = {}) {
  const headers = { 'x-paws': '1' };
  let payload;
  if (body instanceof Blob) {
    headers['content-type'] = body.type || 'image/jpeg';
    payload = body;
  } else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload, credentials: 'same-origin' });
  } catch {
    throw new Error('Can’t reach Paws right now. Check your connection.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Something went wrong.');
    err.status = res.status;
    throw err;
  }
  return data;
}

export const httpApi = {
  async me() {
    const res = await request('GET', '/api/me');
    return res.user ? res : null;
  },
  register: (username, password) => request('POST', '/api/auth/register', { username, password }),
  login: (username, password) => request('POST', '/api/auth/login', { username, password }),
  logout: () => request('POST', '/api/auth/logout'),
  deleteAccount: () => request('DELETE', '/api/me'),
  saveDog: (dog) => request('PUT', '/api/dog', dog).then((d) => d.dog),
  uploadPhoto: (blob) => request('PUT', '/api/dog/photo', blob).then((d) => d.dog),
  removePhoto: () => request('DELETE', '/api/dog/photo').then((d) => d.dog),
  photoUrl: (dog) => (dog?.hasPhoto ? `/api/dog/photo?v=${dog.photoVersion}` : null),
  listEvents: (from, to) => request('GET', `/api/events?from=${from}&to=${to}`).then((d) => d.events),
  createEvent: (ev) => request('POST', '/api/events', ev).then((d) => d.event),
  updateEvent: (id, patch) => request('PATCH', `/api/events/${id}`, patch).then((d) => d.event),
  deleteEvent: (id) => request('DELETE', `/api/events/${id}`),
};
