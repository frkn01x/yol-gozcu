import pg from 'pg';
import nodemailer from 'nodemailer';
import {statuses} from './core.mjs';
import {appendFile} from 'node:fs/promises';

export const db = new pg.Pool({
  host:'db', user:'road', database:'road', password:process.env.POSTGRES_PASSWORD,
  connectionTimeoutMillis:5000
});
db.on('error', () => console.error('Database connection lost'));
export async function tx(run) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}
export async function audit(client, actor, action, subject, detail = {}) {
  await client.query('INSERT INTO audit(actor,action,subject,detail) VALUES ($1,$2,$3,$4)', [actor,action,subject,detail]);
}
export async function change(client, row, status, actor, reason = null) {
  await client.query('UPDATE reports SET status=$2,reason=$3 WHERE id=$1', [row.id,status,reason]);
  await audit(client,actor,'report.status',row.id,{from:row.status ?? null,to:status,reason});
  await client.query(
    'INSERT INTO outbox(recipient,subject,body) SELECT email,$2,$3 FROM accounts WHERE id=$1',
    [row.owner,'Yol hasarı bildirimi',row.id+' numaralı bildirimin durumu: '+statuses[status]+(reason ? '\n'+reason : '')]
  );
}
export const mail = nodemailer.createTransport({
  host:process.env.SMTP_HOST, port:Number(process.env.SMTP_PORT),
  secure:process.env.SMTP_SECURE==='true',
  requireTLS:process.env.SMTP_REQUIRE_TLS==='true' || Boolean(process.env.SMTP_USER && process.env.SMTP_SECURE!=='true'),
  auth:process.env.SMTP_USER ? {user:process.env.SMTP_USER,pass:process.env.SMTP_PASSWORD} : undefined,
  connectionTimeout:8000, socketTimeout:12000
});
export const sendMail = (to, subject, text) => mail.sendMail({from:process.env.SMTP_FROM,to,subject,text});
export const redisOptions = {
  host:'redis', password:process.env.REDIS_PASSWORD, maxRetriesPerRequest:null
};
export async function security(event, address = '', requestId) {
  const line = JSON.stringify({event,source_ip:address,at:new Date().toISOString(),request_id:requestId});
  console.log(line);
  if (process.env.SECURITY_LOG) {
    await appendFile(process.env.SECURITY_LOG,line+'\n').catch(() => console.error('Security log write failed'));
  }
}
