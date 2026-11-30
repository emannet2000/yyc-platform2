import {currentActor} from '../auth/service.js';
import {send,fail} from '../http.js';
import {listErrorAlerts,resolveErrorAlert} from './service.js';

export default async function errorRoutes(app, {role}) {
  if (role !== 'broker') return;
  const auth={preHandler:[app.auth]};
  app.get('/error-alerts', auth, (req, reply) => send(reply, () => {
    if (currentActor(req).role !== 'broker') throw fail(403, 'Brokers only');
    return listErrorAlerts();
  }));
  app.post('/error-alerts/:id/resolve', auth, (req, reply) => send(reply, () => {
    if (currentActor(req).role !== 'broker') throw fail(403, 'Brokers only');
    return resolveErrorAlert(req.params.id);
  }));
}
