import { openDb } from './index.js';
import { seed } from './seed.js';

const file = process.env.MAP_DB ?? 'data/map.db';
const db = openDb(file);
console.log(seed(db) ? `Đã nạp dữ liệu mẫu vào ${file}` : `${file} đã có dữ liệu, bỏ qua.`);
db.close();
