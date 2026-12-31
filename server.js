import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { openDb } from './db.js';
import { createApp } from './app.js';

const path = process.env.DB_PATH ?? 'data/jiin.db';
mkdirSync(dirname(path), { recursive: true });
const port = Number(process.env.PORT ?? 3000);
createApp(openDb(path)).listen(port, () => console.log(`지인의 지인 → http://localhost:${port}`));
