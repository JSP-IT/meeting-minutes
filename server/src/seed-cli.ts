import { loadConfig } from './config.ts';
import { openDatabase } from './db/database.ts';
import { seed, seedLang } from './seed.ts';

const config = loadConfig();
const db = openDatabase(config.databasePath);
try {
  const lang = seedLang(process.argv.slice(2), process.env.SEED_LANG);
  await seed(db, new Date(), { force: process.argv.includes('--force'), lang });
  console.log(`Sample data loaded into ${config.databasePath}`);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  db.close();
}
