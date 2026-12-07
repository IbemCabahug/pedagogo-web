/**
 * Pedagogo Desk V2: Same-Origin Cloud Sync & Phone-Pairing Client
 * Talks exclusively to `/pedagogo/*` on the same origin (or Vercel same-origin rewrite) using
 * first-party `HttpOnly; Secure; SameSite=Lax` refresh cookies + 15-min in-memory JWT.
 * Zero credentials ever stored in localStorage.
 */

import { createDefaultProfile, stripRetiredProfileFields } from './idb-store.js';

export const OFFLINE_GRACE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const SYNC_PUSH_MAX_ITEMS = 25;
export const SYNC_PUSH_MAX_BYTES = 200_000;
export const SYNC_PULL_PAGE_SIZE = 500;
export const SYNC_PULL_MAX_PAGES = 40;

const AUTH_CHANNEL_NAME = 'pedagogo-desk-auth';
const REFRESH_LOCK_NAME = 'pedagogo-desk-auth-refresh';

export class SyncFencedError extends Error {
  constructor(message = 'Sync aborted due to session or workspace switch.') {
    super(message);
    this.name = 'SyncFencedError';
    this.code = 'sync_fenced';
  }
}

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
    onLegacyOutboxHold = null,
    fetchImpl = null,
    baseUrl = '',
  } = {}) {
    this.store = store;
    this.onStateChange = onStateChange;
    this.onRevoked = onRevoked;
    this.onDisconnected = onDisconnected;
    this.onLegacyOutboxHold = onLegacyOutboxHold;
    this.fetch = fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
    this.baseUrl = baseUrl;
    this.accessToken = null;
    this.accessTokenExpiresAtMs = 0;
    this.webSessionId = null;
    this.identity = null;
    this.sessionGeneration = 0;
    this.legacyOutboxHold = false;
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
          if (msg.type === 'token_refreshed') {
            const curActorId = this.identity?.actorUserId || null;
            const curWorkspaceId = this.identity?.workspaceOwnerUserId || null;
            const nextActorId = msg.actorUserId || null;
            const nextWorkspaceId = msg.workspaceOwnerUserId || null;
            if (
              (curActorId && nextActorId && curActorId !== nextActorId) ||
              (curWorkspaceId && nextWorkspaceId && curWorkspaceId !== nextWorkspaceId)
            ) {
              this.sessionGeneration += 1;
              this.accessToken = null;
              this.accessTokenExpiresAtMs = 0;
              this.webSessionId = null;
              this.identity = null;
              if (typeof this.onDisconnected === 'function') {
                try {
                  void this.onDisconnected('account_switched');
                } catch {
                  // Ignore handler errors during teardown
                }
              }
              return;
            }
            if (msg.accessToken && Number(msg.accessTokenExpiresAtMs) > this.accessTokenExpiresAtMs) {
              this.accessToken = msg.accessToken;
              this.accessTokenExpiresAtMs = Number(msg.accessTokenExpiresAtMs);
              if (msg.webSessionId) this.webSessionId = msg.webSessionId;
              const nextIdentity = this._extractIdentity(msg);
              if (nextIdentity) this.identity = nextIdentity;
              this._revokedNotified = false;
            }
          } else if (msg.type === 'session_revoked') {
            this.sessionGeneration += 1;
            this.accessToken = null;
            this.accessTokenExpiresAtMs = 0;
            this.webSessionId = null;
            this.identity = null;
            this._notifyRevoked();
          } else if (msg.type === 'session_disconnected') {
            this.sessionGeneration += 1;
            this.accessToken = null;
            this.accessTokenExpiresAtMs = 0;
            this.webSessionId = null;
            this.identity = null;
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

  _extractIdentity(data) {
    if (!data || typeof data !== 'object') return null;
    if (!data.actorUserId || !data.workspaceOwnerUserId) return null;
    return {
      role: data.role === 'helper' ? 'helper' : 'main',
      identityKey: data.identityKey === 'green' ? 'green' : data.identityKey === 'violet' ? 'violet' : null,
      actorUserId: String(data.actorUserId),
      actorLabel: String(data.actorLabel || ''),
      workspaceOwnerUserId: String(data.workspaceOwnerUserId),
      workspaceOwnerLabel: String(data.workspaceOwnerLabel || ''),
    };
  }

  _assertFence(fence) {
    if (!fence) return;
    if (fence.expectedGen !== undefined && this.sessionGeneration !== fence.expectedGen) {
      throw new SyncFencedError('Sync aborted because the Desk session changed.');
    }
    if (
      fence.expectedActorUserId &&
      this.identity?.actorUserId &&
      this.identity.actorUserId !== fence.expectedActorUserId
    ) {
      throw new SyncFencedError('Sync aborted because the paired Nest user changed.');
    }
    if (
      fence.expectedWorkspaceOwnerUserId &&
      this.identity?.workspaceOwnerUserId &&
      this.identity.workspaceOwnerUserId !== fence.expectedWorkspaceOwnerUserId
    ) {
      throw new SyncFencedError('Sync aborted because the active workspace changed.');
    }
  }

  async _reconcileIdentityOnAuth(data, metaPatch = {}) {
    const identity = this._extractIdentity(data);
    const webSessionId = data?.webSessionId || this.webSessionId || null;
    if (!this.store) {
      if (identity) this.identity = identity;
      if (webSessionId) this.webSessionId = webSessionId;
      return { switched: false, legacyHold: false, identity };
    }

    const [prevMeta, pendingOutbox] = await Promise.all([
      this._readSyncMeta(),
      this._readOutbox(),
    ]);

    if (!identity) {
      if (webSessionId) this.webSessionId = webSessionId;
      await this.store.saveSyncMeta({
        ...metaPatch,
        ...(webSessionId ? { webSessionId } : {}),
      });
      return { switched: false, legacyHold: false, identity: null };
    }

    const prevActorId = prevMeta?.actorUserId || null;
    const prevWorkspaceId = prevMeta?.workspaceOwnerUserId || null;
    const isUnboundLegacyOutbox = !prevActorId && pendingOutbox.length > 0;
    const isActorOrWorkspaceSwitch =
      Boolean(prevActorId) &&
      (prevActorId !== identity.actorUserId || prevWorkspaceId !== identity.workspaceOwnerUserId);

    if (isUnboundLegacyOutbox) {
      this.identity = identity;
      if (webSessionId) this.webSessionId = webSessionId;
      this.legacyOutboxHold = true;
      await this.store.saveSyncMeta({
        ...metaPatch,
        webSessionId,
        ...identity,
      });
      if (typeof this.onLegacyOutboxHold === 'function') {
        try {
          void this.onLegacyOutboxHold({ pendingCount: pendingOutbox.length, identity });
        } catch {
          // Non-fatal UI callback error
        }
      }
      return { switched: false, legacyHold: true, identity };
    }

    if (isActorOrWorkspaceSwitch) {
      this.sessionGeneration += 1;
      this.identity = identity;
      if (webSessionId) this.webSessionId = webSessionId;
      this.legacyOutboxHold = false;
      if (typeof this.store.clearWorkspaceData === 'function') {
        await this.store.clearWorkspaceData({
          ...metaPatch,
          webSessionId,
          ...identity,
          localThemeMode: prevMeta?.localThemeMode || 'auto',
        });
      } else {
        await this.store.saveSyncMeta({
          ...metaPatch,
          lastSeq: 0,
          lastSyncedAt: null,
          webSessionId,
          ...identity,
        });
      }
      return { switched: true, legacyHold: false, identity };
    }

    this.identity = identity;
    if (webSessionId) this.webSessionId = webSessionId;
    await this.store.saveSyncMeta({
      ...metaPatch,
      webSessionId,
      ...identity,
    });
    return { switched: false, legacyHold: false, identity };
  }

  async _request(path, { method = 'GET', body = null, auth = true, retryRefresh = true, fence = null } = {}) {
    if (!this.fetch) throw new Error('Fetch API unavailable.');
    this._assertFence(fence);
    const reqGen = this.sessionGeneration;
    const capturedActorId = this.identity?.actorUserId || null;
    const capturedWorkspaceId = this.identity?.workspaceOwnerUserId || null;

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

    if (
      this.sessionGeneration !== reqGen ||
      (capturedActorId && this.identity?.actorUserId && this.identity.actorUserId !== capturedActorId) ||
      (capturedWorkspaceId &&
        this.identity?.workspaceOwnerUserId &&
        this.identity.workspaceOwnerUserId !== capturedWorkspaceId)
    ) {
      throw new SyncFencedError('Session changed during in-flight request.');
    }
    this._assertFence(fence);

    if (res.status === 401 && auth && retryRefresh) {
      if (usedToken && this.accessToken === usedToken && this.sessionGeneration === reqGen) {
        this.accessToken = null;
        this.accessTokenExpiresAtMs = 0;
      }
      const refreshStatus = await this.refreshAccessTokenWithStatus();
      if (refreshStatus === 'OK') {
        if (
          this.sessionGeneration !== reqGen ||
          (capturedActorId && this.identity?.actorUserId && this.identity.actorUserId !== capturedActorId) ||
          (capturedWorkspaceId &&
            this.identity?.workspaceOwnerUserId &&
            this.identity.workspaceOwnerUserId !== capturedWorkspaceId)
        ) {
          throw new SyncFencedError('Refreshed token belongs to a different session; aborting 401 retry.');
        }
        this._assertFence(fence);
        return this._request(path, { method, body, auth, retryRefresh: false, fence });
      }
    }

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error(data?.message || `Request failed (${res.status})`);
      err.status = res.status;
      err.code = data?.error || data?.code || 'request_failed';
      err.data = data;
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

        const cur = this.store ? await this._readSyncMeta() : null;
        const { identity } = await this._reconcileIdentityOnAuth(data, {
          pairedAt: cur?.pairedAt || nowIso,
          lastVerifiedAt: nowIso,
          offlineGraceUntil: new Date(nowMs + OFFLINE_GRACE_TTL_MS).toISOString(),
        });

        this._broadcastAuth({
          type: 'token_refreshed',
          accessToken: this.accessToken,
          accessTokenExpiresAtMs: this.accessTokenExpiresAtMs,
          webSessionId: this.webSessionId,
          ...(identity || {}),
        });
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
    this.sessionGeneration += 1;
    this.accessToken = data.accessToken;
    this.accessTokenExpiresAtMs = data.accessTokenExpiresAt
      ? new Date(data.accessTokenExpiresAt).getTime()
      : nowMs + 14 * 60 * 1000;
    this._revokedNotified = false;

    const { identity, legacyHold } = await this._reconcileIdentityOnAuth(data, {
      pairedAt: nowIso,
      pairedLabel: label,
      lastVerifiedAt: nowIso,
      offlineGraceUntil: new Date(nowMs + OFFLINE_GRACE_TTL_MS).toISOString(),
    });

    this._broadcastAuth({
      type: 'token_refreshed',
      accessToken: this.accessToken,
      accessTokenExpiresAtMs: this.accessTokenExpiresAtMs,
      webSessionId: this.webSessionId,
      ...(identity || {}),
    });

    if (legacyHold) {
      this.setStatus('paused', 'Review saved browser queue before syncing');
      return data;
    }

    this.setStatus('synced', 'Paired with The Nest');
    await this.syncNow();
    return data;
  }

  /** Export any pre-cutover local items + pending outbox so the user can save a JSON copy first. */
  async exportLegacyOutboxBundle() {
    if (!this.store) return null;
    const [snapshot, outbox, syncMeta] = await Promise.all([
      this.store.exportSnapshot(),
      this._readOutbox(),
      this._readSyncMeta(),
    ]);
    return {
      ...snapshot,
      syncMeta,
      pendingOutbox: outbox,
    };
  }

  /** Clear held pre-cutover legacy outbox + stale local cache, keep active pair binding, and sync fresh. */
  async clearLegacyOutboxAndSync() {
    if (!this.store) return { ok: false };
    const cur = await this._readSyncMeta();
    this.sessionGeneration += 1;
    this.legacyOutboxHold = false;
    await this.store.clearWorkspaceData({
      pairedAt: cur?.pairedAt || new Date().toISOString(),
      pairedLabel: cur?.pairedLabel || null,
      lastVerifiedAt: cur?.lastVerifiedAt || new Date().toISOString(),
      offlineGraceUntil: cur?.offlineGraceUntil || null,
      webSessionId: this.webSessionId || cur?.webSessionId || null,
      role: this.identity?.role || cur?.role || null,
      identityKey: this.identity?.identityKey || cur?.identityKey || null,
      actorUserId: this.identity?.actorUserId || cur?.actorUserId || null,
      actorLabel: this.identity?.actorLabel || cur?.actorLabel || null,
      workspaceOwnerUserId: this.identity?.workspaceOwnerUserId || cur?.workspaceOwnerUserId || null,
      workspaceOwnerLabel: this.identity?.workspaceOwnerLabel || cur?.workspaceOwnerLabel || null,
      localThemeMode: cur?.localThemeMode || 'auto',
    });
    return this.syncNow();
  }

  /** Disconnect this laptop session, revoke server refresh session, and clear local pair metadata. */
  async disconnect({ wipe = false } = {}) {
    const syncMeta = await this._readSyncMeta().catch(() => null);
    const expectedSessionId = this.webSessionId || syncMeta?.webSessionId || null;
    const prevToken = this.accessToken;
    this.sessionGeneration += 1;
    try {
      await this._request('/pedagogo/auth/logout', {
        method: 'POST',
        body: expectedSessionId ? { expectedSessionId } : {},
        auth: Boolean(prevToken),
        retryRefresh: false,
      });
    } catch {
      // Clear local session regardless of network state
    }
    this.accessToken = null;
    this.accessTokenExpiresAtMs = 0;
    this.webSessionId = null;
    this.legacyOutboxHold = false;
    // Note: Keep actorUserId & workspaceOwnerUserId in sync_meta when !wipe so same-user offline re-pair keeps cache,
    // while different-user re-pair triggers atomic clearWorkspaceData().
    await this.store.saveSyncMeta({
      webSessionId: null,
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
    let [outbox, syncMeta] = await Promise.all([this._readOutbox(), this._readSyncMeta()]);
    if (!this.identity && syncMeta?.actorUserId && syncMeta?.workspaceOwnerUserId) {
      this.identity = this._extractIdentity(syncMeta);
    }
    if (!this.webSessionId && syncMeta?.webSessionId) {
      this.webSessionId = syncMeta.webSessionId;
    }

    if (this.legacyOutboxHold) {
      this.setStatus('paused', 'Review saved browser queue before syncing');
      return { ok: false, legacyHold: true };
    }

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
      [outbox, syncMeta] = await Promise.all([this._readOutbox(), this._readSyncMeta()]);
      if (this.legacyOutboxHold) {
        this.setStatus('paused', 'Review saved browser queue before syncing');
        return { ok: false, legacyHold: true };
      }
    }

    const fence = {
      expectedGen: this.sessionGeneration,
      expectedActorUserId: this.identity?.actorUserId || syncMeta?.actorUserId || null,
      expectedWorkspaceOwnerUserId:
        this.identity?.workspaceOwnerUserId || syncMeta?.workspaceOwnerUserId || null,
    };

    this.setStatus('syncing', 'Syncing with The Nest…');

    try {
      // 1. Push idempotent outbox mutations in bounded batches (<= 25 items, <= 200 KB)
      let rejectedCount = 0;
      if (outbox.length > 0) {
        const batches = chunkOutboxMutations(outbox);
        for (const batch of batches) {
          this._assertFence(fence);
          const hasV2Binding = Boolean(fence.expectedActorUserId && fence.expectedWorkspaceOwnerUserId);
          const pushBody = hasV2Binding
            ? {
                protocolVersion: 2,
                actorUserId: fence.expectedActorUserId,
                workspaceOwnerUserId: fence.expectedWorkspaceOwnerUserId,
                mutations: batch.map((entry) => entry.wire),
              }
            : {
                mutations: batch.map((entry) => entry.wire),
              };
          const pushRes = await this._request('/pedagogo/sync/push', {
            method: 'POST',
            body: pushBody,
            fence,
          });
          this._assertFence(fence);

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

      // 2. Pull tiny monotonic deltas in pages until caught up (retain watermark before any skipped item)
      let cursor = Number(syncMeta?.lastSeq || 0);
      const startSeq = cursor;
      let firstSkippedSeq = null;
      let latestCursor = cursor;
      for (let page = 0; page < SYNC_PULL_MAX_PAGES; page++) {
        this._assertFence(fence);
        const pullRes = await this._request(`/pedagogo/sync/changes?since=${cursor}`, {
          method: 'GET',
          fence,
        });
        this._assertFence(fence);
        const applyRes = await this.applyServerChanges(pullRes, fence);
        if (
          applyRes?.firstSkippedSeq != null &&
          (firstSkippedSeq === null || applyRes.firstSkippedSeq < firstSkippedSeq)
        ) {
          firstSkippedSeq = applyRes.firstSkippedSeq;
        }

        const parsedSeq = Number(pullRes?.latestSeq);
        const nextSeq = Number.isFinite(parsedSeq) ? parsedSeq : cursor;
        latestCursor = Math.max(cursor, nextSeq);
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const pullIdentity = this._extractIdentity(pullRes);
        if (pullIdentity) {
          this.identity = pullIdentity;
        }
        this._assertFence(fence);
        await this.store.saveSyncMeta({
          lastSeq: firstSkippedSeq !== null ? Math.max(startSeq, firstSkippedSeq - 1) : latestCursor,
          lastSyncedAt: nowIso,
          lastVerifiedAt: nowIso,
          offlineGraceUntil: new Date(nowMs + OFFLINE_GRACE_TTL_MS).toISOString(),
          ...(pullIdentity || {}),
          ...(pullRes?.cheerNote !== undefined ? { cheerNote: pullRes.cheerNote } : {}),
        });

        const pageCount = Array.isArray(pullRes?.changes) ? pullRes.changes.length : 0;
        if (pageCount < SYNC_PULL_PAGE_SIZE || nextSeq <= cursor) {
          cursor = latestCursor;
          break;
        }
        cursor = nextSeq;
      }

      this.setStatus(
        'synced',
        rejectedCount > 0 ? `Synced (${rejectedCount} item skipped)` : 'Synced with The Nest',
      );
      return { ok: true, latestSeq: latestCursor, rejectedCount };
    } catch (err) {
      if (err instanceof SyncFencedError || err?.code === 'sync_fenced') {
        return { ok: false, fenced: true };
      }
      const remaining = (await this._readOutbox()).length;
      if (err?.status === 401) {
        this.accessToken = null;
        this.accessTokenExpiresAtMs = 0;
        this.setStatus('paused', 'Session ended — reconnect from The Nest', err.message);
        this._broadcastAuth({ type: 'session_revoked' });
        this._notifyRevoked();
        return { ok: false, revoked: true, error: err?.message };
      }
      if (err?.code === 'stale_workspace_binding') {
        this.setStatus(
          'paused',
          'Workspace binding changed — refreshing connection',
          err.message,
        );
        return { ok: false, staleBinding: true, error: err?.message };
      }
      if (err?.code === 'upgrade_required_shared_workspace') {
        this.setStatus('paused', err.message || 'Please reload to finish upgrading sync.', err.message);
        return { ok: false, upgradeRequired: true, error: err?.message };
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

  async applyServerChanges(pullRes, fence = null) {
    if (!pullRes || typeof pullRes !== 'object') return { firstSkippedSeq: null };
    this._assertFence(fence);
    const [pendingOutbox, curMeta] = await Promise.all([this._readOutbox(), this._readSyncMeta()]);
    const pendingKeys = new Set(pendingOutbox.map((m) => `${m.entityType}:${m.entityId}`));
    const hasPendingProfile = pendingOutbox.some((m) => m.entityType === 'profile');
    const effectiveRole = pullRes.role || this.identity?.role || curMeta?.role || 'main';

    if (pullRes.profile && !hasPendingProfile) {
      const cur = await this._readProfile();
      const cleanIncoming = stripRetiredProfileFields(pullRes.profile);
      await this.store.saveEntity(
        'profile',
        {
          ...cur,
          ...cleanIncoming,
          id: 'current',
          cheerNote: pullRes.cheerNote ?? cur?.cheerNote ?? null,
        },
        { queueSync: false },
      );
    } else if (pullRes.profile === null && effectiveRole === 'helper') {
      await this.store.saveEntity(
        'profile',
        {
          ...createDefaultProfile(),
          id: 'current',
          cheerNote: pullRes.cheerNote ?? null,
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

    let firstSkippedSeq = null;
    for (const ch of pullRes.changes || []) {
      this._assertFence(fence);
      if (ch.entityType === 'profile') continue; // pullRes.profile is authoritative; ignore historical profile deltas
      const storeName = mapStore[ch.entityType];
      if (!storeName || !ch.entityId) continue;
      // Never overwrite local entities that still have unpushed mutations in the outbox
      if (pendingKeys.has(`${ch.entityType}:${ch.entityId}`)) {
        const seq = Number(ch.seq);
        if (Number.isFinite(seq) && (firstSkippedSeq === null || seq < firstSkippedSeq)) {
          firstSkippedSeq = seq;
        }
        continue;
      }

      const existingLocal =
        this.store.driver && typeof this.store.driver.get === 'function'
          ? await this.store.driver.get(storeName, ch.entityId)
          : null;

      if (ch.op === 'delete') {
        const incomingRev = Number(ch.payload?.revision || 0);
        if (existingLocal && incomingRev > 0 && Number(existingLocal.revision || 0) > incomingRev) {
          continue;
        }
        await this.store.softDeleteEntity(storeName, ch.entityId, { queueSync: false });
      } else if (ch.payload) {
        if (
          existingLocal &&
          ch.payload.revision !== undefined &&
          Number(existingLocal.revision || 0) > Number(ch.payload.revision || 0)
        ) {
          continue;
        }
        await this.store.saveEntity(storeName, { ...ch.payload, id: ch.entityId }, { queueSync: false });
      }
    }

    return { firstSkippedSeq };
  }

  /** Send or update a one-way Cheer Note (Green -> Violet) without writing profile outbox. */
  async sendCheerNote(message) {
    const trimmed = String(message ?? '').trim().slice(0, 280);
    if (!trimmed) {
      throw new Error('Write a short encouragement note (1 to 280 characters).');
    }
    const data = await this._request('/pedagogo/partner/cheer', {
      method: 'PUT',
      body: { message: trimmed },
    });
    const cheerNote = data && typeof data.message === 'string' ? data : (data?.cheerNote ?? null);
    if (this.store) {
      await this.store.saveSyncMeta({ cheerNote });
      const cur = await this._readProfile();
      await this.store.saveEntity('profile', { ...cur, cheerNote }, { queueSync: false });
    }
    return cheerNote;
  }

  /** Fetch signed private view URL for a compressed notebook photo attached on mobile. */
  async getNotebookPhotoUrl(objectKey) {
    const data = await this._request(`/pedagogo/photos/view-url?key=${encodeURIComponent(objectKey)}`, {
      method: 'GET',
    });
    return data?.url || null;
  }
}
