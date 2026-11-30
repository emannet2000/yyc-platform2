import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';

/** Record a sensitive account action for the audit trail. */
export function auditLog(actor, action, {targetId=null, targetName=null, detail=null, ip=null}={}) {
  db.prepare(`INSERT INTO account_audit_log(id,actor_id,actor_name,actor_role,target_id,target_name,action,detail,ip)
    VALUES(?,?,?,?,?,?,?,?,?)`)
    .run(nanoid(), actor?.id??actor?.user_id??null, actor?.name??actor?.email??'system',
      actor?.role??'system', targetId, targetName, action, detail, ip??null);
}

export function listAuditLog({targetId=null, limit=100, offset=0}={}) {
  const lim=Math.min(500, Math.max(1, Number(limit)||100));
  const off=Math.max(0, Number(offset)||0);
  if (targetId) {
    const rows=db.prepare('SELECT * FROM account_audit_log WHERE target_id=? ORDER BY created_at DESC,rowid DESC LIMIT ? OFFSET ?').all(targetId, lim, off);
    const total=db.prepare('SELECT COUNT(*) n FROM account_audit_log WHERE target_id=?').get(targetId).n;
    return {rows, total};
  }
  const rows=db.prepare('SELECT * FROM account_audit_log ORDER BY created_at DESC,rowid DESC LIMIT ? OFFSET ?').all(lim, off);
  const total=db.prepare('SELECT COUNT(*) n FROM account_audit_log').get().n;
  return {rows, total};
}
