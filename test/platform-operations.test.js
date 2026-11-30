import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';

const root=path.resolve(import.meta.dirname,'..');
const cleanEnv={YYC_SKIP_DOTENV:'1',NODE_ENV:'test'};
const node=(args,env=cleanEnv)=>execFileSync(process.execPath,args,{cwd:root,env,stdio:'pipe'});

test('backup and restore round-trip the database and uploads without touching another database', t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yyc-restore-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const original=path.join(dir,'original.db');
  const uploads=path.join(dir,'uploads');
  const backups=path.join(dir,'backups');
  const source=new Database(original);
  source.exec("CREATE TABLE demo (name TEXT); INSERT INTO demo VALUES ('backup row')");
  source.close();
  fs.mkdirSync(path.join(uploads,'drivers'),{recursive:true});
  fs.writeFileSync(path.join(uploads,'drivers','demo.txt'),'fictional driver document');
  const sourceEnv={...cleanEnv,DB_PATH:original,UPLOAD_DIR:uploads,BACKUP_DIR:backups,BACKUP_S3_BUCKET:''};
  node(['shared/scripts/backup.js'],sourceEnv);
  const backup=path.join(backups,fs.readdirSync(backups).find(name=>name.endsWith('.db')));

  const restoreFolder=path.join(dir,'restore');
  fs.mkdirSync(restoreFolder);
  const target=path.join(restoreFolder,'yyc.db');
  const before=new Database(target);
  before.exec("CREATE TABLE demo (name TEXT); INSERT INTO demo VALUES ('prior row')");
  before.close();
  const targetEnv={...cleanEnv,DB_PATH:target};
  assert.throws(()=>node(['shared/scripts/restore.js',backup],targetEnv));
  node(['shared/scripts/restore.js',backup,'--yes'],targetEnv);
  for(const [file,expected] of [[target,'backup row'],[target+'.before-restore','prior row']]){
    const opened=new Database(file,{readonly:true});
    try{assert.equal(opened.prepare('SELECT name FROM demo').get().name,expected)}
    finally{opened.close()}
  }
  assert.equal(fs.readFileSync(path.join(restoreFolder,'uploads','drivers','demo.txt'),'utf8'),'fictional driver document');
});

test('driver native preparation preserves HTTPS retry and patches both permission fixtures idempotently', t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yyc-native-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const scripts=path.join(dir,'scripts');
  fs.cpSync(path.join(root,'mobile/driver/scripts'),scripts,{recursive:true});
  const android=path.join(dir,'android/app/src/main/AndroidManifest.xml');
  const ios=path.join(dir,'ios/App/App/Info.plist');
  for(const file of [android,ios])fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(android,'<manifest><application></application></manifest>');
  fs.writeFileSync(ios,'<plist><dict><key>UIBackgroundModes</key><array><string>fetch</string></array></dict></plist>');
  const preparation=path.join(scripts,'prepare.mjs');
  assert.throws(()=>node([preparation],{...cleanEnv,DRIVER_PUBLIC_URL:'http://driver.example.invalid/driver/'}));
  const driverUrl='https://driver.example.invalid/driver/?demo=1&fixture=2';
  node([preparation],{...cleanEnv,DRIVER_PUBLIC_URL:driverUrl});
  const retry=fs.readFileSync(path.join(dir,'www/index.html'),'utf8');
  assert.match(retry,/href="https:\/\/driver\.example\.invalid\/driver\/\?demo=1&amp;fixture=2">Try again<\/a>/);
  const patch=path.join(scripts,'patch-native.mjs');
  node([patch]);
  const joined=[android,ios].map(file=>fs.readFileSync(file,'utf8'));
  assert.match(joined[0],/android.permission.FOREGROUND_SERVICE_LOCATION/);
  assert.match(joined[0],/android.permission.CAMERA/);
  assert.match(joined[1],/NSLocationAlwaysAndWhenInUseUsageDescription/);
  assert.match(joined[1],/UIBackgroundModes<\/key>\s*<array>[\s\S]*<string>fetch<\/string>[\s\S]*<string>location<\/string>/);
  node([patch]);
  assert.deepEqual([android,ios].map(file=>fs.readFileSync(file,'utf8')),joined);

  const configured=node(['--input-type=module','--eval',
    "console.log(JSON.stringify((await import('./mobile/driver/capacitor.config.mjs')).default.server))"],
    {...cleanEnv,DRIVER_PUBLIC_URL:driverUrl});
  assert.deepEqual(JSON.parse(configured),{url:driverUrl,cleartext:false,errorPath:'index.html',
    allowNavigation:['driver.example.invalid']});
});
