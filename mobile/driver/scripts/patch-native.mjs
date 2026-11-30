// Adds the permissions background GPS and proof photos need to the generated native projects.
// Safe to run again: each entry is only added when missing. Runs after `cap add` / `cap sync`.
import fs from 'node:fs';

const manifest=new URL('../android/app/src/main/AndroidManifest.xml',import.meta.url);
if(fs.existsSync(manifest)){
  let xml=fs.readFileSync(manifest,'utf8');
  const perms=['ACCESS_COARSE_LOCATION','ACCESS_FINE_LOCATION','FOREGROUND_SERVICE','FOREGROUND_SERVICE_LOCATION',
    'POST_NOTIFICATIONS','CAMERA','WAKE_LOCK'];
  const add=perms.filter(p=>!xml.includes(`android.permission.${p}"`))
    .map(p=>`    <uses-permission android:name="android.permission.${p}" />`);
  if(!xml.includes('android.hardware.location.gps'))add.push('    <uses-feature android:name="android.hardware.location.gps" />');
  if(add.length){xml=xml.replace(/(\s*)<application/,`\n${add.join('\n')}$1<application`);fs.writeFileSync(manifest,xml)}
  console.log(`Android: ${add.length} permission line(s) added`);
}

const plist=new URL('../ios/App/App/Info.plist',import.meta.url);
if(fs.existsSync(plist)){
  let xml=fs.readFileSync(plist,'utf8');
  const keys={
    NSLocationWhenInUseUsageDescription:'YYC shares your location with dispatch and the customer while you have an active delivery.',
    NSLocationAlwaysAndWhenInUseUsageDescription:'YYC keeps sharing your location with the screen off, only while you have an active delivery.',
    NSCameraUsageDescription:'Take proof-of-pickup and proof-of-delivery photos.'
  };
  let add='';
  for(const [k,v] of Object.entries(keys))if(!xml.includes(`<key>${k}</key>`))add+=`\t<key>${k}</key>\n\t<string>${v}</string>\n`;
  const modes=/(<key>UIBackgroundModes<\/key>\s*<array>)([\s\S]*?)(<\/array>)/;
  const currentModes=modes.exec(xml);
  let addedLocation=false;
  if(currentModes&&!currentModes[2].includes('<string>location</string>')){
    xml=xml.replace(modes,(_,start,items,end)=>start+items+'\n\t\t<string>location</string>\n\t'+end);
    addedLocation=true;
  }
  if(!xml.includes('<key>UIBackgroundModes</key>'))add+='\t<key>UIBackgroundModes</key>\n\t<array>\n\t\t<string>location</string>\n\t</array>\n';
  if(add){const i=xml.lastIndexOf('</dict>');xml=xml.slice(0,i)+add+xml.slice(i)}
  if(add||addedLocation)fs.writeFileSync(plist,xml);
  console.log(`iOS: ${add||addedLocation?'permissions updated':'already set'}`);
}
