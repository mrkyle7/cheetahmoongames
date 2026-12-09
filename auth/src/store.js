// Where the authorization server keeps what it must remember: sessions,
// interactions, codes, refresh tokens, grants, replay markers. One table,
// oauth.artifacts in Bartenders' database (its migration
// 20261210000001_oauth_storage.sql), reached as the role oauth_server, which
// can touch nothing else. Access tokens are JWTs and aren't stored.
//
// A row past `expires_at` counts as missing here whatever the cleanup job has
// done. `createMemoryStore` is the same thing in memory, for tests and local
// runs.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_TTL_S = 30 * 24 * 60 * 60;

function columns(model, id, payload, expiresIn) {
  const ttl = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : DEFAULT_TTL_S;
  return {
    model,
    id,
    payload,
    grantId: typeof payload.grantId === 'string' ? payload.grantId : (model === 'Grant' ? id : null),
    userCode: typeof payload.userCode === 'string' ? payload.userCode : null,
    uid: typeof payload.uid === 'string' ? payload.uid : null,
    accountId: typeof payload.accountId === 'string' && UUID.test(payload.accountId) ? payload.accountId.toLowerCase() : null,
    clientId: typeof payload.clientId === 'string' ? payload.clientId : null,
    expiresAt: new Date(Date.now() + ttl * 1000),
  };
}

function withConsumed(payload, consumedAt) {
  if (!consumedAt) return payload;
  return { ...payload, consumed: Math.floor(new Date(consumedAt).getTime() / 1000) };
}

// --- Postgres -------------------------------------------------------------------

export function createPgStore(pool) {
  async function q(text, values) {
    return pool.query(text, values);
  }

  class Adapter {
    constructor(model) {
      this.model = model;
    }

    async upsert(id, payload, expiresIn) {
      const c = columns(this.model, id, payload, expiresIn);
      await q(
        `INSERT INTO oauth.artifacts (model, id, payload, grant_id, user_code, uid, account_id, client_id, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (model, id) DO UPDATE SET
           payload = EXCLUDED.payload, grant_id = EXCLUDED.grant_id, user_code = EXCLUDED.user_code,
           uid = EXCLUDED.uid, account_id = EXCLUDED.account_id, client_id = EXCLUDED.client_id,
           expires_at = EXCLUDED.expires_at`,
        [c.model, c.id, c.payload, c.grantId, c.userCode, c.uid, c.accountId, c.clientId, c.expiresAt],
      );
    }

    async #findBy(column, value) {
      const r = await q(
        `SELECT payload, consumed_at FROM oauth.artifacts
         WHERE model = $1 AND ${column} = $2 AND expires_at > now() LIMIT 1`,
        [this.model, value],
      );
      return r.rows[0] ? withConsumed(r.rows[0].payload, r.rows[0].consumed_at) : undefined;
    }

    find(id) { return this.#findBy('id', id); }

    findByUserCode(userCode) { return this.#findBy('user_code', userCode); }

    findByUid(uid) { return this.#findBy('uid', uid); }

    async consume(id) {
      await q('UPDATE oauth.artifacts SET consumed_at = now() WHERE model = $1 AND id = $2', [this.model, id]);
    }

    async destroy(id) {
      await q('DELETE FROM oauth.artifacts WHERE model = $1 AND id = $2', [this.model, id]);
    }

    // Everything issued from one grant, and the grant itself, whatever the
    // model asking: one table holds them all.
    async revokeByGrantId(grantId) {
      await q("DELETE FROM oauth.artifacts WHERE grant_id = $1 OR (model = 'Grant' AND id = $1)", [grantId]);
    }
  }

  return {
    Adapter,
    // The player's agents: their grants still standing, newest first.
    async grantsFor(accountId) {
      const r = await q(
        `SELECT id, client_id, payload, created_at, expires_at FROM oauth.artifacts
         WHERE model = 'Grant' AND account_id = $1 AND expires_at > now() ORDER BY created_at DESC LIMIT 100`,
        [accountId],
      );
      return r.rows.map((row) => ({ id: row.id, clientId: row.client_id, payload: row.payload, createdAt: row.created_at, expiresAt: row.expires_at }));
    },
    // The player's grant to one agent, if any (there is at most one).
    async grantIdsFor(accountId, clientId) {
      const r = await q(
        "SELECT id FROM oauth.artifacts WHERE model = 'Grant' AND account_id = $1 AND client_id = $2",
        [accountId, clientId],
      );
      return r.rows.map((row) => row.id);
    },
    async revokeGrant(grantId) {
      await q("DELETE FROM oauth.artifacts WHERE grant_id = $1 OR (model = 'Grant' AND id = $1)", [grantId]);
    },
    async ping() {
      await q('SELECT 1 FROM oauth.artifacts LIMIT 1');
    },
  };
}

// --- Memory -----------------------------------------------------------------------

export function createMemoryStore() {
  const rows = new Map(); // `${model}\0${id}` -> row

  const live = (row) => row && row.expiresAt > new Date();
  const key = (model, id) => `${model}\0${id}`;

  function revoke(grantId) {
    for (const [k, row] of rows) {
      if (row.grantId === grantId || (row.model === 'Grant' && row.id === grantId)) rows.delete(k);
    }
  }

  class Adapter {
    constructor(model) {
      this.model = model;
    }

    async upsert(id, payload, expiresIn) {
      rows.set(key(this.model, id), { ...columns(this.model, id, structuredClone(payload), expiresIn), consumedAt: null, createdAt: new Date() });
    }

    #findBy(field, value) {
      for (const row of rows.values()) {
        if (row.model === this.model && row[field] === value && live(row)) {
          return withConsumed(structuredClone(row.payload), row.consumedAt);
        }
      }
      return undefined;
    }

    async find(id) { return this.#findBy('id', id); }

    async findByUserCode(userCode) { return this.#findBy('userCode', userCode); }

    async findByUid(uid) { return this.#findBy('uid', uid); }

    async consume(id) {
      const row = rows.get(key(this.model, id));
      if (row) row.consumedAt = new Date();
    }

    async destroy(id) {
      rows.delete(key(this.model, id));
    }

    async revokeByGrantId(grantId) {
      revoke(grantId);
    }
  }

  return {
    Adapter,
    rows,
    async grantsFor(accountId) {
      return [...rows.values()]
        .filter((r) => r.model === 'Grant' && r.accountId === accountId && live(r))
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((r) => ({ id: r.id, clientId: r.clientId, payload: structuredClone(r.payload), createdAt: r.createdAt, expiresAt: r.expiresAt }));
    },
    async grantIdsFor(accountId, clientId) {
      return [...rows.values()].filter((r) => r.model === 'Grant' && r.accountId === accountId && r.clientId === clientId).map((r) => r.id);
    },
    async revokeGrant(grantId) {
      revoke(grantId);
    },
    async ping() {},
  };
}
