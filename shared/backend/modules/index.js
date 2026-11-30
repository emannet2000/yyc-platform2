import advanced from './advanced/routes.js';
import ai from './ai/routes.js';
import audit from './audit/routes.js';
import errors from './errors/routes.js';
// Each feature lives in its own folder with routes.js (HTTP) and service.js (logic + database).
// An app picks which modules it exposes, and with which options, in its server.js.
import platform from './platform/routes.js';
import auth from './auth/routes.js';
import shipments from './shipments/routes.js';
import drivers from './drivers/routes.js';
import events from './events/routes.js';
import tracking from './tracking/routes.js';
import quotes from './quotes/routes.js';
import issues from './issues/routes.js';
import photos from './photos/routes.js';
import geo from './geo/routes.js';
import live from './live/routes.js';
import notifications from './notifications/routes.js';
import money from './money/routes.js';
import publicTracking from './public/routes.js';
import alerts from './alerts/routes.js';
import templates from './templates/routes.js';
import ratings from './ratings/routes.js';
import reports from './reports/routes.js';
import stops from './stops/routes.js';
import pricing from './pricing/routes.js';
import documents from './documents/routes.js';
import receipts from './receipts/routes.js';
import simulator from './simulator/routes.js';

export const MODULES={advanced,ai,audit,errors,platform,auth,shipments,drivers,events,tracking,quotes,issues,photos,geo,live,notifications,money,public:publicTracking,alerts,templates,ratings,reports,stops,pricing,documents,receipts,simulator};

/** modules: {name: options} — only the listed modules are registered. Every module also gets the app's role. */
export async function registerModules(app,{role,modules,prefix=''}){
  for(const [name,opts] of Object.entries(modules)){
    if(!MODULES[name])throw new Error('Unknown module: '+name);
    await app.register(MODULES[name],{...opts,role,prefix});
  }
}
