import {Queue, Worker} from 'bullmq';
import sharp from 'sharp';
import exifr from 'exifr';
import {DateTime} from 'luxon';
import express from 'express';
import {z} from 'zod';
import {Registry,Gauge,Counter} from 'prom-client';
import {db,tx,change,sendMail,redisOptions,security} from './db.mjs';
import {scanClam} from './core.mjs';

const queue=new Queue('photos',{connection:{...redisOptions,maxRetriesPerRequest:1,enableOfflineQueue:false}});
queue.on('error',()=>failures.inc({stage:'queue_connection'}));
const registry=new Registry();
const jobs=new Gauge({name:'road_queue_jobs',help:'Photo jobs',labelNames:['state'],registers:[registry]});
const workerUp=new Gauge({name:'road_worker_up',help:'Worker connection ready',registers:[registry]});
const failures=new Counter({name:'road_worker_errors_total',help:'Worker errors',labelNames:['stage'],registers:[registry]});
const modelOutput=z.object({detections:z.array(z.object({
  type:z.string().min(1).max(100),confidence:z.number().min(0).max(1),
  source:z.enum(['yolo','segformer']).optional()
})).max(30)});
const zone=process.env.EXIF_TIMEZONE || 'Europe/Istanbul';
const distanceLimit=Number(process.env.GPS_TOLERANCE_METERS ?? 150);
const ageLimit=Number(process.env.PHOTO_MAX_AGE_HOURS ?? 48);
if(!DateTime.now().setZone(zone).isValid || !(distanceLimit>0) || !(ageLimit>0)) throw new Error('Invalid EXIF settings');

async function finish(row,scan,status,reason,photo=null,detections=[]) {
  await tx(async client=>{
    const result=await client.query('SELECT * FROM reports WHERE id=$1 FOR UPDATE',[row.id]);
    if(!result.rows[0] || result.rows[0].processed) return;
    if(photo) await client.query('INSERT INTO published VALUES($1,$2)',[row.id,photo]);
    await client.query('DELETE FROM quarantine WHERE id=$1',[row.id]);
    await client.query('UPDATE reports SET scan=$2,processed=true,detections=$3 WHERE id=$1',[row.id,scan,JSON.stringify(detections)]);
    await change(client,result.rows[0],status,null,reason);
  });
}
async function metadata(row,data) {
  const tags=await exifr.parse(data,{reviveValues:false,gps:false}).catch(()=>null);
  const coords=await exifr.gps(data).catch(()=>null);
  const {latitude,longitude}=coords ?? {};
  const {DateTimeOriginal,OffsetTimeOriginal}=tags ?? {};
  const gps=Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude)<=90 && Math.abs(longitude)<=180;
  const local=typeof DateTimeOriginal==='string' ? DateTime.fromFormat(DateTimeOriginal,'yyyy:MM:dd HH:mm:ss',{zone}) : null;
  const date=local?.isValid && typeof OffsetTimeOriginal==='string'
    ? DateTime.fromISO(local.toFormat("yyyy-MM-dd'T'HH:mm:ss")+OffsetTimeOriginal,{setZone:true})
    : local;
  if(gps) {
    const {rows}=await db.query(`SELECT ST_Distance(point::geography, ST_SetSRID(ST_MakePoint($2,$3),4326)::geography) meters
      FROM reports WHERE id=$1`,[row.id,longitude,latitude]);
    if(rows[0].meters>distanceLimit) return {mismatch:'EXIF konumu uyuşmuyor'};
  }
  if(date?.isValid) {
    const age=row.created.getTime()-date.toMillis();
    if(age < -5*60_000 || age > ageLimit*3600_000) return {mismatch:'EXIF çekim tarihi uyuşmuyor'};
  }
  return {missingGps:!gps,missingDate:!date?.isValid};
}
const worker=new Worker('photos',async job=>{
  const {rows}=await db.query('SELECT r.id,r.created,q.data FROM reports r JOIN quarantine q USING(id) WHERE r.id=$1 AND NOT r.processed',[job.data.id]);
  const row=rows[0];
  if(!row) return;
  let scan;
  try { scan=await scanClam(row.data); }
  catch(error) {
    failures.inc({stage:'clamav'});
    if(job.attemptsMade+1<(job.opts.attempts ?? 1)) throw error;
    await security('scan_error');
    return finish(row,'error','rejected','Tarama tamamlanamadı');
  }
  if(scan==='infected') {
    await security('malware_detected');
    return finish(row,'infected','rejected','Dosya güvenlik taramasında reddedildi');
  }
  let photo;
  try {
    photo=await sharp(row.data,{limitInputPixels:24_000_000,failOn:'warning'})
      .autoOrient().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true})
      .jpeg({quality:85}).toBuffer();
  } catch { return finish(row,'clean','rejected','Görüntü işlenemedi'); }
  const exif=await metadata(row,row.data);
  if(exif.mismatch) return finish(row,'clean','rejected',exif.mismatch);
  let detections=[];
  let modelError=false;
  try {
    const response=await fetch('http://model:8000/detect',{method:'POST',body:photo,signal:AbortSignal.timeout(45_000)});
    if(!response.ok) throw new Error('Model unavailable');
    detections=modelOutput.parse(await response.json()).detections;
  } catch(error) {
    failures.inc({stage:'model'});
    if(job.attemptsMade+1<(job.opts.attempts ?? 1)) throw error;
    modelError=true;
  }
  const reasons=[];
  if(exif.missingGps) reasons.push('Fotoğrafta EXIF GPS bilgisi eksik');
  if(exif.missingDate) reasons.push('Fotoğrafta EXIF çekim tarihi eksik');
  if(modelError) reasons.push('Model yanıt vermedi');
  else if(!detections.length) reasons.push('Otomatik tespit sonuç vermedi. Fotoğraf yetkili incelemesinde.');
  await finish(row,'clean','review',reasons.join('. ') || null,photo,detections);
},{connection:redisOptions,concurrency:2});
worker.on('ready',()=>workerUp.set(1));
worker.on('error',()=>{workerUp.set(0);failures.inc({stage:'worker'});});
worker.on('failed',()=>failures.inc({stage:'job'}));

