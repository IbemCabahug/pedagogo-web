/**
 * Pedagogo Desk V2: Same-Origin Cloud Sync & Phone-Pairing Client
 * Talks exclusively to `/pedagogo/*` on the same `@journey/api` origin using
 * first-party `HttpOnly; Secure; SameSite=Lax` refresh cookies + 15-min in-memory JWT.
 * Zero credentials ever stored in localStorage; graceful local-only fallback when offline/unpaired.
 */

export class PedagogoCloudSync {
  constructor({ store, onStateChange = null, fetchImpl = null, baseUrl = '' } = {}) {
    this.store = store;
    this.onStateChange = onStateChange;
    this.fetch = fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
    this.baseUrl = baseUrl;
    this.accessToken = null;
    this.accessTokenExpiresAtMs = 0;
    this.status = 'local'; // 'local' | 'syncing' | 'synced' | 'offline' | 'paused'
    this.statusMessage = 'Local study desk (pair with The Nest to sync)';
    this.lastError = null;
    this.inFlight = null;
  }

  emit() {
    if (typeof this.onStateChange === 'function') {
      this.onStateChange({
        status: this.status,
        message: this.statusMessage,
        paired: Boolean(this.accessToken),
        lastError: this.lastError,
      });
    }
  }

  setStatus(status, message, err = null) {
    this.status = status;
    this.statusMessage = message;
    this.lastError = err;
    this.emit();
  }

  async _request(path, { method = 'GET', body = null, auth = true, retryRefresh = true } = {}) {
    if (!this.fetch) throw new Error('Fetch API unavailable.');
    const headers = { Accept: 'application/json' };
    if (body !== null) headers['Content-Type'] = 'application/json';
    if (auth && this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;

    const res = await this.fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      credentials: 'include', // sends first-party HttpOnly cookie strictly to /pedagogo/auth
      body: body !== null ? JSON.stringify(body) : undefined,
    });

