/**
 * Pedagogo Desk V2: Same-Origin Cloud Sync & Phone-Pairing Client
 * Talks exclusively to `/pedagogo/*` on the same origin (or Vercel same-origin rewrite) using
 * first-party `HttpOnly; Secure; SameSite=Lax` refresh cookies + 15-min in-memory JWT.
 * Zero credentials ever stored in localStorage.
 */

export const OFFLINE_GRACE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const SYNC_PUSH_MAX_ITEMS = 25;
export const SYNC_PUSH_MAX_BYTES = 200_000;
export const SYNC_PULL_PAGE_SIZE = 500;
export const SYNC_PULL_MAX_PAGES = 40;

const AUTH_CHANNEL_NAME = 'pedagogo-desk-auth';
const REFRESH_LOCK_NAME = 'pedagogo-desk-auth-refresh';

function utf8ByteLength(str) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  return str.length * 2;
}

/**
 * Split queued outbox mutations into bounded push batches that respect both
 * server count caps (`max(100)`) and Fastify bodyLimit (`262_144` bytes).
 */
export function chunkOutboxMutations(
  outbox = [],
  maxItems = SYNC_PUSH_MAX_ITEMS,
  maxBytes = SYNC_PUSH_MAX_BYTES,
) {
  const batches = [];
  let current = [];
  let currentBytes = 20; // '{"mutations":[]}'

  for (const m of outbox) {
    const wire = {
      clientMutationId: m.clientMutationId,
      entityType: m.entityType,
      entityId: m.entityId,
      op: m.op,
      expectedRevision: m.expectedRevision,
      payload: m.payload,
    };
    const itemBytes = utf8ByteLength(JSON.stringify(wire)) + 1;
    if (
      current.length > 0 &&
      (current.length >= maxItems || currentBytes + itemBytes > maxBytes)
    ) {
      batches.push(current);
      current = [];
      currentBytes = 20;
    }
    current.push({ local: m, wire });
    currentBytes += itemBytes;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

export class PedagogoCloudSync {
  constructor({
    store,
    onStateChange = null,
    onRevoked = null,
    onDisconnected = null,
    fetchImpl = null,
    baseUrl = '',
  } = {}) {
    this.store = store;
    this.onStateChange = onStateChange;
    this.onRevoked = onRevoked;
    this.onDisconnected = onDisconnected;
    this.fetch = fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
    this.baseUrl = baseUrl;
    this.accessToken = null;
    this.accessTokenExpiresAtMs = 0;
    this.status = 'local'; // 'local' | 'syncing' | 'synced' | 'offline' | 'paused'
    this.statusMessage = 'Connecting to The Nest...';
    this.lastError = null;
    this.inFlight = null;
    this._needsResync = false;
    this._refreshInFlight = null;
    this._revokedNotified = false;
    this._authChannel = null;

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this._authChannel = new BroadcastChannel(AUTH_CHANNEL_NAME);
        if (typeof this._authChannel.unref === 'function') {
          this._authChannel.unref();
        }
        this._authChannel.onmessage = (event) => {
          const msg = event?.data;
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'token_refreshed' && msg.accessToken && Number(msg.accessTokenExpiresAtMs) > this.accessTokenExpiresAtMs) {
            this.accessToken = msg.accessToken;
            this.accessTokenExpiresAtMs = Number(msg.accessTokenExpiresAtMs);
            this._revokedNotified = false;
          } else if (msg.type === 'session_revoked') {
            this.accessToken = null;
            this.accessTokenExpiresAtMs = 0;
            this._notifyRevoked();
          } else if (msg.type === 'session_disconnected') {
            this.accessToken = null;
            this.accessTokenExpiresAtMs = 0;
            if (typeof this.onDisconnected === 'function') {
              try {
                void this.onDisconnected();
              } catch {
                // Ignore handler errors during teardown
              }
            }
          }
        };
      } catch {
        this._authChannel = null;
      }
    }
  }

  destroy() {
    if (this._authChannel) {
      try {
        this._authChannel.close();
      } catch {
        /* ignore */
      }
      this._authChannel = null;
    }
  }

  _broadcastAuth(message) {
    if (!this._authChannel) return;
    try {
      this._authChannel.postMessage(message);
    } catch {
      /* ignore closed channel */
    }
  }

  async _readSyncMeta() {
    if (!this.store) return null;
    if (typeof this.store.getSyncMeta === 'function') return this.store.getSyncMeta();
    return (await this.store.loadAll()).syncMeta;
  }

  async _readProfile() {
    if (!this.store) return null;
    if (typeof this.store.getProfile === 'function') return this.store.getProfile();
    return (await this.store.loadAll()).profile;
  }

  async _readOutbox() {
    if (!this.store) return [];
    if (typeof this.store.getOutbox === 'function') return this.store.getOutbox();
    return (await this.store.loadAll()).outbox || [];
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

  _notifyRevoked() {
    if (this._revokedNotified) return;
    this._revokedNotified = true;
    if (typeof this.onRevoked === 'function') {
      try {
        void this.onRevoked();
      } catch {
        // Ignore handler errors during teardown
      }
    }
  }

  async _request(path, { method = 'GET', body = null, auth = true, retryRefresh = true } = {}) {
    if (!this.fetch) throw new Error('Fetch API unavailable.');
    const headers = { Accept: 'application/json' };
    if (body !== null) headers['Content-Type'] = 'application/json';
    const usedToken = auth ? this.accessToken : null;
    if (usedToken) headers.Authorization = `Bearer ${usedToken}`;

    const res = await this.fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      credentials: 'include', // sends first-party HttpOnly cookie strictly to /pedagogo/auth
      body: body !== null ? JSON.stringify(body) : undefined,
    });

    if (res.status === 401 && auth && retryRefresh) {
      if (usedToken && this.accessToken === usedToken) {
        this.accessToken = null;
        this.accessTokenExpiresAtMs = 0;
      }
      const refreshStatus = await this.refreshAccessTokenWithStatus();
      if (refreshStatus === 'OK') {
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

  /**
   * Attempt silent first-party HttpOnly cookie refresh with explicit separation between:
   * - 'OK': verified auth (HTTP 200 with accessToken)
   * - 'UNAUTHORIZED': revoked/expired/missing session (HTTP 401 ONLY)
   * - 'FORBIDDEN': origin allowlist rejection (HTTP 403 — lock safely WITHOUT wiping local data)
   * - 'OFFLINE': transient unreachable/cold-start states (network error, timeout, or 5xx)
   *
   * Serialized both in-tab (`_refreshInFlight`) and across same-origin tabs (Web Locks API +
   * BroadcastChannel) so sibling tabs never replay a rotated refresh cookie and trigger revocation.
   */
  async refreshAccessTokenWithStatus({ timeoutMs = 8000 } = {}) {
    if (this._refreshInFlight) return this._refreshInFlight;
    const runLocked = async () => {
      const execute = async () => {
        // Another tab may have broadcast a fresh token while we waited for the lock
        if (this.accessToken && Date.now() < this.accessTokenExpiresAtMs - 60_000) {
          return 'OK';
        }
        return this._doRefreshAccessTokenWithStatus({ timeoutMs });
      };
      if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
        return navigator.locks.request(REFRESH_LOCK_NAME, execute);
      }
      return execute();
    };
    const p = runLocked().finally(() => {
      if (this._refreshInFlight === p) {
        this._refreshInFlight = null;
      }
    });
    this._refreshInFlight = p;
    return p;
  }

  async _doRefreshAccessTokenWithStatus({ timeoutMs = 8000 } = {}) {
    if (!this.fetch) return 'OFFLINE';
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return 'OFFLINE';
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timer = null;
    if (controller && timeoutMs > 0) {
      timer = setTimeout(() => controller.abort(), timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
    }

    try {
      const res = await this.fetch(`${this.baseUrl}/pedagogo/auth/refresh`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: '{}',
        signal: controller?.signal,
      });

      if (res.status === 401) {
        this.accessToken = null;
        this.accessTokenExpiresAtMs = 0;
        return 'UNAUTHORIZED';
      }

      if (res.status === 403) {
        this.accessToken = null;
        this.accessTokenExpiresAtMs = 0;
        return 'FORBIDDEN';
      }

      if (res.status >= 500 || res.status === 408 || res.status === 429) {
        return 'OFFLINE';
      }

      const data = await res.json().catch(() => null);
      if (res.ok && data && data.accessToken) {
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        this.accessToken = data.accessToken;
        this.accessTokenExpiresAtMs = data.accessTokenExpiresAt
          ? new Date(data.accessTokenExpiresAt).getTime()
          : nowMs + 14 * 60 * 1000;
        this._revokedNotified = false;
        this._broadcastAuth({
          type: 'token_refreshed',
          accessToken: this.accessToken,
          accessTokenExpiresAtMs: this.accessTokenExpiresAtMs,
        });

        if (this.store) {
          const cur = await this._readSyncMeta();
          await this.store.saveSyncMeta({
            pairedAt: cur?.pairedAt || nowIso,
            lastVerifiedAt: nowIso,
            offlineGraceUntil: new Date(nowMs + OFFLINE_GRACE_TTL_MS).toISOString(),
          });
        }
        return 'OK';
      }

      return 'OFFLINE';
    } catch {
      return 'OFFLINE';
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Backwards-compatible boolean helper wrapping refreshAccessTokenWithStatus(). */
  async refreshAccessToken(options = {}) {
    return (await this.refreshAccessTokenWithStatus(options)) === 'OK';
  }

  /** Exchange a 5-minute pairing code generated in The Nest Android app. */
  async pairWithCode(code, deviceLabel = 'Laptop Browser') {
    const clean = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length < 6) {
      throw new Error('Enter the 6-character pairing code from The Nest Study Hub.');
    }
    const label = String(deviceLabel || '').trim() || 'Laptop Browser';
    const data = await this._request('/pedagogo/auth/pair/exchange', {
      method: 'POST',
      body: { code: clean, deviceLabel: label },
      auth: false,
      retryRefresh: false,
    });
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    this.accessToken = data.accessToken;
    this.accessTokenExpiresAtMs = data.accessTokenExpiresAt
      ? new Date(data.accessTokenExpiresAt).getTime()
      : nowMs + 14 * 60 * 1000;
    this._revokedNotified = false;
    this._broadcastAuth({
      type: 'token_refreshed',
      accessToken: this.accessToken,
      accessTokenExpiresAtMs: this.accessTokenExpiresAtMs,
    });

    await this.store.saveSyncMeta({
      pairedAt: nowIso,
      pairedLabel: label,
      lastVerifiedAt: nowIso,
      offlineGraceUntil: new Date(nowMs + OFFLINE_GRACE_TTL_MS).toISOString(),
    });
    this.setStatus('synced', 'Paired with The Nest');
    await this.syncNow();
    return data;
  }

  /** Disconnect this laptop session, revoke server refresh session, and clear local pair metadata. */
  async disconnect({ wipe = false } = {}) {
    try {
      await this._request('/pedagogo/auth/logout', { method: 'POST', body: {}, auth: true, retryRefresh: false });
    } catch {
      // Clear local session regardless of network state
    }
    this.accessToken = null;
    this.accessTokenExpiresAtMs = 0;
    await this.store.saveSyncMeta({
      pairedAt: null,
      pairedLabel: null,
      lastVerifiedAt: null,
      offlineGraceUntil: null,
    });
    this._broadcastAuth({ type: wipe ? 'session_revoked' : 'session_disconnected' });
    this.setStatus('local', 'Disconnected from The Nest');
  }

  /** Push queued outbox mutations and pull tiny monotonic delta changes since lastSeq. */
  async syncNow() {
    if (this.inFlight) {
      this._needsResync = true;
      return this.inFlight;
    }
    const runLoop = async () => {
      let lastResult = null;
      do {
        this._needsResync = false;
        lastResult = await this._doSync();
      } while (this._needsResync && lastResult?.ok);
      return lastResult;
    };
    this.inFlight = runLoop().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  async _doSync() {
    const [outbox, syncMeta] = await Promise.all([this._readOutbox(), this._readSyncMeta()]);
    const pendingCount = outbox.length;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setStatus(
        'offline',
        pendingCount > 0 ? `Offline · ${pendingCount} saved locally` : 'Offline · ready to study',
      );
      return { ok: false, offline: true };
    }

    if (!this.accessToken || Date.now() > this.accessTokenExpiresAtMs - 30_000) {
      if (!this.accessToken && !syncMeta?.pairedAt) {
        this.setStatus(
          'local',
          pendingCount > 0 ? `Local only · ${pendingCount} saved on laptop` : 'Local study desk',
        );
        return { ok: false, unpaired: true };
      }
      const refreshStatus = await this.refreshAccessTokenWithStatus();
      if (refreshStatus === 'UNAUTHORIZED') {
        this.setStatus('paused', 'Session ended — reconnect from The Nest');
        this._broadcastAuth({ type: 'session_revoked' });
        this._notifyRevoked();
        return { ok: false, revoked: true };
      }
      if (refreshStatus === 'FORBIDDEN') {
        this.setStatus('paused', 'Origin blocked — local notes kept safe');
        return { ok: false, forbidden: true };
      }
      if (refreshStatus !== 'OK') {
        this.setStatus(
          'offline',
          pendingCount > 0 ? `Offline · ${pendingCount} saved locally` : 'Offline · ready to study',
        );
        return { ok: false, offline: true };
      }
    }

    this.setStatus('syncing', 'Syncing with The Nest…');

    try {
      // 1. Push idempotent outbox mutations in bounded batches (<= 25 items, <= 200 KB)
      let rejectedCount = 0;
      if (outbox.length > 0) {
        const batches = chunkOutboxMutations(outbox);
        for (const batch of batches) {
          const pushRes = await this._request('/pedagogo/sync/push', {
            method: 'POST',
            body: {
              mutations: batch.map((entry) => entry.wire),
            },
          });

          const results = Array.isArray(pushRes?.results) ? pushRes.results : [];
          const resultById = new Map(results.map((r) => [r.clientMutationId, r]));
          for (const entry of batch) {
            const resItem = resultById.get(entry.local.clientMutationId);
            if (!resItem) continue; // Never drop unacknowledged mutations
            if (
              resItem.status === 'applied' ||
              resItem.status === 'duplicate' ||
              resItem.status === 'conflict_copy' ||
              resItem.status === 'rejected'
            ) {
              if (resItem.status === 'rejected') rejectedCount += 1;
              await this.store.removeOutboxMutation(entry.local.id);
            }
          }
        }
      }

      // 2. Pull tiny monotonic deltas in pages until caught up
      let cursor = Number(syncMeta?.lastSeq || 0);
      for (let page = 0; page < SYNC_PULL_MAX_PAGES; page++) {
        const pullRes = await this._request(`/pedagogo/sync/changes?since=${cursor}`, { method: 'GET' });
        await this.applyServerChanges(pullRes);

        const parsedSeq = Number(pullRes?.latestSeq);
        const nextSeq = Number.isFinite(parsedSeq) ? parsedSeq : cursor;
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        await this.store.saveSyncMeta({
          lastSeq: Math.max(cursor, nextSeq),
          lastSyncedAt: nowIso,
          lastVerifiedAt: nowIso,
          offlineGraceUntil: new Date(nowMs + OFFLINE_GRACE_TTL_MS).toISOString(),
        });

        const pageCount = Array.isArray(pullRes?.changes) ? pullRes.changes.length : 0;
        if (pageCount < SYNC_PULL_PAGE_SIZE || nextSeq <= cursor) {
          cursor = Math.max(cursor, nextSeq);
          break;
        }
        cursor = nextSeq;
      }

      this.setStatus(
        'synced',
        rejectedCount > 0 ? `Synced (${rejectedCount} item skipped)` : 'Synced with The Nest',
      );
      return { ok: true, latestSeq: cursor, rejectedCount };
    } catch (err) {
      const remaining = (await this._readOutbox()).length;
      if (err?.status === 401) {
        this.accessToken = null;
        this.accessTokenExpiresAtMs = 0;
        this.setStatus('paused', 'Session ended — reconnect from The Nest', err.message);
        this._broadcastAuth({ type: 'session_revoked' });
        this._notifyRevoked();
        return { ok: false, revoked: true, error: err?.message };
      }
      if (err?.status === 403) {
        this.accessToken = null;
        this.accessTokenExpiresAtMs = 0;
        this.setStatus(
          'paused',
          remaining > 0 ? `Sync blocked (403) · ${remaining} kept safe locally` : 'Sync blocked (403) — check origin allowlist',
          err.message,
        );
        return { ok: false, forbidden: true, error: err?.message };
      }
      this.setStatus(
        'paused',
        remaining > 0 ? `Sync paused · ${remaining} saved locally` : 'Sync paused — retry',
        err?.message || 'Network unavailable',
      );
      return { ok: false, error: err?.message };
    }
  }

  async applyServerChanges(pullRes) {
    if (!pullRes || typeof pullRes !== 'object') return;
    const pendingOutbox = await this._readOutbox();
    const pendingKeys = new Set(pendingOutbox.map((m) => `${m.entityType}:${m.entityId}`));
    const hasPendingProfile = pendingOutbox.some((m) => m.entityType === 'profile');

    if (pullRes.profile && !hasPendingProfile) {
      const cur = await this._readProfile();
      await this.store.saveEntity(
        'profile',
        {
          ...cur,
          ...pullRes.profile,
          id: 'current',
          cheerNote: pullRes.cheerNote ?? cur?.cheerNote ?? null,
        },
        { queueSync: false },
      );
    } else if (pullRes.cheerNote !== undefined) {
      const cur = await this._readProfile();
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
      // Never overwrite local entities that still have unpushed mutations in the outbox
      if (pendingKeys.has(`${ch.entityType}:${ch.entityId}`)) continue;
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
