import { loadConfig } from './config.ts';
import { openDatabase } from './db/database.ts';
import { seed } from './seed.ts';

const config = loadConfig();
const db = openDatabase(config.databasePath);
try {
  await seed(db, new Date(), { force: process.argv.includes('--force') });
  console.log(`Sample data loaded into ${config.databasePath}`);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  db.close();
}
