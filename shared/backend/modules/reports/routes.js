import {report,reportCsv} from './service.js';
import {send} from '../http.js';
export default async function reportRoutes(app){
  const auth={preHandler:[app.auth]};
  app.get('/reports',auth,(req,reply)=>send(reply,()=>report(req.query)));
  app.get('/reports.csv',auth,(req,reply)=>send(reply,()=>{
    const r=report(req.query);
    return reply.header('Content-Type','text/csv; charset=utf-8')
      .header('Content-Disposition',`attachment; filename="yyc-report-${r.group}-${r.from}-to-${r.to}.csv"`).send('﻿'+reportCsv(r));
  }));
}
