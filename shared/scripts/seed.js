import {db} from '../backend/db/index.js';
import argon2 from 'argon2';
import {nanoid} from 'nanoid';

async function seed(){
  const hash=await argon2.hash('demopassword');
  const storeId=nanoid(), driverId=nanoid(), brokerId=nanoid();
  db.prepare('INSERT INTO users(id,role,email,password_hash,name,phone) VALUES(?,?,?,?,?,?)').run(storeId,'store','store@example.com',hash,'Maple Retail Group','403-555-0101');
  db.prepare('INSERT INTO stores(id,address,contact,hours) VALUES(?,?,?,?)').run(storeId,'148 Demo Avenue, Airdrie','Sample receiving team','09:00–17:00');
  db.prepare('INSERT INTO users(id,role,email,password_hash,name,phone) VALUES(?,?,?,?,?,?)').run(driverId,'driver','driver@example.com',hash,'Alex Morgan','403-555-0202');
  db.prepare('INSERT INTO drivers(id,truck,plate,type,kg,pallets,area,liftgate,approved) VALUES(?,?,?,?,?,?,?,?,?)').run(driverId,'Freightliner M2','YYC-DEMO-01','Box truck',3500,8,'Calgary & surrounding',1,1);
  db.prepare('INSERT INTO users(id,role,email,password_hash,name,phone) VALUES(?,?,?,?,?,?)').run(brokerId,'broker','broker@example.com',hash,'YYC Operations','403-555-0303');

  const s1='YYC-1042', s2='YYC-1041';
  db.prepare(`INSERT INTO shipments(id,store_id,status,pickup,destination,goods,pallets,kg,type,requested_date,window,price_cents,rate_cents)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(s1,storeId,'Quote ready','Calgary warehouse','Airdrie · Store 04','Packaged household supplies',4,900,'Box truck','2026-11-05','09:00–12:00',45000,32000);
  db.prepare(`INSERT INTO shipments(id,store_id,driver_id,status,pickup,destination,goods,pallets,kg,type,requested_date,window,price_cents,rate_cents)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(s2,storeId,driverId,'In transit','Calgary warehouse','Cochrane · Store 12','Boxed dry groceries',6,1400,'Box truck','2026-11-05','13:00–16:00',48000,35000);
  db.prepare('INSERT INTO shipment_events(id,shipment_id,text,actor_label) VALUES(?,?,?,?)').run(nanoid(),s1,'Delivery request received','seed');
  db.prepare('INSERT INTO shipment_events(id,shipment_id,text,actor_label) VALUES(?,?,?,?)').run(nanoid(),s2,'Delivery request received','seed');
  // Map pins for the demo addresses (so the maps work even with GEO_OFFLINE=1).
  const pin=db.prepare('UPDATE shipments SET pickup_lat=?,pickup_lng=?,dest_lat=?,dest_lng=? WHERE id=?');
  pin.run(51.0447,-114.0719,51.2917,-114.0144,s1);   // Calgary → Airdrie
  pin.run(51.0447,-114.0719,51.1894,-114.4686,s2);   // Calgary → Cochrane
  db.prepare("UPDATE shipments SET picked_up_at=datetime('now','-30 minutes') WHERE id=?").run(s2);
  db.prepare('INSERT INTO tracking_snapshots(id,driver_id,shipment_id,lat,lng,accuracy_m,fresh,simulated) VALUES(?,?,?,?,?,?,1,1)').run(nanoid(),driverId,s2,51.0861,-114.2166,18);
  db.prepare('UPDATE shipments SET track_token=lower(hex(randomblob(12))) WHERE track_token IS NULL').run();
  console.log('Seeded. Accounts (password: demopassword):');
  console.log('  store@example.com  · role=store');
  console.log('  driver@example.com · role=driver');
  console.log('  broker@example.com · role=broker');
}
seed().catch(e=>{console.error(e);process.exit(1)});
