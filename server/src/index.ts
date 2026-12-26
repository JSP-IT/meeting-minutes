import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { openDatabase } from './db/database.ts';
import { hashPassword } from './auth/password.ts';
import { setupState } from './routes/auth.ts';

const config = loadConfig();
const db = openDatabase(config.databasePath);

// With single sign-on only, people come from the provider: the first person with the admin role administers the app.
if (config.bootstrapAdmin && config.localLogin) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
  if (n === 0) {
    const ts = new Date().toISOString();
    db.prepare(
      "INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES (?, ?, ?, 'admin', 'en', ?, ?)",
    ).run(config.bootstrapAdmin.email.toLowerCase(), config.bootstrapAdmin.name, await hashPassword(config.bootstrapAdmin.password), ts, ts);
  }
}

const app = await buildApp({ config, db, logger: { level: config.logLevel } });
if (config.isolated) app.log.info({ ignored: config.ignoredSettings }, 'isolated mode: no outbound connections');
if (setupState({ db, config }) === 'code') {
  app.log.warn({ code: app.setupCode }, 'no administrator has a password: the setup page makes one with this code, which changes at every start');
}
if (config.oidc) {
  app.log.info(
    { issuer: config.oidc.issuer, clientId: config.oidc.clientId, passwordSignIn: config.localLogin },
    'single sign-on on',
  );
}

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
