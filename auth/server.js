// Starts auth.cheetahmoongames.com. Settings: src/config.js.

import pg from 'pg';
import { loadConfig } from './src/config.js';
import { createApp } from './src/app.js';
import { createAccounts } from './src/accounts.js';
import { createMemoryStore, createPgStore } from './src/store.js';

const config = loadConfig();
for (const problem of config.problems) console.error(`auth: not set up: ${problem}`);

let store;
if (config.databaseUrl) {
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    // Supabase's certificate is checked against its own CA when it's given.
    ssl: config.databaseCa ? { ca: config.databaseCa, rejectUnauthorized: true } : { rejectUnauthorized: true },
  });
  // Never log the error's details: they can carry the connection string.
  pool.on('error', (err) => console.error(`auth: database connection error (${err.code || 'unknown'})`));
  store = createPgStore(pool);
} else {
  store = createMemoryStore();
}

const accounts = createAccounts(config);
const app = createApp({ config, store, accounts });
app.listen(config.port, () => {
  console.log(`auth: listening on ${config.port}${config.problems.length ? ' (not set up: answering 503)' : ''}${config.poppyEnabled ? '' : ' (discovery off)'}`);
});
