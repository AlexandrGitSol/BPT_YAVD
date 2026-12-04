import {storage} from './storage.mjs';

if (!process.env.BPT_SQLITE) throw Error('Укажите BPT_SQLITE');
const db = await storage(new URL('./data/',import.meta.url),null);
console.log('Перенесена ревизия',db.row.revision);
process.exit(0);
