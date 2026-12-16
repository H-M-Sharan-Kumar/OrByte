// Local PostgreSQL 17 without Docker (Docker Desktop's engine does not start on the dev PC).
// Same credentials as docker-compose.yml, so DATABASE_URL works with either. Dev/test only.
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../.pgdata', import.meta.url));
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'orbyte', password: 'orbyte', port: 5432, persistent: true });

if (!existsSync(`${dir}/PG_VERSION`)) await pg.initialise();
await pg.start();
await pg.createDatabase('orbyte').catch(() => {}); // already exists after the first run
console.log('PostgreSQL 17 on postgresql://orbyte:orbyte@localhost:5432/orbyte (Ctrl+C to stop)');

const stop = async () => { await pg.stop(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
