// The phone app loads the live driver web app from your server, so web changes ship without an app update.
// Set DRIVER_PUBLIC_URL (the same HTTPS address as on the server) before `npm run sync`.
const url=process.env.DRIVER_PUBLIC_URL;
if(!url||!url.startsWith('https://'))
  throw new Error('Set DRIVER_PUBLIC_URL to the driver app\'s https:// address, e.g. DRIVER_PUBLIC_URL=https://yourdomain.com/driver/ npm run sync');

/** @type {import('@capacitor/cli').CapacitorConfig} */
export default {
  appId:process.env.APP_ID||'ca.yycbrokers.driver',
  appName:'YYC Driver',
  webDir:'www',                        // only the offline fallback page (scripts/prepare.mjs); the real app is at server.url
  server:{url,cleartext:false,errorPath:'index.html',allowNavigation:[new URL(url).hostname]},
  android:{allowMixedContent:false}
};
