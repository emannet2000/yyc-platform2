// Self-signed HTTPS certificate for testing on phones over Wi-Fi (browsers will warn once; accept it).
// For real use, put the apps behind Caddy with your domain (deploy/Caddyfile): it gets free trusted certificates.
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ROOT} from '../backend/config.js';
const dir=path.join(ROOT,'certs');fs.mkdirSync(dir,{recursive:true});
const ips=Object.values(os.networkInterfaces()).flat().filter(i=>i&&i.family==='IPv4'&&!i.internal).map(i=>i.address);
const san=['DNS:localhost','IP:127.0.0.1',...ips.map(ip=>'IP:'+ip)].join(',');
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','365','-subj','/CN=yyc-local',
  '-addext','subjectAltName='+san,'-keyout',path.join(dir,'key.pem'),'-out',path.join(dir,'cert.pem')],{stdio:'ignore'});
console.log(`Created certs/key.pem and certs/cert.pem for ${san}\nAdd to .env:\n  HTTPS_KEY=certs/key.pem\n  HTTPS_CERT=certs/cert.pem`);
if(ips[0])console.log(`Then on a phone on the same Wi-Fi: https://${ips[0]}:3002 (driver app)`);
