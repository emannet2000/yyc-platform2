// How notifications leave the app: email (any SMTP server) and SMS (Twilio). Both optional.
// Without settings, the notification stays in the in-app inbox and the status says "not configured".
import nodemailer from 'nodemailer';

const {SMTP_HOST,SMTP_PORT,SMTP_USER,SMTP_PASS,MAIL_FROM,TWILIO_ACCOUNT_SID,TWILIO_AUTH_TOKEN,TWILIO_FROM}=process.env;
const mailer=SMTP_HOST?nodemailer.createTransport({host:SMTP_HOST,port:Number(SMTP_PORT||587),secure:Number(SMTP_PORT)===465,
  auth:SMTP_USER?{user:SMTP_USER,pass:SMTP_PASS}:undefined}):null;

export const emailConfigured=!!mailer;
export const smsConfigured=!!(TWILIO_ACCOUNT_SID&&TWILIO_AUTH_TOKEN&&TWILIO_FROM);

/** attachments: nodemailer attachments, e.g. [{filename:'receipt.pdf',content:Buffer}]. */
export async function sendEmail(to,subject,text,attachments){
  if(!mailer)return 'not configured';
  await mailer.sendMail({from:MAIL_FROM||'YYC Brokers <no-reply@example.com>',to,subject,text,...(attachments?.length?{attachments}:{})});
  return 'sent';
}

/** Canadian numbers: "403-555-0101" → "+14035550101". */
export function toE164(phone){
  const d=String(phone||'').replace(/\D/g,'');
  if(d.length===10)return '+1'+d;
  if(d.length===11&&d[0]==='1')return '+'+d;
  return null;
}

export async function sendSms(phone,text){
  if(!smsConfigured)return 'not configured';
  const to=toE164(phone);
  if(!to)return 'no valid mobile number';
  const res=await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`,{method:'POST',
    headers:{Authorization:'Basic '+Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString('base64'),
      'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({To:to,From:TWILIO_FROM,Body:text.slice(0,320)}),signal:AbortSignal.timeout(8000)});
  if(!res.ok)throw new Error('Twilio '+res.status);
  return 'sent';
}
