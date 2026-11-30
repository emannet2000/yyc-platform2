# YYC Driver phone app

The driver web app inside a native shell ([Capacitor](https://capacitorjs.com)), so GPS keeps being shared while
the phone is locked or another app (maps) is in front. Location is still only sent during an active job: the server
refuses it otherwise, and the app stops tracking when the job ends or the driver signs out.

The app loads the live driver site (`DRIVER_PUBLIC_URL`), so changes to the web app reach drivers without a new
app release. Only changes to this folder (permissions, icons, plugin versions) need a new build.

## How it works

- `shared/frontend/js/gps.js` checks for the native `BackgroundGeolocation` plugin. In the app it uses it (with a
  persistent "sharing your location" notification on Android, which the OS requires); in a browser it uses the web
  Geolocation API as before.
- `scripts/patch-native.mjs` adds the location, foreground-service, notification and camera permissions to the
  generated Android/iOS projects. It runs after `add:*` and `sync`, and is safe to run again.
- `scripts/prepare.mjs` writes the offline page shown when the server can't be reached.

## Build

Needs Node 22, plus Android Studio (Android) or Xcode on a Mac (iOS).

```sh
cd mobile/driver
npm install
export DRIVER_PUBLIC_URL=https://yourdomain.com/driver/   # must be https
npm run add:android        # once; or: npm run add:ios
npm run open:android       # build and run from Android Studio / Xcode
```

After changing plugins or this folder: `npm run sync`. To use your own app id, set `APP_ID` (default
`ca.yycbrokers.driver`) before `add:*`.

## Test on a phone

1. Sign in as a driver with an Assigned or In transit job.
2. Allow location. On Android choose **Allow all the time** / keep the notification; on iOS choose **Always** when asked.
3. Lock the phone and drive (or walk) a few hundred metres. The broker's Live dispatch map should keep moving.

## Store release notes

- **Google Play** asks for a "location permissions" declaration for apps that use location in the background:
  explain that it tracks delivery progress only during an assigned job, shown by a persistent notification.
- **Apple** reviews "Always" location use: the usage texts in `patch-native.mjs` explain it; mention the same in
  the review notes, and give reviewers a demo driver account with an active job.
- For drivers only, you can skip the public stores: Android APKs can be installed directly, and iOS apps can be
  distributed through TestFlight or Apple Business Manager.
