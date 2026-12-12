import express from 'express';
import session from 'express-session';
import helmet from 'helmet';
import {RedisStore} from 'connect-redis';
import {createClient} from 'redis';
import {randomBytes, randomUUID} from 'node:crypto';
import argon2 from 'argon2';
import {z} from 'zod';
import {readFile} from 'node:fs/promises';
import {Registry, Counter, Histogram} from 'prom-client';
import {db, tx, audit, change, sendMail, security} from './db.mjs';
import {issueCode,digest,matches,transitions,imageKind} from './core.mjs';

const env = z.object({
  ADMIN_EMAIL:z.email(), ADMIN_PASSWORD:z.string().min(14).max(128),
  SESSION_SECRET:z.string().min(32), OTP_SECRET:z.string().min(32),
  REDIS_PASSWORD:z.string().min(24), POSTGRES_PASSWORD:z.string().min(24),
  PUBLIC_ORIGIN:z.url().refine(value => new URL(value).origin === value && value.startsWith('https://'))
}).parse(process.env);
const app = express();
app.disable('x-powered-by');
app.set('trust proxy',1);
const redis = createClient({socket:{host:'redis'},password:env.REDIS_PASSWORD,disableOfflineQueue:true});
redis.on('error', () => console.error('Redis connection error'));
await redis.connect();
const schema = await readFile(new URL('./schema.sql',import.meta.url),'utf8');
await tx(async client => {
  await client.query('SELECT pg_advisory_xact_lock(14420)');
  await client.query(schema);
  const exists = await client.query("SELECT 1 FROM accounts WHERE role='admin'");
  if (!exists.rowCount) {
    await client.query("INSERT INTO accounts(email,password,role,verified) VALUES($1,$2,'admin',true)",
      [env.ADMIN_EMAIL.toLowerCase(),await argon2.hash(env.ADMIN_PASSWORD)]);
  }
});
const dummyHash = await argon2.hash(randomBytes(32));

const metrics = new Registry();
const requests = new Counter({name:'road_http_requests_total',help:'API requests',labelNames:['status'],registers:[metrics]});
const latency = new Histogram({name:'road_http_duration_seconds',help:'API latency',registers:[metrics]});
const metricsApp = express();
metricsApp.get('/metrics',async (_req,res) => res.type(metrics.contentType).send(await metrics.metrics()));
metricsApp.listen(9090);