async function reconcileQueue() {
  const pending=await db.query('SELECT id FROM reports WHERE NOT processed ORDER BY created LIMIT 100');
  for (const {id} of pending.rows) {
    const existing=await queue.getJob(id);
    if(existing && await existing.isFailed()) {
      // A database or worker interruption prevented the terminal write.
      await existing.retry('failed').catch(()=>{});
    } else if(!existing) {
      await queue.add('scan',{id},{jobId:id,attempts:4,backoff:{type:'exponential',delay:3000},
        removeOnComplete:true,removeOnFail:false});
    }
  }
}
async function deliverMail() {
  await tx(async client=>{
    const {rows}=await client.query(`SELECT * FROM outbox WHERE sent IS NULL AND next_try<=now()
      ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`);
    const row=rows[0];
    if(!row) return;
    try {
      await sendMail(row.recipient,row.subject,row.body);
      await client.query("UPDATE outbox SET sent=now() WHERE id=$1",[row.id]);
    } catch {
      failures.inc({stage:'smtp'});
      await client.query("UPDATE outbox SET tries=tries+1,next_try=now()+least(3600,30*(tries+1))*interval '1 second' WHERE id=$1",[row.id]);
    }
  });
}
async function poll(task,stage) {
  try { await task(); } catch { failures.inc({stage}); }
  setTimeout(()=>poll(task,stage),1500);
}
poll(reconcileQueue,'queue_reconcile');
poll(deliverMail,'outbox');
const app=express();
app.get('/metrics',async (_req,res)=>{
  const counts=await queue.getJobCounts('waiting','active','delayed','failed');
  for(const [state,count] of Object.entries(counts)) jobs.set({state},count);
  workerUp.set(Number((await worker.client).status==='ready' && worker.isRunning()));
  res.type(registry.contentType).send(await registry.metrics());
});
app.listen(9090);
