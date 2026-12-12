import assert from 'node:assert/strict';
import {request} from 'node:https';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import sharp from 'sharp';
import exifr from 'exifr';
import {DateTime} from 'luxon';
import {scanClam} from './core.mjs';
import {db,tx,change} from './db.mjs';

const ca=await readFile('/tls/server.crt');
const origin=process.env.PUBLIC_ORIGIN;
const eicar=Buffer.from('X5O!P%@AP[4'+String.fromCharCode(92)+'PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*');
const failureMode=process.env.TEST_SCAN_FAILURE==='1';
const adminEmail=process.env.ADMIN_EMAIL.toLowerCase();
const password=randomUUID();
const uid=randomUUID();
const userEmail=uid+'@example.test';
const altEmail='alt-'+uid+'@example.test';

async function poll(check,label,seconds=240) {
  const deadline=Date.now()+seconds*1000;
  let last;
  do {
    try {const result=await check();if(result) return result;}
    catch(error){last=error;}
    await wait(2000);
  } while(Date.now()<deadline);
  throw new Error('Timeout: '+label,{cause:last});
}
class Client {
  csrf;
  cookie;
  async send(path,method='GET',data,expected=200,withCsrf=true) {
    const headers={origin};
    if(this.cookie) headers.cookie=this.cookie;
    if(this.csrf && withCsrf) headers['x-csrf-token']=this.csrf;
    let body;
    if(data instanceof FormData) {
      const encoded=new Request('https://localhost',{method:'POST',body:data});
      headers['content-type']=encoded.headers.get('content-type');
      body=Buffer.from(await encoded.arrayBuffer());
    } else if(data) {
      headers['content-type']='application/json';
      body=Buffer.from(JSON.stringify(data));
    }
    if(body) headers['content-length']=body.length;
    const response=await new Promise((resolve,reject)=>{
      const req=request({host:'waf',port:8443,path:'/api'+path,method,headers,
        ca,servername:new URL(origin).hostname,timeout:15000},res=>{
        const chunks=[];
        res.on('data',chunk=>chunks.push(chunk));
        res.on('error',reject);
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
      });
      req.on('timeout',()=>req.destroy(new Error('HTTPS request timeout')));
      req.on('error',reject);
      req.end(body);
    });
    const cookie=response.headers['set-cookie']?.[0];
    if(cookie) this.cookie=cookie.split(';')[0];
    assert.equal(response.status,expected,`${method} ${path}: ${response.body.toString().slice(0,250)}`);
    if(response.headers['content-type']?.includes('application/json')) response.json=JSON.parse(response.body);
    return response;
  }
  async start(){
    const response=await this.send('/csrf');
    assert.match(response.headers['set-cookie'][0],/Secure/);
    assert.match(response.headers['set-cookie'][0],/HttpOnly/);
    assert.match(response.headers['set-cookie'][0],/SameSite=Lax/);
    this.csrf=response.json.csrf;
  }
}
async function messages(address) {
  const result=await fetch('http://mailpit:8025/api/v1/search?query='+encodeURIComponent('to:'+address));
  return (await result.json()).messages ?? [];
}
async function textOf(id){
  return (await (await fetch('http://mailpit:8025/api/v1/message/'+id)).json()).Text;
}
async function challenge(client,email,pass,route){
  const known=new Set((await messages(email)).map(m=>m.ID));
  const {json}=await client.send('/'+route,'POST',{email,password:pass});
  const mail=await poll(async()=> (await messages(email)).find(m=>!known.has(m.ID) && m.Subject.includes('doğrulama')),'Mailpit OTP',45);
  const code=(await textOf(mail.ID)).match(/\b\d{6}\b/)[0];
  return {id:json.id,code};
}
async function login(client,email,pass,route,replay=false){
  await client.start();
  const otp=await challenge(client,email,pass,route);
  const old=client.cookie;
  client.csrf=(await client.send('/otp','POST',otp)).json.csrf;
  assert.notEqual(client.cookie,old);
  if(replay) await client.send('/otp','POST',otp,401);
  return (await client.send('/me')).json;
}
function upload(data,mime,lng=29,lat=41){
  const form=new FormData();
  form.set('description','Sentetik entegrasyon örneği '+uid);
  form.set('lng',lng);form.set('lat',lat);
  form.set('photo',new Blob([data],{type:mime}),'fixture');
  return form;
}
const fixture=()=>sharp({create:{width:96,height:96,channels:3,background:'#999'}});

