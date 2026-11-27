// Create a YYC broker account:  npm run create-broker -- email@yyc.ca "Full Name"
// Prints a one-time password; the broker should change it after signing in (Team page).
import crypto from 'node:crypto';
import {createBroker} from '../backend/modules/auth/service.js';
const [email,name]=process.argv.slice(2);
if(!email||!name){console.log('Usage: npm run create-broker -- email@yyc.ca "Full Name"');process.exit(1)}
const password=crypto.randomBytes(9).toString('base64url');
createBroker({email,name,password})
  .then(u=>{console.log(`Broker created: ${u.email}\nOne-time password: ${password}\nSign in at the broker app and change it.`);process.exit(0)})
  .catch(e=>{console.error(e.message);process.exit(1)});
