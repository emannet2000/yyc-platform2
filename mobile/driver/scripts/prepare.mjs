// Writes the offline fallback page (shown when the server can't be reached) with a button back to the live app.
import fs from 'node:fs';
const url=process.env.DRIVER_PUBLIC_URL;
if(!url?.startsWith('https://'))throw new Error('Set DRIVER_PUBLIC_URL to the driver app\'s https:// address');
const retryUrl=new URL(url).href.replace(/[&"<>]/g,c=>({'&':'&amp;','"':'&quot;','<':'&lt;','>':'&gt;'}[c]));
fs.mkdirSync(new URL('../www/',import.meta.url),{recursive:true});
fs.writeFileSync(new URL('../www/index.html',import.meta.url),`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>YYC Driver</title>
<style>body{font:16px system-ui,sans-serif;background:#0c203c;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:24px}
a{display:inline-block;text-decoration:none;font:inherit;padding:12px 20px;border-radius:10px;border:0;background:#fff;color:#0c203c;margin-top:16px}</style></head>
<body><div><h1>YYC Driver</h1><p>Can't reach YYC right now. Check your mobile data and try again.</p>
<a href="${retryUrl}">Try again</a></div></body></html>
`);
console.log('Fallback page ready for',url);
