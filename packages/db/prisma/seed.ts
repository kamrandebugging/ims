// Fake data for local development only. Never put real names, phone numbers or other
// personal data in the seed.
import { createPrismaClient } from '../src/index.js';
import { seedDemoData, SEED_INSTITUTES, SEED_USERS } from './seed-data.js';

// The address the API uses (ims_app), so the seed is held to Row-Level Security too.
const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Set DATABASE_URL, see packages/db/.env.example.');

const local = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);
if (process.env['NODE_ENV'] === 'production' || !local) {
  throw new Error('The seed adds fake data and runs only against a local database.');
}

const db = createPrismaClient(url);
try {
  await db.$transaction(seedDemoData);
  console.log(`Seed done: ${SEED_INSTITUTES.length} institutes, ${SEED_USERS.length} users.`);
} finally {
  await db.$disconnect();
}