    if (res.status === 401 && auth && retryRefresh) {
      const refreshed = await this.refreshAccessToken();
      if (refreshed) {
        return this._request(path, { method, body, auth, retryRefresh: false });
      }
    }

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error(data?.message || `Request failed (${res.status})`);
      err.status = res.status;
      err.code = data?.error || 'request_failed';
      throw err;
    }
    return data;
  }

  /** Attempt silent first-party HttpOnly cookie refresh on page startup. */
  async refreshAccessToken() {
    if (!this.fetch) return false;
    try {
      const data = await this._request('/pedagogo/auth/refresh', {
        method: 'POST',
        body: {},
        auth: false,
        retryRefresh: false,
      });
      if (data && data.accessToken) {
        this.accessToken = data.accessToken;
        this.accessTokenExpiresAtMs = data.accessTokenExpiresAt
          ? new Date(data.accessTokenExpiresAt).getTime()
          : Date.now() + 14 * 60 * 1000;
        return true;
      }
      return false;
    } catch {
      this.accessToken = null;
      this.accessTokenExpiresAtMs = 0;
      return false;
    }
  }

  /** Exchange a 5-minute pairing code generated in The Nest Android app. */
  async pairWithCode(code, deviceLabel = 'Laptop Browser') {
    const clean = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length < 6) {
      throw new Error('Enter the 6-character pairing code from The Nest Study Hub.');
    }
    const data = await this._request('/pedagogo/auth/pair/exchange', {
      method: 'POST',
      body: { code: clean, deviceLabel },
      auth: false,
      retryRefresh: false,
    });
    this.accessToken = data.accessToken;
    this.accessTokenExpiresAtMs = data.accessTokenExpiresAt
      ? new Date(data.accessTokenExpiresAt).getTime()
      : Date.now() + 14 * 60 * 1000;

    await this.store.saveSyncMeta({
      pairedAt: new Date().toISOString(),
      pairedLabel: deviceLabel,
    });
    this.setStatus('synced', 'Paired with The Nest');
    await this.syncNow();
    return data;
  }

  /** Disconnect this laptop session and clear the HttpOnly refresh cookie. */
  async disconnect() {
    try {
      await this._request('/pedagogo/auth/logout', { method: 'POST', body: {}, auth: true, retryRefresh: false });
    } catch {
      // Clear local session regardless of network state
    }
    this.accessToken = null;
    this.accessTokenExpiresAtMs = 0;
    await this.store.saveSyncMeta({ pairedAt: null, pairedLabel: null });
    this.setStatus('local', 'Disconnected — local study desk active');
  }

  /** Push queued outbox mutations and pull tiny monotonic delta changes since lastSeq. */
  async syncNow() {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this._doSync().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  async _doSync() {
    const state = await this.store.loadAll();
    const pendingCount = state.outbox.length;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setStatus(
        'offline',
        pendingCount > 0 ? `Offline · ${pendingCount} saved locally` : 'Offline · ready to study',
      );
      return { ok: false, offline: true };
    }

    if (!this.accessToken || Date.now() > this.accessTokenExpiresAtMs - 30_000) {
      if (!this.accessToken && !state.syncMeta?.pairedAt) {
        this.setStatus(
          'local',
          pendingCount > 0 ? `Local only · ${pendingCount} saved on laptop` : 'Local study desk',
        );
        return { ok: false, unpaired: true };
      }
      const ok = await this.refreshAccessToken();
      if (!ok) {
        this.setStatus(
          'local',
          pendingCount > 0 ? `Local only · ${pendingCount} saved on laptop` : 'Local study desk',
        );
        return { ok: false, unpaired: true };
      }
    }

    this.setStatus('syncing', 'Syncing with The Nest…');

    try {
      // 1. Push idempotent outbox mutations
      if (state.outbox.length > 0) {
        const pushRes = await this._request('/pedagogo/sync/push', {
          method: 'POST',
          body: {
            mutations: state.outbox.map((m) => ({
              clientMutationId: m.clientMutationId,
              entityType: m.entityType,
              entityId: m.entityId,
              op: m.op,
              expectedRevision: m.expectedRevision,
              payload: m.payload,
            })),
          },
        });

        const results = Array.isArray(pushRes?.results) ? pushRes.results : [];
        for (let i = 0; i < state.outbox.length; i++) {
          const mut = state.outbox[i];
          const resItem = results.find((r) => r.clientMutationId === mut.clientMutationId);
          if (!resItem || resItem.status === 'applied' || resItem.status === 'duplicate' || resItem.status === 'conflict_copy') {
            await this.store.removeOutboxMutation(mut.id);
          }
        }
      }

      // 2. Pull tiny monotonic deltas since lastSeq
      const since = Number(state.syncMeta?.lastSeq || 0);
      const pullRes = await this._request(`/pedagogo/sync/changes?since=${since}`, { method: 'GET' });
      await this.applyServerChanges(pullRes);

      const nowIso = new Date().toISOString();
      await this.store.saveSyncMeta({
        lastSeq: Number(pullRes?.latestSeq ?? since),
        lastSyncedAt: nowIso,
      });

      this.setStatus('synced', 'Synced with The Nest');
      return { ok: true, latestSeq: pullRes?.latestSeq ?? since };
    } catch (err) {
      const remaining = (await this.store.loadAll()).outbox.length;
      if (err?.status === 401) {
        this.accessToken = null;
        this.setStatus('paused', 'Session ended — reconnect from The Nest', err.message);
      } else {
        this.setStatus(
          'paused',
          remaining > 0 ? `Sync paused · ${remaining} saved locally` : 'Sync paused — retry',
          err?.message || 'Network unavailable',
        );
      }
      return { ok: false, error: err?.message };
    }
  }

  async applyServerChanges(pullRes) {
    if (!pullRes || typeof pullRes !== 'object') return;
    if (pullRes.profile) {
      const cur = (await this.store.loadAll()).profile;
      await this.store.saveEntity(
        'profile',
        {
          ...cur,
          ...pullRes.profile,
          id: 'current',
          cheerNote: pullRes.cheerNote ?? cur.cheerNote ?? null,
        },
        { queueSync: false },
      );
    } else if (pullRes.cheerNote !== undefined) {
      const cur = (await this.store.loadAll()).profile;
      await this.store.saveEntity('profile', { ...cur, cheerNote: pullRes.cheerNote }, { queueSync: false });
    }

    const mapStore = {
      subject: 'subjects',
      reviewer: 'reviewers',
      study_item: 'study_items',
      lesson_plan: 'lesson_plans',
      task: 'tasks',
    };

    for (const ch of pullRes.changes || []) {
      const storeName = mapStore[ch.entityType];
      if (!storeName || !ch.entityId) continue;
      if (ch.op === 'delete') {
        await this.store.softDeleteEntity(storeName, ch.entityId, { queueSync: false });
      } else if (ch.payload) {
        await this.store.saveEntity(storeName, { ...ch.payload, id: ch.entityId }, { queueSync: false });
      }
    }
  }

  /** Fetch signed private view URL for a compressed notebook photo attached on mobile. */
  async getNotebookPhotoUrl(objectKey) {
    const data = await this._request(`/pedagogo/photos/view-url?key=${encodeURIComponent(objectKey)}`, {
      method: 'GET',
    });
    return data?.url || null;
  }
}
