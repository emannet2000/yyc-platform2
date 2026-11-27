// One import for all backend modules. Each module's calls live in ./api/<module>.js
import {auth,team} from './api/auth.js';
import {shipments,templates,availability,reports} from './api/shipments.js';
import {drivers} from './api/drivers.js';
import {events} from './api/events.js';
import {tracking,demo} from './api/tracking.js';
import {quotes} from './api/quotes.js';
import {issues} from './api/issues.js';
import {photos} from './api/photos.js';
import {geo} from './api/geo.js';
import {notifications} from './api/notifications.js';
import {money,alerts} from './api/money.js';
import {documents,pricing,stops} from './api/documents.js';

export const api={auth,team,shipments,drivers,events,tracking,demo,quotes,issues,photos,geo,notifications,money,alerts,templates,availability,reports,documents,pricing,stops};