const reject = (status,message) => Object.assign(new Error(message),{status});
const uuid = z.uuid();
const point = z.tuple([z.number().min(-180).max(180),z.number().min(-90).max(90)]);
const credential = z.object({email:z.email().max(254).transform(x=>x.toLowerCase()),password:z.string().min(1).max(128)});
const codeSchema = z.object({id:uuid,code:z.string().regex(/^\d{6}$/)});
const multipart = express.raw({type:'multipart/form-data',limit:'9mb',inflate:false});
let activeUploads=0;
function uploadSlot(_req,res,next) {
  if(activeUploads>=8) throw reject(503,'Yükleme kapasitesi dolu');
  activeUploads++;
  res.once('close',()=>activeUploads--);
  next();
}
app.use((req,res,next) => {
  const end = latency.startTimer();
  res.on('finish',() => { requests.inc({status:String(res.statusCode)}); end(); });
  next();
});
app.use(helmet({xFrameOptions:{action:'deny'}}));
app.use('/api',(_req,res,next) => {res.set('Cache-Control','no-store');next();});
const limiter = (scope,max,seconds,key = req => req.ip) => async (req,_res,next) => {
  const count = await redis.eval(
    "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
    {keys:['limit:'+scope+':'+key(req)],arguments:[String(seconds)]}
  );
  if (count>max) {
    if(count===max+1) await security('rate_limit',req.ip);
    throw reject(429,'İstek sınırı aşıldı');
  }
  next();
};
app.use('/api',limiter('api',160,60));
app.get('/api/health',async (_req,res) => { await db.query('SELECT 1 FROM reports LIMIT 1'); res.json({ok:true}); });
app.use('/api',session({
  name:'__Host-road',store:new RedisStore({client:redis,prefix:'sess:'}),
  secret:env.SESSION_SECRET,resave:false,saveUninitialized:false,
  cookie:{secure:true,httpOnly:true,sameSite:'lax',maxAge:8*3600_000,path:'/'}
}));
app.get('/api/csrf',(req,res) => {
  req.session.csrf ??= randomBytes(32).toString('hex');
  res.json({csrf:req.session.csrf});
});
app.use('/api',async (req,_res,next) => {
  if (['GET','HEAD','OPTIONS'].includes(req.method)) return next();
  if (req.get('origin')!==env.PUBLIC_ORIGIN || !req.session.csrf || req.get('x-csrf-token')!==req.session.csrf) {
    const requestId=uuid.safeParse(req.get('x-request-id'));
    await security('csrf_denied',req.ip,requestId.data);
    throw Object.assign(reject(403,'CSRF doğrulaması başarısız'),{publicCode:'CSRF_DENIED'});
  }
  next();
});
app.use('/api',express.json({limit:'32kb',inflate:false}));
const auth = (...roles) => async (req,_res,next) => {
  const result = await db.query('SELECT id,email,role FROM accounts WHERE id=$1 AND verified AND session_version=$2',
    [req.session.account ?? null,req.session.version ?? 0]);
  req.user = result.rows[0];
  if (!req.user) throw reject(401,'Giriş gerekli');
  if (roles.length && !roles.includes(req.user.role)) {
    await security('role_denied',req.ip);
    throw reject(403,'Yetki gerekli');
  }
  next();
};
const authLimit = limiter('auth',25,900);
const emailKey=req=>digest(env.OTP_SECRET,'rate-limit',String(req.body?.email ?? '').toLowerCase().slice(0,254));
const loginLimit=limiter('login',8,900,req=>req.ip+':'+emailKey(req));
const registerLimit=limiter('register',5,900,req=>req.ip+':'+emailKey(req));
const resetLimit=limiter('reset',4,900,req=>req.ip+':'+emailKey(req));
const otpSendLimit=limiter('otp-send',5,900,req=>req.otpAccount.id);
let passwordOperations=0;
async function withPasswordSlot(task) {
  if(passwordOperations>=4) throw reject(503,'Kimlik doğrulama kapasitesi dolu');
  passwordOperations++;
  try { return await task(); }
  finally { passwordOperations--; }
}
async function createChallenge(client,account,purpose) {
  const id = randomUUID();
  const code = issueCode();
  await client.query("DELETE FROM challenges WHERE account_id=$1 AND (purpose=$2 OR expires<=clock_timestamp())",[account.id,purpose]);
  await client.query("INSERT INTO challenges VALUES ($1,$2,$3,$4,clock_timestamp()+interval '5 minutes',0,false)",
    [id,account.id,purpose,digest(env.OTP_SECRET,id,code)]);
  return {id,code};
}
async function sendChallenge(account,{id,code}) {
  try { await sendMail(account.email,'Yol hasarı doğrulama kodu','Kodunuz: '+code+'\nGeçerlilik: 5 dakika.'); }
  catch {
    await db.query('DELETE FROM challenges WHERE id=$1',[id]);
    throw reject(503,'E-posta şu anda gönderilemiyor');
  }
}
app.post('/api/register',authLimit,registerLimit,async (req,res) => {
  const {email,password} = credential.parse(req.body);
  if (password.length<12) throw reject(400,'Şifre en az 12 karakter olmalı');
  const hash=await withPasswordSlot(()=>argon2.hash(password));
  const enrollment=await tx(async client=>{
    const {rows}=await client.query(`INSERT INTO accounts(email,password) VALUES($1,$2)
      ON CONFLICT(email) DO UPDATE SET password=EXCLUDED.password
      WHERE NOT accounts.verified RETURNING id,email`,[email,hash]);
    const account=rows[0];
    if(!account) return null;
    return {account,challenge:await createChallenge(client,account,'register')};
  });
  let id=randomUUID();
  if(enrollment) {
    try {
      await sendChallenge(enrollment.account,enrollment.challenge);
      id=enrollment.challenge.id;
    } catch(error) {
      if(error.status!==503) throw error;
      console.error('Registration OTP delivery failed');
    }
  }
  req.session.challenge=id;
  res.json({id});
});
async function establishSession(req,res,account) {
  await new Promise((resolve,rejectSession)=>req.session.regenerate(error=>error?rejectSession(error):resolve()));
  req.session.account=account.id;
  req.session.version=account.session_version;
  req.session.csrf=randomBytes(32).toString('hex');
  res.json({csrf:req.session.csrf});
}
app.post('/api/login',authLimit,loginLimit,async (req,res,next) => {
  const {email,password}=credential.parse(req.body);
  const result=await db.query('SELECT id,email,password,verified,role,session_version FROM accounts WHERE email=$1',[email]);
  const account=result.rows[0];
  if (!(await withPasswordSlot(()=>argon2.verify(account?.password ?? dummyHash,password))) || !account) {
    await security('auth_failed',req.ip);
    throw reject(401,'Giriş bilgileri geçersiz');
  }
  if(account.verified && account.role==='admin') return establishSession(req,res,account);
  req.otpAccount=account;
  next();
},otpSendLimit,async (req,res) => {
  const account=req.otpAccount;
  const challenge=await tx(async client=>{
    const {rows}=await client.query('SELECT password,verified FROM accounts WHERE id=$1 FOR UPDATE',[account.id]);
    const locked=rows[0];
    if(!locked || locked.password!==account.password) throw reject(401,'Giriş bilgileri geçersiz');
    return createChallenge(client,account,locked.verified?'login':'register');
  });
  await sendChallenge(account,challenge);
  req.session.challenge=challenge.id;
  res.json({id:challenge.id});
});
async function consumeChallenge(req,id,code,isReset,complete) {
  const sessionId=isReset ? req.session.resetChallenge : req.session.challenge;
  const account=sessionId===id ? await tx(async client => {
    const owner=await client.query('SELECT account_id FROM challenges WHERE id=$1',[id]);
    if(!owner.rowCount) return null;
    const locked=await client.query('SELECT id,verified,session_version FROM accounts WHERE id=$1 FOR UPDATE',[owner.rows[0].account_id]);
    const result=await client.query('SELECT * FROM challenges WHERE id=$1 AND expires>clock_timestamp() FOR UPDATE',[id]);
    const row=result.rows[0];
    if (!row || !locked.rowCount || row.used || row.attempts>=5 || (row.purpose==='reset')!==isReset) return null;
    if (row.purpose==='register' && locked.rows[0].verified) return null;
    if (!matches(row.digest,digest(env.OTP_SECRET,id,code))) {
      await client.query('UPDATE challenges SET attempts=attempts+1 WHERE id=$1',[id]);
      return null;
    }
    await client.query('UPDATE challenges SET used=true WHERE id=$1',[id]);
    await complete(client,row);
    return locked.rows[0];
  }) : null;
  if(!account) {
    await security('otp_failed',req.ip);
    throw reject(401,'Kod geçersiz veya süresi doldu');
  }
  return account;
}
app.post('/api/otp',authLimit,async (req,res) => {
  const {id,code}=codeSchema.parse(req.body);
  const account=await consumeChallenge(req,id,code,false,async (client,row)=>{
    if(row.purpose==='register') await client.query('UPDATE accounts SET verified=true WHERE id=$1',[row.account_id]);
  });
  await establishSession(req,res,account);
});
app.post('/api/password-reset/start',authLimit,resetLimit,async (req,res)=>{
  const email=z.email().max(254).parse(req.body?.email).toLowerCase();
  const enrollment=await tx(async client=>{
    const {rows}=await client.query('SELECT id,email FROM accounts WHERE email=$1 AND verified FOR UPDATE',[email]);
    const account=rows[0];
    if(!account) return null;
    const recent=await client.query("SELECT 1 FROM challenges WHERE account_id=$1 AND purpose='reset' AND expires>clock_timestamp()+interval '4 minutes'",[account.id]);
    if(recent.rowCount) return null;
    return {account,challenge:await createChallenge(client,account,'reset')};
  });
  let id=randomUUID();
  if(enrollment) {
    try {
      await sendChallenge(enrollment.account,enrollment.challenge);
      id=enrollment.challenge.id;
    } catch(error) {
      if(error.status!==503) throw error;
      console.error('Password reset code delivery failed');
    }
  }
  req.session.resetChallenge=id;
  res.json({id});
});
app.post('/api/password-reset/finish',authLimit,async (req,res)=>{
  const {id,code,password}=codeSchema.extend({password:z.string().min(12).max(128)}).parse(req.body);
  await consumeChallenge(req,id,code,true,async (client,row)=>{
    const hash=await withPasswordSlot(()=>argon2.hash(password));
    await client.query('UPDATE accounts SET password=$2,session_version=session_version+1 WHERE id=$1',[row.account_id,hash]);
    await client.query('DELETE FROM challenges WHERE account_id=$1',[row.account_id]);
    await audit(client,row.account_id,'account.password_reset',row.account_id);
  });
  delete req.session.resetChallenge;
  res.sendStatus(204);
});
app.get('/api/me',auth(),(req,res)=>res.json(req.user));
app.post('/api/logout',auth(),async (req,res) => {
  await new Promise((resolve,rejectSession)=>req.session.destroy(error=>error?rejectSession(error):resolve()));
  res.clearCookie('__Host-road',{secure:true,httpOnly:true,sameSite:'lax',path:'/'}).sendStatus(204);
});
app.get('/api/jurisdiction',async (_req,res) => {
  const {rows}=await db.query('SELECT ST_AsGeoJSON(geom)::json AS polygon FROM jurisdiction');
  res.json(rows[0]?.polygon ?? null);
});
app.put('/api/jurisdiction',auth('admin'),async (req,res) => {
  const ring=z.array(point).min(3).max(200).parse(req.body);
  const polygon={type:'Polygon',coordinates:[[...ring,ring[0]]]};
  await tx(async client => {
    const input=JSON.stringify(polygon);
    const {rows}=await client.query('SELECT ST_IsValid(g) AND ST_Area(g)>0 ok FROM (SELECT ST_GeomFromGeoJSON($1) g) a',[input]);
    if(!rows[0].ok) throw reject(400,'Poligon geçersiz');
    await client.query('INSERT INTO jurisdiction VALUES(1,ST_GeomFromGeoJSON($1)) ON CONFLICT(id) DO UPDATE SET geom=EXCLUDED.geom',[input]);
    await audit(client,req.user.id,'jurisdiction.update',null);
  });
  res.sendStatus(204);
});
app.get('/api/accounts',auth('admin'),async (req,res) => {
  const email=z.email().max(254).optional().parse(req.query.email);
  const {rows}=await db.query('SELECT id,email,role,verified FROM accounts WHERE ($1::text IS NULL OR email=$1) ORDER BY email LIMIT 200',[email?.toLowerCase() ?? null]);
  res.json(rows);
});
app.put('/api/accounts/:id/role',auth('admin'),async (req,res) => {
  const id=uuid.parse(req.params.id);
  const {role}=z.object({role:z.enum(['user','officer'])}).parse(req.body);
  await tx(async client => {
    const updated=await client.query("UPDATE accounts SET role=$2 WHERE id=$1 AND role<>'admin' AND verified RETURNING id",[id,role]);
    if(!updated.rowCount) throw reject(404,'Uygun kullanıcı bulunamadı');
    await audit(client,req.user.id,'account.role',id,{role});
  });
  res.sendStatus(204);
});
app.post('/api/reports',auth(),limiter('upload',12,3600,req=>req.user.id),uploadSlot,multipart,async (req,res) => {
  if(!Buffer.isBuffer(req.body)) throw reject(415,'Dosya yükleme formu gerekli');
  const form=await new Response(req.body,{headers:{'content-type':req.get('content-type')}})
    .formData().catch(()=>{throw reject(400,'Yükleme formu geçersiz');});
  if([...form.keys()].length!==4 || ['description','lng','lat','photo'].some(key=>form.getAll(key).length!==1)) {
    throw reject(400,'Yükleme alanları geçersiz');
  }
  const description=z.string().trim().min(5).max(1000).parse(form.get('description'));
  const coordinate=z.string().trim().min(1).max(32).transform(Number);
  const [lng,lat]=point.parse([coordinate.parse(form.get('lng')),coordinate.parse(form.get('lat'))]);
  const file=form.get('photo');
  if(!(file instanceof File)) throw reject(415,'JPEG veya PNG gerekli');
  if(file.size>8*1024*1024) throw reject(413,'Dosya boyutu sınırı aşıldı');
  const data=Buffer.from(await file.arrayBuffer());
  const kind=imageKind(data);
  if(!kind || kind!==file.type) throw reject(415,'JPEG veya PNG gerekli');
  const id=randomUUID();
  await tx(async client => {
    const {rows}=await client.query('SELECT ST_Covers(geom,ST_SetSRID(ST_MakePoint($1,$2),4326)) covered FROM jurisdiction WHERE id=1 FOR SHARE',[lng,lat]);
    if(!rows[0]?.covered) throw reject(422,'Yetki alanımız dışında');
    await client.query('SELECT pg_advisory_xact_lock(14421)');
    const {rows:[pending]}=await client.query(`SELECT count(*)::int AS total,
      (count(*) FILTER (WHERE owner=$1))::int AS mine FROM reports WHERE NOT processed`,[req.user.id]);
    if(pending.mine>=8) throw reject(429,'Bekleyen bildirim sınırına ulaşıldı');
    if(pending.total>=128) throw reject(503,'Fotoğraf tarama kuyruğu dolu');
    await client.query('INSERT INTO reports(id,owner,description,point) VALUES($1,$2,$3,ST_SetSRID(ST_MakePoint($4,$5),4326))',[id,req.user.id,description,lng,lat]);
    await client.query('INSERT INTO quarantine VALUES($1,$2)',[id,data]);
    await change(client,{id,owner:req.user.id},'received',req.user.id);
  });
  res.status(201).json({id});
});
app.get('/api/reports',auth(),async (req,res) => {
  const offset=z.coerce.number().int().min(0).max(1_000_000).default(0).parse(req.query.offset);
  const {rows}=await db.query(`SELECT r.id,description,created,status,scan,processed,reason,detections,
    ST_X(point) lng,ST_Y(point) lat, EXISTS(SELECT 1 FROM published p WHERE p.id=r.id) downloadable
    FROM reports r WHERE ($2 OR r.owner=$1) ORDER BY created DESC,id LIMIT 50 OFFSET $3`,
    [req.user.id,req.user.role!=='user',offset]);
  res.json(rows);
});
app.get('/api/reports/:id/photo',auth(),async (req,res) => {
  const {rows}=await db.query(`SELECT p.data FROM published p JOIN reports r USING(id)
    WHERE id=$1 AND r.scan='clean' AND (r.owner=$2 OR $3)`,
    [uuid.parse(req.params.id),req.user.id,req.user.role!=='user']);
  if(!rows.length) throw reject(404,'Dosya bulunamadı');
  res.type('image/jpeg').attachment('yol-hasari.jpg').send(rows[0].data);
});
app.put('/api/reports/:id/status',auth('admin','officer'),async (req,res) => {
  const id=uuid.parse(req.params.id);
  const {status,reason}=z.object({
    status:z.enum(['review','approved','rejected','resolved']),
    reason:z.string().trim().max(500).optional()
  }).parse(req.body);
  await tx(async client => {
    const {rows}=await client.query('SELECT * FROM reports WHERE id=$1 FOR UPDATE',[id]);
    const actor=await client.query("SELECT id FROM accounts WHERE id=$1 AND verified AND role IN ('admin','officer') FOR SHARE",[req.user.id]);
    if(!actor.rowCount) throw reject(403,'Yetki gerekli');
    const row=rows[0];
    if(!row) throw reject(404,'Bildirim bulunamadı');
    if(!row.processed || !transitions[row.status].includes(status) || (status==='approved' && row.scan!=='clean')) {
      throw reject(409,'Bu durum geçişi yapılamaz');
    }
    await change(client,row,status,req.user.id,reason || null);
  });
  res.sendStatus(204);
});
app.get('/api/audit',auth('admin'),async (_req,res)=>{
  res.json((await db.query('SELECT * FROM audit ORDER BY id DESC LIMIT 100')).rows);
});
app.use((_req,res)=>res.status(404).json({error:'Bulunamadı'}));
app.use((error,_req,res,_next) => {
  const status=error instanceof z.ZodError ? 400 : error.status ?? 500;
  if(status>=500) console.error('API request failed',error.code ?? error.name);
  res.status(status).json({error:status>=500?'Hizmet şu anda kullanılamıyor':error instanceof z.ZodError?'Girdi geçersiz':error.message,code:error.publicCode});
});
app.listen(3000);
