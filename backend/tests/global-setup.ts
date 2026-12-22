import { execSync } from 'child_process';
import { Client } from 'pg';

export default async function globalSetup() {
  const testUrl =
    process.env.TEST_DATABASE_URL ||
    'postgresql://incidentx:incidentx_local_password@localhost:55432/incidentx_test?schema=public';
  const parsed = new URL(testUrl);
  const databaseName = parsed.pathname.replace(/^\//, '');
  if (!/^[a-zA-Z0-9_]+$/.test(databaseName)) throw new Error('Unsafe test database name');

  const adminUrl = new URL(testUrl);
  adminUrl.pathname = '/postgres';
  adminUrl.search = '';
  const client = new Client({ connectionString: adminUrl.toString() });
  await client.connect();
  const existing = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [databaseName]);
  if (existing.rowCount === 0) {
    await client.query(`CREATE DATABASE "${databaseName}"`);
  }
  await client.end();

  execSync('npx prisma migrate deploy', {
    cwd: process.cwd(),
    stdio: 'pipe',
    env: { ...process.env, DATABASE_URL: testUrl },
  });
}