async function main() {
  await poll(async()=>Boolean((await new Client().send('/health')).json?.ok),'HTTPS/API',180);
  const adminOnly=process.env.TEST_ADMIN_ONLY==='1';
  if(!failureMode && !adminOnly){
    await poll(async()=> (await fetch('http://model:8000/health')).ok,'model weights',420);
    assert.equal(await poll(async()=>await scanClam(eicar),'ClamAV'), 'infected');
  }
  const admin=new Client();
  const user=new Client();
  await admin.start();
  const adminSession=admin.cookie;
  const {json:adminLogin}=await admin.send('/login','POST',{email:adminEmail,password:process.env.ADMIN_PASSWORD});
  assert.equal(adminLogin.id,undefined);
  assert.match(adminLogin.csrf,/^[a-f0-9]{64}$/);
  assert.notEqual(admin.cookie,adminSession);
  admin.csrf=adminLogin.csrf;
  assert.equal((await admin.send('/me')).json.role,'admin');
  if(adminOnly){
    console.log('PASS admin signed in without OTP');
    return;
  }
  const account=await login(user,userEmail,password,'register',!failureMode);
  // Run on a dedicated demo stack. This writes the test jurisdiction.
  await admin.send('/jurisdiction','PUT',[[28,40],[30,40],[30,42],[28,42]],204);
  const png=await fixture().png().toBuffer();
  if(failureMode){
    const {json:{id}}=await user.send('/reports','POST',upload(png,'image/png'),201);
    const row=await poll(async()=> (await user.send('/reports')).json.find(r=>r.id===id && r.processed),'failed scan');
    assert.equal(row.scan,'error');
    assert.equal(row.status,'rejected');
    await user.send('/reports/'+id+'/photo','GET',undefined,404);
    console.log('PASS incomplete scan is inaccessible');
  } else {
    await user.send('/reports','POST',upload(png,'image/png'),403,false);
    await user.send('/reports','POST',upload(png,'image/png',35),422);
    await user.send('/reports','POST',upload(eicar,'image/png'),415);
    await user.send('/reports','POST',upload(Buffer.alloc(8*1024*1024+1),'image/png'),413);
    const {json:{id}}=await user.send('/reports','POST',upload(png,'image/png'),201);
    await user.send('/reports/'+id+'/status','PUT',{status:'approved'},403);
    const readReport=async reportId=> (await user.send('/reports')).json.find(r=>r.id===reportId && r.processed);
    const row=await poll(()=>readReport(id),'clean photo');
    assert.equal(row.scan,'clean');
    assert.equal(row.status,'review');
    assert.match(row.reason,/EXIF/);
    assert.doesNotMatch(row.reason,/Model yanıt vermedi/);
    const photo=await user.send('/reports/'+id+'/photo');
    const metadata=await sharp(photo.body).metadata();
    assert.equal(metadata.format,'jpeg');
    for(const tag of ['exif','iptc','xmp','icc']) assert.equal(metadata[tag],undefined);

    const abandoned=new Client();
    await abandoned.start();
    const staleEnrollment=await challenge(abandoned,altEmail,randomUUID(),'register');
    const other=new Client();
    const otherAccount=await login(other,altEmail,password,'register');
    await abandoned.send('/otp','POST',staleEnrollment,401);
    await other.send('/reports/'+id+'/photo','GET',undefined,404);
    await admin.send('/accounts/'+otherAccount.id+'/role','PUT',{role:'officer'},204);
    assert.equal((await other.send('/me')).json.role,'officer');
    await other.send('/reports/'+id+'/photo');
    await other.send('/reports/'+id+'/status','PUT',{status:'approved'},204);
    await other.send('/reports/'+id+'/status','PUT',{status:'resolved'},204);
    await admin.send('/accounts/'+otherAccount.id+'/role','PUT',{role:'user'},204);
    await other.send('/reports/'+id+'/photo','GET',undefined,404);

    // Inject the exact ClamAV fixture below the HTTP type gate to exercise the worker.
    const infected=randomUUID();
    await tx(async client=>{
      await client.query("INSERT INTO reports(id,owner,description,point) VALUES($1,$2,'EICAR worker test',ST_SetSRID(ST_MakePoint(29,41),4326))",[infected,account.id]);
      await client.query('INSERT INTO quarantine VALUES($1,$2)',[infected,eicar]);
      await change(client,{id:infected,owner:account.id},'received',account.id);
    });
    assert.equal((await poll(()=>readReport(infected),'infected photo')).scan,'infected');
    await user.send('/reports/'+infected+'/photo','GET',undefined,404);

    const stale=await fixture().jpeg().withExif({IFD2:{DateTimeOriginal:'2001:01:01 12:00:00'}}).toBuffer();
    assert.equal((await exifr.parse(stale,{reviveValues:false})).DateTimeOriginal,'2001:01:01 12:00:00');
    const {json:{id:staleId}}=await user.send('/reports','POST',upload(stale,'image/jpeg'),201);
    const staleRow=await poll(()=>readReport(staleId),'EXIF date mismatch');
    assert.equal(staleRow.status,'rejected');
    assert.match(staleRow.reason,/çekim tarihi/);
    await user.send('/reports/'+staleId+'/photo','GET',undefined,404);

    const tagged=await fixture().jpeg().withExif({
      IFD2:{DateTimeOriginal:DateTime.now().setZone(process.env.EXIF_TIMEZONE || 'Europe/Istanbul').toFormat('yyyy:MM:dd HH:mm:ss')},
      IFD3:{GPSLatitudeRef:'N',GPSLatitude:'41/1 0/1 0/1',GPSLongitudeRef:'E',GPSLongitude:'29/1 0/1 0/1'}
    }).toBuffer();
    assert.deepEqual(await exifr.gps(tagged),{latitude:41,longitude:29});
    const {json:{id:wrongGps}}=await user.send('/reports','POST',upload(tagged,'image/jpeg',29.5,41),201);
    assert.match((await poll(()=>readReport(wrongGps),'EXIF GPS mismatch')).reason,/EXIF konumu/);
    await user.send('/reports/'+wrongGps+'/photo','GET',undefined,404);
    const {json:{id:matchGps}}=await user.send('/reports','POST',upload(tagged,'image/jpeg'),201);
    const matchRow=await poll(()=>readReport(matchGps),'EXIF match');
    assert.equal(matchRow.status,'review');
    assert.doesNotMatch(matchRow.reason ?? '',/EXIF|Model yanıt vermedi/);
    await user.send('/reports/'+matchGps+'/photo');

    const limit=new Client();
    await limit.start();
    const otp=await challenge(limit,altEmail,password,'login');
    const wrong=otp.code==='000000'?'000001':'000000';
    for(let attempt=0;attempt<5;attempt++) await limit.send('/otp','POST',{id:otp.id,code:wrong},401);
    await limit.send('/otp','POST',otp,401);
    const reset=new Client();
    await reset.start();
    const resetOtp=await challenge(reset,altEmail,password,'password-reset/start');
    const newPassword=randomUUID();
    await reset.send('/password-reset/finish','POST',{...resetOtp,password:newPassword},204);
    await reset.send('/password-reset/finish','POST',{...resetOtp,password:newPassword},401);
    await other.send('/me','GET',undefined,401);
    await reset.send('/login','POST',{email:altEmail,password},401);
    assert.equal((await login(new Client(),altEmail,newPassword,'login')).role,'user');
    const {json:audit}=await admin.send('/audit');
    assert(audit.some(a=>a.subject===id && a.detail.to==='resolved'));
    await poll(async()=>{
      const texts=await Promise.all((await messages(userEmail)).map(m=>textOf(m.ID)));
      return ['Alındı','İncelemede','Onaylandı','Çözüldü'].every(state=>texts.some(text=>text?.includes(id) && text.includes(state)));
    },'status notifications',90);
    console.log('PASS TLS, CSRF, OTP replay/attempts, role revocation, jurisdiction, quarantine, ClamAV, EXIF, photo authorization, audit and mail');
  }
}
try { await main(); } finally { await db.end(); }
