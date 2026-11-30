import {db} from '../backend/db/index.js';
import argon2 from 'argon2';
import {nanoid} from 'nanoid';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {localDate} from '../backend/time.js';

function applyMigrations(){
  const migratePath=fileURLToPath(new URL('./migrate.js',import.meta.url));
  const result=spawnSync(process.execPath,[migratePath],{stdio:'inherit'});
  if(result.error) throw result.error;
  if(result.status!==0) throw new Error(`Migration process exited with status ${result.status}`);
}

const seedDemoData=db.transaction(hash=>{
  const insertUser=db.prepare(`INSERT INTO users(id,role,email,password_hash,name,phone)
    VALUES(?,?,?,?,?,?) ON CONFLICT(email) DO NOTHING`);
  const findUser=db.prepare('SELECT id,role FROM users WHERE email=?');
  function seedUser(role,email,name,phone){
    insertUser.run(nanoid(),role,email,hash,name,phone);
    const user=findUser.get(email);
    if(user.role!==role){
      throw new Error(`Cannot seed ${email}: expected role ${role}, found ${user.role}`);
    }
    return user.id;
  }

  const storeId=seedUser('store','store@example.com','Maple Retail Group','403-555-0101');
  db.prepare(`INSERT INTO stores(id,address,contact,hours) VALUES(?,?,?,?)
    ON CONFLICT(id) DO NOTHING`).run(storeId,'148 Demo Avenue, Airdrie','Sample receiving team','09:00–17:00');
  const driverId=seedUser('driver','driver@example.com','Alex Morgan','403-555-0202');
  db.prepare(`INSERT INTO drivers(id,truck,plate,type,kg,pallets,area,liftgate,approved) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO NOTHING`).run(driverId,'Freightliner M2','YYC-DEMO-01','Box truck',3500,8,'Calgary & surrounding',1,1);
  seedUser('broker','broker@example.com','YYC Operations','403-555-0303');

  const s1='YYC-1042', s2='YYC-1041';
  const sampleDate=process.env.YYC_SIMULATOR==='1'?localDate():'2026-11-05';
  const quote=db.prepare(`INSERT INTO shipments(id,store_id,status,pickup,destination,goods,pallets,kg,type,requested_date,window,
    price_cents,rate_cents,pickup_lat,pickup_lng,dest_lat,dest_lng,track_token)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,lower(hex(randomblob(12)))) ON CONFLICT(id) DO NOTHING`)
    .run(s1,storeId,'Quote ready','Calgary warehouse','Airdrie · Store 04','Packaged household supplies',
      4,900,'Box truck',sampleDate,'09:00–12:00',45000,32000,51.0447,-114.0719,51.2917,-114.0144);
  const transit=db.prepare(`INSERT INTO shipments(id,store_id,driver_id,status,pickup,destination,goods,pallets,kg,type,requested_date,window,
    price_cents,rate_cents,pickup_lat,pickup_lng,dest_lat,dest_lng,picked_up_at,track_token)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now','-30 minutes'),lower(hex(randomblob(12))))
    ON CONFLICT(id) DO NOTHING`)
    .run(s2,storeId,driverId,'In transit','Calgary warehouse','Cochrane · Store 12','Boxed dry groceries',
      6,1400,'Box truck',sampleDate,'13:00–16:00',48000,35000,51.0447,-114.0719,51.1894,-114.4686);

  const event=db.prepare('INSERT INTO shipment_events(id,shipment_id,text,actor_label) VALUES(?,?,?,?)');
  if(quote.changes){
    event.run(nanoid(),s1,'Delivery request received','seed');
  }
  if(transit.changes){
    event.run(nanoid(),s2,'Delivery request received','seed');
    db.prepare('INSERT INTO tracking_snapshots(id,driver_id,shipment_id,lat,lng,accuracy_m,fresh,simulated) VALUES(?,?,?,?,?,?,1,1)')
      .run(nanoid(),driverId,s2,51.0861,-114.2166,18);
  }
});

async function seed(){
  applyMigrations();
  const hash=await argon2.hash('demopassword');
  seedDemoData.immediate(hash);
  console.log('Demo data is ready. Default password for newly created accounts: demopassword');
  console.log('  store@example.com  · role=store');
  console.log('  driver@example.com · role=driver');
  console.log('  broker@example.com · role=broker');
}
seed().catch(e=>{console.error(e);process.exit(1)});
