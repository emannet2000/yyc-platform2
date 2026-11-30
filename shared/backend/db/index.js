import '../config.js';   // load .env before reading DB_PATH
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const DB_PATH=process.env.DB_PATH||path.join(__dirname,'../../../data/yyc.db');
/** Folder holding the database; uploaded photos go in <DATA_DIR>/uploads unless UPLOAD_DIR is set. */
export const DATA_DIR=path.dirname(path.resolve(DB_PATH));
fs.mkdirSync(DATA_DIR,{recursive:true});
export const db=new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
