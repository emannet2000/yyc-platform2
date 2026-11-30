import {currentActor} from '../auth/service.js';
import {send,fail} from '../http.js';
import {listAuditLog} from './service.js';

export default async function auditRoutes(app, {role}) {
  if (role !== 'broker') return;
  const auth={preHandler:[app.auth]};
  app.get('/audit-log', auth, (req, reply) => send(reply, () => {
    const a=currentActor(req);
    if (a.role !== 'broker') throw fail(403, 'Brokers only');
    return listAuditLog(req.query);
  }));
}
