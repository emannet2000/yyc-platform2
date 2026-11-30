import {fail} from '../http.js';
// RFC-style quoted cells, embedded newlines, CRLF, escaped double quotes, and UTF-8 BOM.
export function parseCsv(text){
 if(typeof text!=='string'||Buffer.byteLength(text,'utf8')>1024*1024)throw fail(400,'CSV must be text smaller than 1 MB');
 text=text.replace(/^\uFEFF/,'');const rows=[];let row=[],cell='',quoted=false,closed=false;
 const push=()=>{row.push(cell);cell='';closed=false};
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++}else{quoted=false;closed=true}}else cell+=c;continue}
  if(c==='"'){if(cell||closed)throw fail(400,'Unexpected quote in CSV');quoted=true}
  else if(c===','){push()}
  else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;push();if(row.some(x=>x.trim()))rows.push(row);row=[];if(rows.length>201)throw fail(400,'Import at most 200 bookings at a time')}
  else{if(closed)throw fail(400,'Unexpected text after a closing quote');cell+=c}
 }
 if(quoted)throw fail(400,'Unclosed quoted CSV cell');push();if(row.some(x=>x.trim()))rows.push(row);
 if(rows.length>201)throw fail(400,'Import at most 200 bookings at a time');return rows;
}
export const csvCell=v=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return /[",\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s};
export const csvRows=rows=>rows.map(row=>row.map(csvCell).join(',')).join('\r\n');
