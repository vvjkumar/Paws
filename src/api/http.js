// Talks to the Express API. Session lives in an httpOnly cookie.
async function request(method, path, body) {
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

const enc = encodeURIComponent;

export const httpApi = {
  config: () => request('GET', '/api/config').catch(() => ({ google: false })),
  async me() {
    const res = await request('GET', '/api/me');
    return res.user ? res : null;
  },
  register: (username, password, invite) => request('POST', '/api/auth/register', { username, password, invite }),
  login: (username, password, invite) => request('POST', '/api/auth/login', { username, password, invite }),
  logout: () => request('POST', '/api/auth/logout'),
  deleteAccount: () => request('DELETE', '/api/me'),

  // Google: full-page redirect through the server (works in Home Screen apps too)
  googleSignIn(invite) {
    location.href = `/api/auth/google/start${invite ? `?invite=${enc(invite)}` : ''}`;
  },
  googleLink() { location.href = '/api/auth/google/start?mode=link'; },
  googleUnlink: () => request('DELETE', '/api/auth/google'),

  saveDog: (dog) => request('PUT', '/api/dog', dog).then((d) => d.dog),
  uploadPhoto: (blob) => request('PUT', '/api/dog/photo', blob).then((d) => d.dog),
  removePhoto: () => request('DELETE', '/api/dog/photo').then((d) => d.dog),
  photoUrl: (dog) => (dog?.hasPhoto ? `/api/dog/photo?v=${dog.photoVersion}` : null),

  // Pack
  getInvite: () => request('GET', '/api/pack/invite').then((d) => d.invite),
  createInvite: () => request('POST', '/api/pack/invite').then((d) => d.invite),
  revokeInvite: () => request('DELETE', '/api/pack/invite'),
  removeMember: (userId) => request('DELETE', `/api/pack/members/${userId}`),
  leavePack: () => request('POST', '/api/pack/leave'),
  previewInvite: (code) => request('GET', `/api/invites/${enc(code)}`),
  invitePhotoUrl: (preview) => (preview?.hasPhoto ? `/api/invites/${enc(preview.code)}/photo?v=${preview.photoVersion}` : null),
  acceptInvite: (code) => request('POST', `/api/invites/${enc(code)}/accept`),
  inviteLink: (code) => `${location.origin}/join/${code}`,

  listEvents: (from, to) => request('GET', `/api/events?from=${from}&to=${to}`).then((d) => d.events),
  createEvent: (ev) => request('POST', '/api/events', ev).then((d) => d.event),
  updateEvent: (id, patch) => request('PATCH', `/api/events/${id}`, patch).then((d) => d.event),
  deleteEvent: (id) => request('DELETE', `/api/events/${id}`),
};
