import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { openDatabase } from './db/database.ts';
import { hashPassword } from './auth/password.ts';

const config = loadConfig();
const db = openDatabase(config.databasePath);

if (config.bootstrapAdmin) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
  if (n === 0) {
    const ts = new Date().toISOString();
    db.prepare(
      "INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES (?, ?, ?, 'admin', 'en', ?, ?)",
    ).run(config.bootstrapAdmin.email.toLowerCase(), config.bootstrapAdmin.name, await hashPassword(config.bootstrapAdmin.password), ts, ts);
  }
}

const app = await buildApp({ config, db, logger: { level: config.logLevel } });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
