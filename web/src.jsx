import React,{useCallback,useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './style.css';
import {Policies} from './policies.jsx';

let csrf;
async function api(path,method='GET',data) {
  if(method!=='GET' && !csrf) csrf=(await api('/csrf')).csrf;
  const headers={};
  if(method!=='GET') headers['x-csrf-token']=csrf;
  if(data && !(data instanceof FormData)) headers['content-type']='application/json';
  const response=await fetch('/api'+path,{method,headers,body:data instanceof FormData ? data : JSON.stringify(data)});
  if(response.status===204) return;
  const body=await response.json().catch(()=>null);
  if(!response.ok) {
    const csrfDenied=body?.code==='CSRF_DENIED';
    const authForm=['/login','/register','/otp','/password-reset/start','/password-reset/finish'].includes(path);
    if(csrfDenied || (response.status===401 && !authForm)) {
      csrf=undefined;
      window.dispatchEvent(new Event('road-session-ended'));
    }
    throw new Error(csrfDenied && !authForm ? 'Oturum değişti. Tekrar giriş yapın.' : body?.error ?? ('İstek başarısız (HTTP '+response.status+')'));
  }
  if(!body) throw new Error('Sunucu yanıtı okunamadı.');
  return body;
}
const statuses={received:'Alındı',review:'İncelemede',approved:'Onaylandı',rejected:'Reddedildi',resolved:'Çözüldü'};
const roles={admin:'Admin',officer:'Yetkili',user:'Kullanıcı'};
const actions={received:['review','rejected'],review:['approved','rejected'],approved:['resolved']};

function MapView({polygon,points=[],line=[],onPick,label}) {
  const el=useRef();
  const map=useRef();
  const layers=useRef();
  const pick=useRef(onPick);
  pick.current=onPick;
  useEffect(()=>{
    const instance=L.map(el.current).setView([39,35],6);
    map.current=instance;
    layers.current=L.layerGroup().addTo(instance);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
      attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      referrerPolicy:'strict-origin-when-cross-origin',maxZoom:19
    }).addTo(instance);
    instance.on('click',e=>pick.current?.([e.latlng.lng,e.latlng.lat]));
    return ()=>instance.remove();
  },[]);
  useEffect(()=>{
    layers.current.clearLayers();
    if(polygon) L.geoJSON(polygon,{style:{color:'#0c7669'}}).addTo(layers.current);
    if(line.length) L.polyline([...line,...(line.length>2?[line[0]]:[])].map(([x,y])=>[y,x]),{color:'#b05b21'}).addTo(layers.current);
    for(const [x,y] of [...points,...line]) L.circleMarker([y,x],{radius:6,color:'#263d5b'}).addTo(layers.current);
  },[polygon,points,line]);
  useEffect(()=>{
    if(polygon) map.current.fitBounds(L.geoJSON(polygon).getBounds(),{maxZoom:14,padding:[16,16]});
  },[polygon]);
  return <div ref={el} className="map" aria-label={label} />;
}
function Coordinates({onPick}) {
  return <div className="fields">
    <label>Enlem<input type="number" step="any" min="-90" max="90" name="mapLat"/></label>
    <label>Boylam<input type="number" step="any" min="-180" max="180" name="mapLng"/></label>
    <button type="button" className="secondary" onClick={event=>{
      const form=event.target.closest('.fields');
      const lat=form.querySelector('[name=mapLat]');
      const lng=form.querySelector('[name=mapLng]');
      if(lat.value && lng.value && lat.checkValidity() && lng.checkValidity()) onPick([Number(lng.value),Number(lat.value)]);
    }}>Koordinatı kullan</button>
  </div>;
}
function App(){
  const [me,setMe]=useState(null);
  const [mode,setMode]=useState('login');
  const [challenge,setChallenge]=useState(null);
  const [polygon,setPolygon]=useState(null);
  const [position,setPosition]=useState(null);
  const [line,setLine]=useState([]);
  const [reports,setReports]=useState([]);
  const [accounts,setAccounts]=useState([]);
  const [audit,setAudit]=useState([]);
  const [offset,setOffset]=useState(0);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const listRequest=useRef(0);
  const refresh=useCallback(async()=>{
    const version=++listRequest.current;
    const rows=await api('/reports?offset='+offset);
    if(version===listRequest.current) setReports(rows);
  },[offset]);
  async function run(task){
    setError('');setNotice('');setBusy(true);
    try {await task();}catch(e){setError(e.message);}finally{setBusy(false);}
  }
  useEffect(()=>{
    function resetSession(){
      listRequest.current++;
      setMe(null);setChallenge(null);setReports([]);setAccounts([]);setAudit([]);setPosition(null);setLine([]);setOffset(0);
    }
    window.addEventListener('road-session-ended',resetSession);
    api('/me').then(setMe).catch(()=>{});
    api('/jurisdiction').then(setPolygon).catch(e=>setError(e.message));
    return ()=>window.removeEventListener('road-session-ended',resetSession);
  },[]);
  useEffect(()=>{
    if(!me) return;
    let active=true;
    function pollReports(){
      refresh().catch(e=>{if(active) setError(e.message);});
    }
    pollReports();
    const interval=setInterval(pollReports,12000);
    return ()=>{active=false;listRequest.current++;clearInterval(interval);};
  },[me,refresh]);
  return <><header><div className="wrap top"><div><span className="brand">Yol Hasarı</span><p>Bildirim ve Takip Sistemi</p></div>
    {me && <div className="identity"><span>{me.email} · {roles[me.role]}</span>
      <button className="secondary" onClick={()=>run(async()=>{await api('/logout','POST');csrf=undefined;setMe(null);setChallenge(null);setReports([]);setAccounts([]);setAudit([]);setPosition(null);setLine([]);setOffset(0);})}>Çıkış yap</button></div>}
    </div></header>
    <main className="wrap">
    {error && <p className="message error" role="alert">{error}</p>}
    {notice && <p className="message" role="status">{notice}</p>}
    {!me ? <section className="card auth"><h1>{mode==='reset'?'Şifre sıfırla':challenge?'E-posta doğrulaması':mode==='login'?'Giriş yap':'Kayıt ol'}</h1>
    {challenge && <p>{mode==='reset'?'E-posta adresiniz doğrulanmışsa gönderilen altı haneli kodu ve yeni şifrenizi girin.':'E-postanıza gelen altı haneli kodu beş dakika içinde girin.'}</p>}
    <form key={challenge?'otp':mode} onSubmit={e=>{
      e.preventDefault();const data=Object.fromEntries(new FormData(e.currentTarget));
      run(async()=>{
        if(mode==='reset') {
          if(!challenge) {
            setChallenge((await api('/password-reset/start','POST',data)).id);
          } else {
            if(data.password!==data.confirm) throw new Error('Yeni şifreler eşleşmiyor.');
            await api('/password-reset/finish','POST',{id:challenge,code:data.code,password:data.password});
            setChallenge(null);setMode('login');setNotice('Şifreniz değiştirildi. Yeni şifrenizle giriş yapın.');
          }
        }
        else if(challenge){csrf=(await api('/otp','POST',{id:challenge,code:data.code})).csrf;setMe(await api('/me'));setChallenge(null);}
        else {
          const result=await api('/'+mode,'POST',data);
          if(result.csrf) {
            csrf=result.csrf;
            setMe(await api('/me'));
          } else setChallenge(result.id);
        }
      });
    }}>
    {challenge ? <><label>Doğrulama kodu<input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required/></label>
      {mode==='reset' && <><label>Yeni şifre<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required/></label>
      <label>Yeni şifreyi tekrar girin<input name="confirm" type="password" autoComplete="new-password" minLength={12} maxLength={128} required/></label></>}</> : <>
      <label>E-posta<input name="email" type="email" autoComplete="username" required/></label>
      {mode!=='reset' && <label>Şifre<input name="password" type="password" autoComplete={mode==='login'?'current-password':'new-password'} minLength={mode==='login'?1:12} maxLength={128} required/></label>}</>}
    <button disabled={busy}>{mode==='reset'?(challenge?'Şifreyi değiştir':'Kod gönder'):challenge?'Kodu doğrula':'Devam et'}</button>
    </form>
    <div className="controls"><button className="secondary" disabled={busy} onClick={()=>{setError('');if(challenge)setChallenge(null);else setMode(mode==='login'?'register':'login');}}>
    {challenge?'Başa dön':mode==='login'?'Yeni hesap oluştur':'Giriş ekranına dön'}</button>
    {mode==='login' && !challenge && <button type="button" className="secondary" disabled={busy} onClick={()=>{setError('');setNotice('');setMode('reset');}}>Şifremi unuttum</button>}</div>
    {mode==='register' && <Policies registration/>}</section> : <>
    <div className="grid">
    <section className="card"><h1>Yeni bildirim</h1>
    <p>Hasarın konumunu haritada işaretleyin ve fotoğraf ekleyin.</p>
    <MapView polygon={polygon} points={position?[position]:[]} onPick={setPosition} label="Bildirim konumu"/>
    <Coordinates onPick={setPosition}/>
    {position && <p>Seçilen konum {position[1].toFixed(5)}, {position[0].toFixed(5)}</p>}
    <form onSubmit={e=>{
      e.preventDefault(); const form=e.currentTarget;const data=new FormData(form);
      run(async()=>{data.set('lng',position[0]);data.set('lat',position[1]);const result=await api('/reports','POST',data);form.reset();setPosition(null);setNotice('Bildirim alındı. Takip numarası '+result.id);if(offset===0) refresh().catch(()=>setError('Bildirim listesi yenilenemedi.'));else setOffset(0);});
    }}>
      <label>Hasar açıklaması<textarea name="description" minLength={5} maxLength={1000} required/></label>
      <label>Fotoğraf<input name="photo" type="file" accept="image/jpeg,image/png" required/><small>JPEG veya PNG, en çok 8 MiB. Konum ve çekim zamanı incelemede değerlendirilir.</small></label>
      <button disabled={busy || !position}>Bildirimi gönder</button>
    </form></section>
    {me.role==='admin' && <section className="card"><h2>Yetki alanı</h2><p>Poligonun köşelerini sırayla seçin.</p>
      <MapView polygon={polygon} line={line} onPick={p=>setLine(l=>[...l,p])} label="Yetki alanı"/>
      <Coordinates onPick={p=>setLine(l=>[...l,p])}/>
      <p>{line.length} köşe</p>
      <div className="controls">
        <button className="secondary" onClick={()=>setLine(l=>l.slice(0,-1))}>Son köşeyi kaldır</button>
        <button disabled={busy || line.length<3} onClick={()=>run(async()=>{await api('/jurisdiction','PUT',line);setPolygon(await api('/jurisdiction'));setLine([]);setNotice('Yetki alanı kaydedildi.');})}>Alanı kaydet</button>
      </div></section>}
    </div>
    <section className="card"><div className="controls spread"><h2>{me.role==='user'?'Bildirimlerim':'Bildirimler'}</h2><button className="secondary" onClick={()=>run(refresh)}>Yenile</button></div>
    {!reports.length && <p>Gösterilecek bildirim yok.</p>}
    {reports.map(row=><article key={row.id} className="record">
      <div className="controls spread"><strong>{row.description}</strong><span className="badge">{statuses[row.status]}</span></div>
      <p className="sub">{new Date(row.created).toLocaleString('tr-TR')} · {row.lat.toFixed(5)}, {row.lng.toFixed(5)} · {row.id}</p>
      <p>{row.scan==='pending'?'Fotoğraf tarama ve işleme sırasında.':row.reason}</p>
      {row.detections.length>0 && <ul>{row.detections.map((item,i)=><li key={i}>{item.type} · %{Math.round(item.confidence*100)} güven</li>)}</ul>}
      {row.downloadable && <a href={'/api/reports/'+row.id+'/photo'}>Fotoğrafı indir</a>}
      {me.role!=='user' && row.processed && actions[row.status] && <form className="fields" onSubmit={e=>{
        e.preventDefault();const data=Object.fromEntries(new FormData(e.currentTarget));
        run(async()=>{await api('/reports/'+row.id+'/status','PUT',data);await refresh();});
      }}><label>Yeni durum<select name="status">{actions[row.status].map(s=><option key={s} value={s}>{statuses[s]}</option>)}</select></label>
        <label>Gerekçe<input name="reason" maxLength={500}/></label><button disabled={busy}>Güncelle</button></form>}
    </article>)}
    <div className="controls"><button className="secondary" disabled={busy || !offset} onClick={()=>setOffset(offset-50)}>Önceki</button>
    <button className="secondary" disabled={busy || reports.length<50} onClick={()=>setOffset(offset+50)}>Sonraki</button></div>
    </section>
    {me.role==='admin' && <div className="grid">
      <section className="card"><h2>Kullanıcı yetkileri</h2><form className="fields" onSubmit={e=>{
        e.preventDefault();const email=new FormData(e.currentTarget).get('email');
        run(async()=>setAccounts(await api('/accounts'+(email?'?email='+encodeURIComponent(email):''))));
      }}><label>E-posta<input name="email" type="email"/></label><button disabled={busy}>Kullanıcıları getir</button></form>
      {accounts.map(a=><div key={a.id} className="record controls spread"><span>{a.email} · {roles[a.role]}{!a.verified && ' · Doğrulanmadı'}</span>
        {a.role!=='admin' && a.verified && <button className="secondary" disabled={busy} onClick={()=>run(async()=>{
          const role=a.role==='user'?'officer':'user';await api('/accounts/'+a.id+'/role','PUT',{role});
          setAccounts(all=>all.map(account=>account.id===a.id?{...account,role}:account));
        })}>{a.role==='user'?'Yetki ver':'Yetkiyi geri al'}</button>}</div>)}</section>
      <section className="card"><div className="controls spread"><h2>Denetim günlüğü</h2><button className="secondary" onClick={()=>run(async()=>setAudit(await api('/audit')))}>Son kayıtları getir</button></div>
      {audit.map(a=><div className="record" key={a.id}><strong>{a.action}</strong><p className="sub">{new Date(a.at).toLocaleString('tr-TR')} · {a.actor || 'Sistem'} · {a.subject}</p><code>{JSON.stringify(a.detail)}</code></div>)}</section>
    </div>}
    </>}
    <footer><Policies/></footer></main></>;
}
createRoot(document.getElementById('root')).render(<App/>);
