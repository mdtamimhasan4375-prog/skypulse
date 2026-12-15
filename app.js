/* SkyPulse Weather — shared application logic.
   Accounts, saved places, alert subscriptions and preferences live entirely
   in this browser (localStorage). Passwords are kept only as salted
   SHA-256 hashes and are never sent anywhere. */
(function(){
"use strict";
const $=(s,r)=> (r||document).querySelector(s);
const $$=(s,r)=> Array.from((r||document).querySelectorAll(s));
const store={
  get(k,d){try{const v=localStorage.getItem("skypulse_"+k);return v?JSON.parse(v):d}catch(e){return d}},
  set(k,v){localStorage.setItem("skypulse_"+k,JSON.stringify(v))}
};
const CITIES=window.SKY_CITIES||[];
const byId=id=>CITIES.find(c=>c.id===id)||CITIES[0];

/* ---------- theme & units ---------- */
function applyTheme(){document.documentElement.dataset.theme=store.get("theme","dark")}
applyTheme();
const unit=()=>store.get("unit","C");
function T(c){return unit()==="F"?Math.round(c*9/5+32):Math.round(c)}
function Tu(c){return T(c)+"°"+unit()}
function windKmh(k){return unit()==="F"?Math.round(k*0.621)+" mph":k+" km/h"}

/* ---------- toast ---------- */
let toastTimer;
function toast(msg){const t=$("#toast");if(!t)return;t.textContent=msg;t.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove("show"),3400)}
window.skyToast=toast;

/* ---------- auth ---------- */
async function hashPw(pw,salt){
  const buf=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(salt+"::"+pw));
  return Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,"0")).join("");
}
const users=()=>store.get("users",[]);
const session=()=>store.get("session",null);
const currentUser=()=>{const s=session();return s?users().find(u=>u.email===s):null};
function refreshAuthNav(){
  const u=currentUser(),box=$("#auth-nav");if(!box)return;
  box.innerHTML=u
    ? `<a href="dashboard.html">👋 ${u.name.split(" ")[0]}</a><a href="#" id="logout-link">Log out</a>`
    : `<a href="login.html">Log in</a><a href="signup.html">Sign up</a>`;
  const lo=$("#logout-link");
  if(lo)lo.addEventListener("click",e=>{e.preventDefault();store.set("session",null);toast("You have been logged out. See you soon!");setTimeout(()=>location.href="index.html",700)});
}
function fieldError(input,msg){const e=input.parentElement.querySelector(".err");if(e){e.textContent=msg;e.style.display=msg?"block":"none"}input.style.borderColor=msg?"#ef476f":"";return !msg}
const emailOk=v=>/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);

function initAuthForms(){
  const su=$("#signup-form");
  if(su)su.addEventListener("submit",async e=>{
    e.preventDefault();
    const name=$("#su-name"),email=$("#su-email"),pw=$("#su-pw"),pw2=$("#su-pw2"),home=$("#su-home");
    let ok=fieldError(name,name.value.trim().length>=2?"":"Please enter your full name.");
    ok=fieldError(email,emailOk(email.value.trim())?"":"Enter a valid email address.")&&ok;
    ok=fieldError(pw,pw.value.length>=8?"":"Password must be at least 8 characters.")&&ok;
    ok=fieldError(pw2,pw2.value===pw.value?"":"Passwords do not match.")&&ok;
    if(!ok)return;
    const list=users(),em=email.value.trim().toLowerCase();
    if(list.some(u=>u.email===em)){fieldError(email,"An account with this email already exists. Try logging in.");return}
    const salt=Math.random().toString(36).slice(2,12);
    list.push({name:name.value.trim(),email:em,salt,hash:await hashPw(pw.value,salt),home:home?home.value:"dhaka",joined:new Date().toISOString().slice(0,10)});
    store.set("users",list);store.set("session",em);
    toast("Welcome to SkyPulse, "+name.value.trim().split(" ")[0]+"! Your account is ready.");
    setTimeout(()=>location.href="dashboard.html",900);
  });
  const li=$("#login-form");
  if(li)li.addEventListener("submit",async e=>{
    e.preventDefault();
    const email=$("#li-email"),pw=$("#li-pw");
    let ok=fieldError(email,emailOk(email.value.trim())?"":"Enter a valid email address.");
    ok=fieldError(pw,pw.value?"":"Enter your password.")&&ok;
    if(!ok)return;
    const u=users().find(x=>x.email===email.value.trim().toLowerCase());
    if(!u){fieldError(email,"No account found for this email. Create one in a minute.");return}
    if(await hashPw(pw.value,u.salt)!==u.hash){fieldError(pw,"That password does not match this account.");return}
    store.set("session",u.email);
    toast("Welcome back, "+u.name.split(" ")[0]+"!");
    setTimeout(()=>location.href="dashboard.html",800);
  });
  const fp=$("#forgot-form");
  if(fp)fp.addEventListener("submit",async e=>{
    e.preventDefault();
    const email=$("#fp-email"),pw=$("#fp-pw"),pw2=$("#fp-pw2");
    let ok=fieldError(email,emailOk(email.value.trim())?"":"Enter a valid email address.");
    ok=fieldError(pw,pw.value.length>=8?"":"New password must be at least 8 characters.")&&ok;
    ok=fieldError(pw2,pw2.value===pw.value?"":"Passwords do not match.")&&ok;
    if(!ok)return;
    const list=users(),u=list.find(x=>x.email===email.value.trim().toLowerCase());
    if(!u){fieldError(email,"No account found for this email.");return}
    u.salt=Math.random().toString(36).slice(2,12);
    u.hash=await hashPw(pw.value,u.salt);
    store.set("users",list);
    toast("Password updated. Log in with your new password.");
    setTimeout(()=>location.href="login.html",1000);
  });
  const homeSel=$("#su-home");
  if(homeSel)homeSel.innerHTML=CITIES.map(c=>`<option value="${c.id}">${c.name}, ${c.country}</option>`).join("");
}

/* ---------- saved places ---------- */
const saved=()=>store.get("saved",["dhaka","chattogram","coxsbazar"]);
function toggleSaved(id){
  let s=saved();const c=byId(id);
  if(s.includes(id)){s=s.filter(x=>x!==id);toast(c.name+" removed from your saved places.")}
  else{s.push(id);toast(c.name+" saved — find it on your dashboard.")}
  store.set("saved",s);return s.includes(id);
}

/* ---------- deterministic forecast model ---------- */
function seeded(seed){let x=seed;return()=>{x=(x*9301+49297)%233280;return x/233280}}
function citySeed(c){return c.id.split("").reduce((a,ch)=>a+ch.charCodeAt(0)*7,13)}
const COND_POOL=[["Sunny","☀️"],["Partly cloudy","⛅"],["Scattered clouds","🌤️"],["Light rain","🌧️"],["Overcast","☁️"],["Sunny spells","🌤️"],["Morning fog","🌫️"],["Thundery showers","⛈️"]];
function hourlyFor(c){
  const rnd=seeded(citySeed(c)+new Date().getDate());
  const now=new Date().getHours(),out=[];
  for(let i=0;i<24;i++){
    const h=(now+i)%24;
    const curve=Math.sin((h-9)/24*Math.PI*2)*((c.high-c.low)/2);
    const t=Math.round((c.high+c.low)/2+curve+(rnd()*2-1));
    const rain=Math.max(0,Math.min(95,Math.round(c.rain+(rnd()*36-18))));
    const cond=rain>55?["Rain","🌧️"]:rain>30?["Showers","🌦️"]:h>=19||h<6?["Clear night","🌙"]:COND_POOL[Math.floor(rnd()*4)];
    out.push({h,t,rain,icon:cond[1],label:i===0?"Now":String(h).padStart(2,"0")+":00"});
  }
  return out;
}
function dailyFor(c,days){
  const rnd=seeded(citySeed(c)*3+new Date().getDate());
  const names=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"],out=[];
  for(let i=0;i<(days||10);i++){
    const d=new Date();d.setDate(d.getDate()+i);
    const drift=Math.round(rnd()*6-3);
    const hi=c.high+drift,lo=c.low+Math.round(rnd()*4-2);
    const rain=Math.max(0,Math.min(95,Math.round(c.rain+(rnd()*50-25))));
    const cond=i===0?[c.cond,c.icon]:rain>55?["Rain","🌧️"]:rain>32?["Showers","🌦️"]:COND_POOL[Math.floor(rnd()*COND_POOL.length)];
    out.push({date:d,day:i===0?"Today":names[d.getDay()],hi,lo,rain,cond:cond[0],icon:cond[1],
      wind:Math.max(4,Math.round(c.wind+(rnd()*14-7))),humidity:Math.max(20,Math.min(98,Math.round(c.humidity+(rnd()*18-9)))),
      uv:Math.max(0,Math.min(12,Math.round(c.uv+(rnd()*3-1.5))))});
  }
  return out;
}
function aqiLabel(a){return a<=50?["Good","#2ec4b6"]:a<=100?["Moderate","#ffd166"]:a<=150?["Unhealthy for sensitive groups","#fb8500"]:a<=200?["Unhealthy","#ef476f"]:a<=300?["Very unhealthy","#9d4edd"]:["Severe","#7b2cbf"]}
function uvLabel(u){return u<=2?"Low":u<=5?"Moderate":u<=7?"High":u<=10?"Very high":"Extreme"}

/* ---------- charts ---------- */
function lineChart(canvas,points,opts){
  if(!canvas)return;
  const dpr=window.devicePixelRatio||1,W=canvas.clientWidth,H=canvas.clientHeight;
  canvas.width=W*dpr;canvas.height=H*dpr;
  const ctx=canvas.getContext("2d");ctx.scale(dpr,dpr);
  const vals=points.map(p=>p.v),min=Math.min(...vals)-2,max=Math.max(...vals)+2;
  const pad={l:8,r:8,t:26,b:28},iw=W-pad.l-pad.r,ih=H-pad.t-pad.b;
  const X=i=>pad.l+iw*i/(points.length-1),Y=v=>pad.t+ih*(1-(v-min)/(max-min));
  const dark=document.documentElement.dataset.theme!=="light";
  ctx.strokeStyle=dark?"rgba(255,255,255,.14)":"rgba(16,52,96,.14)";ctx.lineWidth=1;
  for(let g=0;g<4;g++){const y=pad.t+ih*g/3;ctx.beginPath();ctx.moveTo(pad.l,y);ctx.lineTo(W-pad.r,y);ctx.stroke()}
  const grad=ctx.createLinearGradient(0,pad.t,0,H-pad.b);
  grad.addColorStop(0,opts.fill||"rgba(255,183,3,.45)");grad.addColorStop(1,"rgba(255,183,3,0)");
  ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(X(i),Y(p.v)):ctx.moveTo(X(i),Y(p.v)));
  ctx.lineTo(X(points.length-1),H-pad.b);ctx.lineTo(X(0),H-pad.b);ctx.closePath();ctx.fillStyle=grad;ctx.fill();
  ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(X(i),Y(p.v)):ctx.moveTo(X(i),Y(p.v)));
  ctx.strokeStyle=opts.stroke||"#ffb703";ctx.lineWidth=2.6;ctx.lineJoin="round";ctx.stroke();
  ctx.font="700 11px 'Segoe UI',sans-serif";ctx.textAlign="center";
  points.forEach((p,i)=>{
    ctx.fillStyle=opts.stroke||"#ffb703";ctx.beginPath();ctx.arc(X(i),Y(p.v),3.4,0,7);ctx.fill();
    if(i%Math.ceil(points.length/12)===0||i===points.length-1){
      ctx.fillStyle=dark?"#f2f7ff":"#10243f";ctx.fillText(p.top,X(i),Y(p.v)-10);
      ctx.fillStyle=dark?"#b9cbe4":"#4a6484";ctx.fillText(p.label,X(i),H-8);
    }
  });
}

/* ---------- home ---------- */
let selectedId=store.get("lastCity",(currentUser()||{}).home||"dhaka");
function renderNow(c){
  const box=$("#now-card");if(!box)return;
  const isSaved=saved().includes(c.id);
  box.innerHTML=`
    <img class="bg" src="${c.img}" alt="${c.name} sky">
    <div class="veil"></div>
    <button class="fav-btn ${isSaved?"on":""}" id="fav-btn">${isSaved?"★ Saved":"☆ Save place"}</button>
    <div class="now-inner">
      <div class="place">${c.icon} ${c.name}, ${c.country}</div>
      <div class="when">Updated ${new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})} local time · ${c.lat.toFixed(2)}°, ${c.lon.toFixed(2)}°</div>
      <div class="big-temp">${T(c.temp)}°<span style="font-size:.38em;vertical-align:top">${unit()}</span></div>
      <div style="font-size:1.25rem;font-weight:700">${c.cond}</div>
      <div class="now-meta">
        <span class="pill">Feels like ${Tu(c.feels)}</span>
        <span class="pill">H ${Tu(c.high)} · L ${Tu(c.low)}</span>
        <span class="pill">💧 ${c.rain}% rain</span>
        <span class="pill">🌬️ ${windKmh(c.wind)} ${c.windDir}</span>
        <span class="pill">🌅 ${c.sunrise} · 🌇 ${c.sunset}</span>
      </div>
    </div>`;
  $("#fav-btn").addEventListener("click",()=>{toggleSaved(c.id);renderNow(c)});
}
function renderHourly(c){
  const strip=$("#hourly-strip");if(!strip)return;
  const hrs=hourlyFor(c);
  strip.innerHTML=hrs.map(h=>`<div class="hour"><div class="h">${h.label}</div><div class="ic">${h.icon}</div><div class="t">${Tu(h.t)}</div><div class="r">💧 ${h.rain}%</div></div>`).join("");
  lineChart($("#hourly-chart"),hrs.map(h=>({v:T(h.t),top:T(h.t)+"°",label:h.label})),{});
}
function renderDaily(c,el,days){
  const box=$(el);if(!box)return;
  const d=dailyFor(c,days||10);
  const lo=Math.min(...d.map(x=>x.lo)),hi=Math.max(...d.map(x=>x.hi)),span=Math.max(1,hi-lo);
  box.innerHTML=d.map(x=>`
    <div class="day-row">
      <div><strong>${x.day}</strong><div class="muted" style="font-size:.82rem">${x.date.toLocaleDateString([],{day:"numeric",month:"short"})}</div></div>
      <div style="font-size:1.45rem" title="${x.cond}">${x.icon}</div>
      <div><div class="muted" style="font-size:.86rem;margin-bottom:5px">${x.cond} · 💧 ${x.rain}%</div>
      <div class="range"><i style="left:${(x.lo-lo)/span*100}%;width:${(x.hi-x.lo)/span*100}%"></i></div></div>
      <div class="day-temps"><span class="lo">${Tu(x.lo)}</span> — ${Tu(x.hi)}</div>
    </div>`).join("");
}
function renderMetrics(c){
  const box=$("#metrics");if(!box)return;
  const aqi=aqiLabel(c.aqi);
  const dirs={N:0,NE:45,E:90,SE:135,S:180,SW:225,W:270,NW:315};
  box.innerHTML=`
    <div class="card metric"><div class="label">💨 Wind</div>
      <div class="compass"><span style="top:3px;left:50%;transform:translateX(-50%)">N</span><span style="bottom:3px;left:50%;transform:translateX(-50%)">S</span><span style="left:5px;top:50%;transform:translateY(-50%)">W</span><span style="right:5px;top:50%;transform:translateY(-50%)">E</span>
      <div class="needle" style="transform:translate(-50%,-100%) rotate(${dirs[c.windDir]||0}deg)"></div></div>
      <div class="value" style="text-align:center">${windKmh(c.wind)}</div><div class="sub" style="text-align:center">from the ${c.windDir} · gusts ${windKmh(Math.round(c.wind*1.6))}</div></div>
    <div class="card metric"><div class="label">💧 Humidity</div><div class="value">${c.humidity}%</div>
      <div class="sub">Dew point ${Tu(c.temp-Math.round((100-c.humidity)/5))} · ${c.humidity>75?"muggy":c.humidity>55?"comfortable":"dry air"}</div>
      <div class="meter"><i style="width:${c.humidity}%"></i></div></div>
    <div class="card metric"><div class="label">☀️ UV index</div><div class="value">${c.uv}</div>
      <div class="sub">${uvLabel(c.uv)} — ${c.uv>=6?"use SPF 30+ and seek midday shade":c.uv>=3?"sunscreen advised for long spells outside":"no protection needed"}</div>
      <div class="meter"><i style="width:${c.uv/12*100}%"></i></div></div>
    <div class="card metric"><div class="label">🌫️ Air quality</div><div class="value" style="color:${aqi[1]}">${c.aqi}</div>
      <div class="sub">${aqi[0]} (US AQI)${c.aqi>150?" — limit outdoor exertion":""}</div>
      <div class="meter"><i style="width:${Math.min(100,c.aqi/3.2)}%"></i></div></div>
    <div class="card metric"><div class="label">🧭 Pressure</div><div class="value">${c.pressure}<span style="font-size:.5em"> hPa</span></div>
      <div class="sub">${c.pressure>=1018?"High — settled, fair weather":c.pressure>=1010?"Steady conditions":"Low — unsettled, rain likely"}</div></div>
    <div class="card metric"><div class="label">🌅 Sun path</div><div class="value" style="font-size:1.45rem">${c.sunrise} → ${c.sunset}</div>
      <div class="sub">Golden hour from ${c.sunset.replace(/(\d+):(\d+)/,(m,h,mi)=>String(+h-1).padStart(2,"0")+":"+mi)} · moon: waxing gibbous, 78% lit</div></div>`;
}
function selectCity(id,announce){
  selectedId=id;store.set("lastCity",id);
  const c=byId(id);
  renderNow(c);renderHourly(c);renderDaily(c,"#daily-list",10);renderMetrics(c);
  $$("#quick-chips .chip").forEach(ch=>ch.classList.toggle("on",ch.dataset.city===id));
  const fc=$("#forecast-city");if(fc&&fc.value!==id){fc.value=id;renderForecast()}
  if(announce)toast("Showing weather for "+c.name+", "+c.country+".");
}
function initSearch(){
  const input=$("#city-search"),box=$("#suggest");if(!input)return;
  const show=list=>{
    if(!list.length){box.innerHTML=`<button type="button">No places match — try “Dhaka” or “London”.</button>`}
    else box.innerHTML=list.slice(0,7).map(c=>`<button type="button" data-city="${c.id}"><span>${c.icon} <strong>${c.name}</strong>, ${c.country}</span><span>${Tu(c.temp)} · ${c.cond}</span></button>`).join("");
    box.style.display="block";
    $$("button[data-city]",box).forEach(b=>b.addEventListener("click",()=>{selectCity(b.dataset.city,true);box.style.display="none";input.value="";$("#now-card").scrollIntoView({behavior:"smooth",block:"center"})}));
  };
  input.addEventListener("input",()=>{
    const q=input.value.trim().toLowerCase();
    if(q.length<1){box.style.display="none";return}
    show(CITIES.filter(c=>(c.name+" "+c.country).toLowerCase().includes(q)));
  });
  input.addEventListener("keydown",e=>{
    if(e.key==="Enter"){const q=input.value.trim().toLowerCase();const hit=CITIES.find(c=>c.name.toLowerCase().includes(q));if(hit){selectCity(hit.id,true);box.style.display="none";input.value=""}else toast("We could not find that place. Try a city from the list below.")}
  });
  document.addEventListener("click",e=>{if(!e.target.closest(".searchbar"))box.style.display="none"});
  const chips=$("#quick-chips");
  if(chips){
    chips.innerHTML=["dhaka","chattogram","sylhet","coxsbazar","kolkata","dubai","london","singapore"].map(id=>{const c=byId(id);return `<button class="chip" data-city="${id}">${c.icon} ${c.name} ${Tu(c.temp)}</button>`}).join("");
    $$(".chip",chips).forEach(ch=>ch.addEventListener("click",()=>selectCity(ch.dataset.city,true)));
  }
}

/* ---------- cities page ---------- */
function initCities(){
  const grid=$("#city-grid");if(!grid)return;
  const q=$("#city-q"),region=$("#city-region"),sort=$("#city-sort");
  region.innerHTML=`<option value="">All regions</option>`+[...new Set(CITIES.map(c=>c.region))].map(r=>`<option>${r}</option>`).join("");
  function draw(){
    let list=CITIES.filter(c=>(c.name+" "+c.country+" "+c.cond).toLowerCase().includes(q.value.trim().toLowerCase()));
    if(region.value)list=list.filter(c=>c.region===region.value);
    const s=sort.value;
    list.sort((a,b)=>s==="warm"?b.temp-a.temp:s==="cool"?a.temp-b.temp:s==="aqi"?a.aqi-b.aqi:s==="rain"?b.rain-a.rain:a.name.localeCompare(b.name));
    $("#city-count").textContent=list.length+" of "+CITIES.length+" places";
    grid.innerHTML=list.length?list.map(c=>{const aqi=aqiLabel(c.aqi);return `
      <article class="card city-card" data-city="${c.id}" tabindex="0" role="button" aria-label="Weather in ${c.name}">
        <div class="ph"><img src="${c.img}" alt="${c.name} sky"><div class="ct">${c.name}</div></div>
        <div class="body">
          <div class="row"><span class="muted">${c.country} · ${c.region}</span><span style="font-size:1.5rem">${c.icon}</span></div>
          <div class="row"><span class="temp">${Tu(c.temp)}</span><span class="muted">H ${Tu(c.high)} · L ${Tu(c.low)}</span></div>
          <div>${c.cond}</div>
          <div class="muted" style="font-size:.9rem;margin-top:6px">💧 ${c.rain}% rain · 🌬️ ${windKmh(c.wind)} · AQI <strong style="color:${aqi[1]}">${c.aqi}</strong></div>
          <div class="row" style="margin-top:12px"><span class="muted" style="font-size:.88rem">Feels ${Tu(c.feels)}</span>
          <button class="btn small ghost" data-save="${c.id}">${saved().includes(c.id)?"★ Saved":"☆ Save"}</button></div>
        </div>
      </article>`}).join("")
      :`<div class="card" style="grid-column:1/-1;text-align:center;padding:44px"><h3>No places match that search</h3><p class="muted">Try a different spelling, or clear the region filter.</p><br><button class="btn small" id="clear-filters">Clear search & filters</button></div>`;
    $$(".city-card",grid).forEach(card=>{
      const open=()=>{store.set("lastCity",card.dataset.city);location.href="index.html#now"};
      card.addEventListener("click",e=>{if(!e.target.closest("[data-save]"))open()});
      card.addEventListener("keydown",e=>{if(e.key==="Enter")open()});
    });
    $$("[data-save]",grid).forEach(b=>b.addEventListener("click",()=>{toggleSaved(b.dataset.save);draw()}));
    const cf=$("#clear-filters");if(cf)cf.addEventListener("click",()=>{q.value="";region.value="";draw()});
  }
  [q,region,sort].forEach(el=>el.addEventListener("input",draw));
  draw();
}

/* ---------- forecast page ---------- */
function renderForecast(){
  const sel=$("#forecast-city");if(!sel)return;
  const c=byId(sel.value),days=dailyFor(c,14);
  $("#forecast-title").textContent=c.icon+" "+c.name+", "+c.country+" — 14-day outlook";
  $("#forecast-sub").textContent="Now "+Tu(c.temp)+" and "+c.cond.toLowerCase()+". Warmest day ahead: "+days.reduce((a,b)=>b.hi>a.hi?b:a).day+" at "+Tu(Math.max(...days.map(d=>d.hi)))+". Rainiest: "+days.reduce((a,b)=>b.rain>a.rain?b:a).day+" ("+Math.max(...days.map(d=>d.rain))+"% chance).";
  const mode=store.get("fcMode","temp");
  $$("#fc-mode .chip").forEach(ch=>ch.classList.toggle("on",ch.dataset.mode===mode));
  if(mode==="rain")lineChart($("#forecast-chart"),days.map(d=>({v:d.rain,top:d.rain+"%",label:d.day.slice(0,3)})),{stroke:"#4cc9f0",fill:"rgba(76,201,240,.4)"});
  else lineChart($("#forecast-chart"),days.map(d=>({v:T(d.hi),top:T(d.hi)+"°",label:d.day.slice(0,3)})),{});
  $("#forecast-table").innerHTML=days.map((d,i)=>`
    <tr class="clickable" data-i="${i}"><td><strong>${d.day}</strong><br><span class="muted">${d.date.toLocaleDateString([],{day:"numeric",month:"long"})}</span></td>
    <td style="font-size:1.4rem">${d.icon}</td><td>${d.cond}</td>
    <td><strong>${Tu(d.hi)}</strong> / <span class="muted">${Tu(d.lo)}</span></td>
    <td>💧 ${d.rain}%</td><td>🌬️ ${windKmh(d.wind)}</td><td>UV ${d.uv} ${uvLabel(d.uv)}</td></tr>
    <tr class="detail-row" id="fd-${i}" style="display:none"><td colspan="7">Humidity around ${d.humidity}% · Sunrise ${c.sunrise}, sunset ${c.sunset} · ${d.rain>50?"Carry an umbrella and allow extra travel time.":d.uv>=7?"Strong sun — plan shade breaks and sunscreen.":d.hi>=32?"Heat builds by early afternoon — hydrate and avoid midday exertion.":"A comfortable day for outdoor plans."} Click again to close.</td></tr>`).join("");
  $$("#forecast-table tr.clickable").forEach(tr=>tr.addEventListener("click",()=>{
    const row=$("#fd-"+tr.dataset.i);row.style.display=row.style.display==="none"?"table-row":"none";
  }));
}
function initForecast(){
  const sel=$("#forecast-city");if(!sel)return;
  sel.innerHTML=CITIES.map(c=>`<option value="${c.id}">${c.name}, ${c.country}</option>`).join("");
  sel.value=selectedId;
  sel.addEventListener("change",()=>{selectedId=sel.value;store.set("lastCity",sel.value);renderForecast()});
  $$("#fc-mode .chip").forEach(ch=>ch.addEventListener("click",()=>{store.set("fcMode",ch.dataset.mode);renderForecast()}));
  renderForecast();
}

/* ---------- maps page ---------- */
function initMaps(){
  const canvas=$("#radar");if(!canvas)return;
  const ctx=canvas.getContext("2d");
  let layer="rain",playing=true,frame=0,hover=null;
  const W=1100,H=480;canvas.width=W;canvas.height=H;
  const px=c=>({x:(c.lon+90)/260*W+40,y:(62-c.lat)/95*H+10});
  const blobs=Array.from({length:26},(_,i)=>({x:(i*173)%W,y:(i*97)%H,r:60+(i*37)%120,sp:.25+(i%5)*.12,ph:i}));
  function draw(){
    frame+=playing?1:0;
    const g=ctx.createLinearGradient(0,0,0,H);g.addColorStop(0,"#0d2f57");g.addColorStop(1,"#081c38");
    ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
    ctx.strokeStyle="rgba(255,255,255,.09)";ctx.lineWidth=1;
    for(let x=0;x<W;x+=92){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,H);ctx.stroke()}
    for(let y=0;y<H;y+=80){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(W,y);ctx.stroke()}
    blobs.forEach(b=>{
      const x=(b.x+frame*b.sp)%(W+240)-120,y=b.y+Math.sin(frame/40+b.ph)*14;
      const rg=ctx.createRadialGradient(x,y,4,x,y,b.r);
      if(layer==="rain"){rg.addColorStop(0,"rgba(46,196,182,.75)");rg.addColorStop(.55,"rgba(255,183,3,.5)");rg.addColorStop(1,"rgba(239,71,111,0)")}
      else if(layer==="cloud"){rg.addColorStop(0,"rgba(255,255,255,.8)");rg.addColorStop(1,"rgba(255,255,255,0)")}
      else if(layer==="temp"){rg.addColorStop(0,"rgba(251,133,0,.7)");rg.addColorStop(1,"rgba(76,201,240,0)")}
      else{rg.addColorStop(0,"rgba(76,201,240,.65)");rg.addColorStop(1,"rgba(76,201,240,0)")}
      ctx.fillStyle=rg;ctx.beginPath();ctx.arc(x,y,b.r,0,7);ctx.fill();
      if(layer==="wind"){ctx.strokeStyle="rgba(255,255,255,.55)";ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(x-26,y);ctx.quadraticCurveTo(x,y-16,x+30,y-4);ctx.stroke();
        ctx.beginPath();ctx.moveTo(x+30,y-4);ctx.lineTo(x+18,y-12);ctx.moveTo(x+30,y-4);ctx.lineTo(x+20,y+6);ctx.stroke()}
    });
    ctx.font="700 13px 'Segoe UI',sans-serif";ctx.textAlign="left";
    CITIES.forEach(c=>{
      const p=px(c);if(p.x<0||p.x>W||p.y<0||p.y>H)return;
      ctx.fillStyle="#ffb703";ctx.beginPath();ctx.arc(p.x,p.y,hover===c.id?7:4.5,0,7);ctx.fill();
      ctx.strokeStyle="rgba(0,0,0,.5)";ctx.stroke();
      if(hover===c.id||["dhaka","london","singapore","dubai","sydney"].includes(c.id)){
        ctx.fillStyle="rgba(4,18,40,.85)";const label=c.name+" "+Tu(c.temp);
        ctx.fillRect(p.x+9,p.y-22,ctx.measureText(label).width+14,22);
        ctx.fillStyle="#fff";ctx.fillText(label,p.x+16,p.y-7);
      }
    });
    ctx.fillStyle="rgba(255,255,255,.85)";ctx.font="600 13px 'Segoe UI',sans-serif";
    ctx.fillText({rain:"Precipitation radar — last 2 hours, looping",cloud:"Cloud cover — satellite infrared",temp:"Surface temperature",wind:"Wind flow — 10 m above ground"}[layer],18,28);
    if(playing)requestAnimationFrame(draw);
  }
  draw();
  $$("#layer-chips .chip").forEach(ch=>ch.addEventListener("click",()=>{
    layer=ch.dataset.layer;$$("#layer-chips .chip").forEach(x=>x.classList.toggle("on",x===ch));
    $("#map-note").textContent={rain:"Green is light rain, yellow moderate, red the heaviest cells. Tap a city dot for its current conditions.",cloud:"Bright white areas are thick, high cloud; grey wisps are thin cirrus.",temp:"Orange zones are the warmest air masses; blue pockets mark cooler air behind fronts.",wind:"Arrows follow the prevailing flow — longer streaks mean stronger winds."}[layer];
    if(!playing)draw();
  }));
  const playBtn=$("#radar-play");
  playBtn.addEventListener("click",()=>{playing=!playing;playBtn.textContent=playing?"⏸ Pause loop":"▶ Play loop";if(playing)draw()});
  function pick(e){
    const r=canvas.getBoundingClientRect();
    const mx=(e.clientX-r.left)/r.width*W,my=(e.clientY-r.top)/r.height*H;
    let best=null,bd=1e9;
    CITIES.forEach(c=>{const p=px(c),d=Math.hypot(p.x-mx,p.y-my);if(d<bd){bd=d;best=c}});
    return bd<46?best:null;
  }
  canvas.addEventListener("mousemove",e=>{const c=pick(e);hover=c?c.id:null;canvas.style.cursor=c?"pointer":"default";if(!playing)draw()});
  canvas.addEventListener("click",e=>{
    const c=pick(e);if(!c)return;
    $("#map-city").innerHTML=`<h3>${c.icon} ${c.name}, ${c.country}</h3><p style="font-size:2rem;font-weight:800">${Tu(c.temp)} <span class="muted" style="font-size:1rem">feels ${Tu(c.feels)}</span></p>
      <p>${c.cond} · H ${Tu(c.high)} / L ${Tu(c.low)} · 💧 ${c.rain}% rain · 🌬️ ${windKmh(c.wind)} ${c.windDir} · AQI ${c.aqi}</p>
      <p style="margin-top:14px"><button class="btn small" id="map-open">Full forecast for ${c.name}</button>
      <button class="btn small ghost" id="map-save">${saved().includes(c.id)?"★ Saved":"☆ Save place"}</button></p>`;
    $("#map-open").addEventListener("click",()=>{store.set("lastCity",c.id);location.href="forecast.html"});
    $("#map-save").addEventListener("click",ev=>{ev.target.textContent=toggleSaved(c.id)?"★ Saved":"☆ Save place"});
  });
}

/* ---------- alerts page ---------- */
function initAlerts(){
  const list=$("#alert-list");if(!list)return;
  const filter=$("#alert-filter");
  function draw(){
    const items=(window.SKY_ALERTS||[]).filter(a=>!filter.value||a.level===filter.value);
    list.innerHTML=items.length?items.map(a=>`
      <article class="card alert ${a.level}" style="margin-bottom:16px">
        <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap">
          <span class="badge ${a.level}">${a.level==="warning"?"⚠ Warning":a.level==="watch"?"👁 Watch":"ℹ Advisory"}</span>
          <span class="muted" style="font-size:.88rem">Issued ${a.issued} · until ${a.until}</span></div>
        <h3 style="margin-top:10px">${a.icon} ${a.title}</h3><p class="muted">${a.body}</p>
        <p style="margin-top:12px"><button class="btn small ghost" data-alert-city="${a.city}">Weather in ${a.city}</button></p>
      </article>`).join("")
      :`<div class="card" style="text-align:center;padding:40px"><h3>Nothing at this level right now</h3><p class="muted">That is good news. Check another level, or subscribe below and we will tell you the moment it changes.</p></div>`;
    $$("[data-alert-city]",list).forEach(b=>b.addEventListener("click",()=>{
      const c=CITIES.find(x=>x.name===b.dataset.alertCity);
      if(c){store.set("lastCity",c.id);location.href="index.html#now"}
    }));
  }
  filter.addEventListener("input",draw);draw();
  const citySel=$("#sub-city");
  citySel.innerHTML=CITIES.map(c=>`<option value="${c.id}">${c.name}, ${c.country}</option>`).join("");
  renderSubs();
  $("#subscribe-form").addEventListener("submit",e=>{
    e.preventDefault();
    const email=$("#sub-email");
    if(!fieldError(email,emailOk(email.value.trim())?"":"Enter a valid email address for alert delivery."))return;
    const types=$$("input[name=sub-type]:checked").map(x=>x.value);
    if(!types.length){toast("Choose at least one alert type so we know what to send you.");return}
    const subs=store.get("subs",[]),city=byId(citySel.value);
    if(subs.some(s=>s.email===email.value.trim().toLowerCase()&&s.city===city.id)){toast("You already receive alerts for "+city.name+" at that email.");return}
    subs.push({email:email.value.trim().toLowerCase(),city:city.id,types,when:new Date().toLocaleDateString()});
    store.set("subs",subs);renderSubs();
    toast("Subscribed — "+types.join(", ").toLowerCase()+" alerts for "+city.name+" will go to "+email.value.trim()+".");
    e.target.reset();
  });
}
function renderSubs(){
  const box=$("#my-subs");if(!box)return;
  const subs=store.get("subs",[]);
  box.innerHTML=subs.length?subs.map((s,i)=>`
    <div class="switch-row"><div><strong>${byId(s.city).name}</strong> — ${s.types.join(", ")}<div class="muted" style="font-size:.88rem">${s.email} · since ${s.when}</div></div>
    <button class="btn small ghost" data-unsub="${i}">Unsubscribe</button></div>`).join("")
    :`<p class="muted">No alert subscriptions yet on this device. Add your first one with the form — it takes ten seconds.</p>`;
  $$("[data-unsub]",box).forEach(b=>b.addEventListener("click",()=>{
    const subs=store.get("subs",[]);const gone=subs.splice(+b.dataset.unsub,1)[0];
    store.set("subs",subs);renderSubs();toast("Unsubscribed from "+byId(gone.city).name+" alerts.");
  }));
}

/* ---------- dashboard ---------- */
function initDashboard(){
  const box=$("#dash");if(!box)return;
  const u=currentUser();
  if(!u){box.innerHTML=`<div class="card" style="text-align:center;padding:52px 26px"><div style="font-size:3rem">🔐</div>
    <h2>Your SkyPulse dashboard is waiting</h2><p class="muted" style="max-width:440px;margin:10px auto 22px">Log in to see your saved places, alert subscriptions and personalised morning briefing.</p>
    <a class="btn" href="login.html">Log in</a> <a class="btn ghost" href="signup.html">Create free account</a></div>`;return}
  const prefs=store.get("prefs",{briefing:true,severe:true,rain:true,aqi:false});
  const home=byId(u.home||"dhaka");
  box.innerHTML=`
    <div class="sec-head"><div><h2>👋 ${u.name}</h2><p class="muted">${u.email} · member since ${u.joined} · home: ${home.name}</p></div>
    <a class="btn ghost" href="cities.html">＋ Add places</a></div>
    <div class="card" style="margin-bottom:18px"><h3>☀️ Your morning briefing — ${home.name}</h3>
      <p>${home.icon} <strong>${Tu(home.temp)}</strong> and ${home.cond.toLowerCase()}, rising to ${Tu(home.high)} this afternoon.
      ${home.rain>40?"Rain is likely — take an umbrella.":home.uv>=7?"Strong sun later — sunscreen advised.":home.aqi>150?"Air quality is poor — consider a mask outdoors.":"A pleasant day to be outside."}
      Sunset at ${home.sunset}.</p>
      <p style="margin-top:12px"><button class="btn small" id="dash-open-home">Open full forecast</button></p></div>
    <h3 style="margin:8px 0 14px">📍 Saved places</h3>
    <div class="city-grid" id="dash-saved"></div>
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));margin-top:22px">
      <div class="card"><h3>🔔 Notification preferences</h3>
        ${[["briefing","Daily morning briefing","Your home forecast at 7:00 every day"],["severe","Severe weather warnings","Storms, flooding and dangerous heat"],["rain","Rain starting soon","A nudge 45 minutes before rain at home"],["aqi","Air quality alerts","When AQI crosses 150 near you"]].map(([k,t,d])=>`
        <div class="switch-row"><div><strong>${t}</strong><div class="muted" style="font-size:.88rem">${d}</div></div>
        <label class="switch"><input type="checkbox" data-pref="${k}" ${prefs[k]?"checked":""}><i></i></label></div>`).join("")}
      </div>
      <div class="card"><h3>⚙️ Account settings</h3>
        <form id="settings-form">
          <div class="field"><label for="set-name">Full name</label><input id="set-name" value="${u.name}"><div class="err"></div></div>
          <div class="field"><label for="set-home">Home city</label><select id="set-home">${CITIES.map(c=>`<option value="${c.id}" ${c.id===u.home?"selected":""}>${c.name}, ${c.country}</option>`).join("")}</select></div>
          <div class="field"><label for="set-unit">Temperature unit</label><select id="set-unit"><option value="C" ${unit()==="C"?"selected":""}>Celsius (°C)</option><option value="F" ${unit()==="F"?"selected":""}>Fahrenheit (°F)</option></select></div>
          <button class="btn" type="submit">Save settings</button>
        </form>
        <div id="dash-subs" style="margin-top:20px"><h3>📬 Alert subscriptions</h3><div id="my-subs"></div>
        <p style="margin-top:10px"><a class="btn small ghost" href="alerts.html">Manage on alerts page</a></p></div>
      </div>
    </div>`;
  const grid=$("#dash-saved");
  function drawSaved(){
    const s=saved();
    grid.innerHTML=s.length?s.map(id=>{const c=byId(id);return `
      <article class="card city-card" data-city="${c.id}"><div class="ph"><img src="${c.img}" alt="${c.name} sky"><div class="ct">${c.name}</div></div>
      <div class="body"><div class="row"><span class="temp">${Tu(c.temp)}</span><span style="font-size:1.5rem">${c.icon}</span></div>
      <div>${c.cond}</div><div class="muted" style="font-size:.9rem">H ${Tu(c.high)} · L ${Tu(c.low)} · 💧 ${c.rain}%</div>
      <div class="row" style="margin-top:12px"><button class="btn small" data-view="${c.id}">View</button>
      <button class="btn small ghost" data-remove="${c.id}">Remove</button></div></div></article>`}).join("")
      :`<div class="card" style="grid-column:1/-1;text-align:center;padding:38px"><h3>No saved places yet</h3><p class="muted">Save the places you check most and they will live here.</p><br><a class="btn small" href="cities.html">Browse places</a></div>`;
    $$("[data-view]",grid).forEach(b=>b.addEventListener("click",()=>{store.set("lastCity",b.dataset.view);location.href="index.html#now"}));
    $$("[data-remove]",grid).forEach(b=>b.addEventListener("click",()=>{toggleSaved(b.dataset.remove);drawSaved()}));
  }
  drawSaved();renderSubs();
  $("#dash-open-home").addEventListener("click",()=>{store.set("lastCity",home.id);location.href="forecast.html"});
  $$("[data-pref]").forEach(sw=>sw.addEventListener("change",()=>{
    prefs[sw.dataset.pref]=sw.checked;store.set("prefs",prefs);
    toast(sw.checked?"Preference on — we will keep you posted.":"Preference off. You can switch it back any time.");
  }));
  $("#settings-form").addEventListener("submit",e=>{
    e.preventDefault();
    const name=$("#set-name");
    if(!fieldError(name,name.value.trim().length>=2?"":"Please enter your full name."))return;
    const list=users(),me=list.find(x=>x.email===u.email);
    me.name=name.value.trim();me.home=$("#set-home").value;
    store.set("users",list);store.set("unit",$("#set-unit").value);
    toast("Settings saved. Your briefing now follows "+byId(me.home).name+".");
    setTimeout(()=>location.reload(),900);
  });
}

/* ---------- contact / faq / articles ---------- */
function initContact(){
  const f=$("#contact-form");if(!f)return;
  f.addEventListener("submit",e=>{
    e.preventDefault();
    const name=$("#ct-name"),email=$("#ct-email"),msg=$("#ct-msg");
    let ok=fieldError(name,name.value.trim().length>=2?"":"Please tell us your name.");
    ok=fieldError(email,emailOk(email.value.trim())?"":"Enter a valid email so we can reply.")&&ok;
    ok=fieldError(msg,msg.value.trim().length>=10?"":"Please write at least a sentence (10+ characters).")&&ok;
    if(!ok)return;
    const ref="SP-"+Math.random().toString(36).slice(2,8).toUpperCase();
    const msgs=store.get("messages",[]);msgs.push({ref,name:name.value.trim(),email:email.value.trim(),topic:$("#ct-topic").value,msg:msg.value.trim(),when:new Date().toISOString()});
    store.set("messages",msgs);
    toast("Message sent — reference "+ref+". We reply within one working day.");
    f.reset();
  });
}
function initFaq(){
  $$(".faq-item > button").forEach(b=>b.addEventListener("click",()=>{
    const item=b.parentElement,open=item.classList.contains("open");
    $$(".faq-item").forEach(i=>{i.classList.remove("open");i.querySelector("button span").textContent="＋"});
    if(!open){item.classList.add("open");b.querySelector("span").textContent="－"}
  }));
}
function initArticles(){
  const grid=$("#articles");if(!grid)return;
  grid.innerHTML=(window.SKY_ARTICLES||[]).map((a,i)=>`
    <article class="card article"><img src="${a.img}" alt=""><div class="body">
      <span class="badge info">${a.cat}</span> <span class="muted" style="font-size:.86rem">${a.mins} min read</span>
      <h3 style="margin-top:10px">${a.title}</h3><p class="muted">${a.text}</p>
      <p style="margin-top:14px"><button class="btn small ghost" data-article="${i}">Read story</button></p>
    </div></article>`).join("");
  $$("[data-article]",grid).forEach(b=>b.addEventListener("click",()=>{
    const a=window.SKY_ARTICLES[+b.dataset.article];
    $("#modal-body").innerHTML=`<img src="${a.img}" alt="" style="border-radius:14px;height:210px;width:100%;object-fit:cover;margin-bottom:16px">
      <span class="badge info">${a.cat}</span> <span class="muted">${a.mins} min read · SkyPulse Insights</span>
      <h2 style="margin:10px 0">${a.title}</h2><p class="muted">${a.text}</p>
      <p class="muted" style="margin-top:12px">Our forecasters publish a fresh briefing every morning at 6:30, blending satellite imagery, radar loops and surface observations from stations across the region. Save your home city on your dashboard and the stories that matter to your sky will find you first.</p>
      <p style="margin-top:18px"><button class="btn small" onclick="document.querySelector('.modal-bg').classList.remove('open')">Close</button></p>`;
    $(".modal-bg").classList.add("open");
  }));
}

/* ---------- chrome ---------- */
function initChrome(){
  refreshAuthNav();
  const themeBtn=$("#theme-btn");
  if(themeBtn){themeBtn.textContent=document.documentElement.dataset.theme==="light"?"🌙 Dark":"☀️ Light";
    themeBtn.addEventListener("click",()=>{
      const next=document.documentElement.dataset.theme==="light"?"dark":"light";
      store.set("theme",next);applyTheme();themeBtn.textContent=next==="light"?"🌙 Dark":"☀️ Light";
      toast(next==="light"?"Light theme on — easy on the eyes outdoors.":"Dark theme on — kind to night owls.");
      if($("#now-card"))selectCity(selectedId,false);
      if($("#forecast-city"))renderForecast();
    })}
  const unitBtn=$("#unit-btn");
  if(unitBtn){unitBtn.textContent="°"+unit()+" ⇄";
    unitBtn.addEventListener("click",()=>{
      store.set("unit",unit()==="C"?"F":"C");
      toast("Temperatures now shown in °"+unit()+".");
      setTimeout(()=>location.reload(),500);
    })}
  const year=$("#year");if(year)year.textContent=new Date().getFullYear();
  const modal=$(".modal-bg");
  if(modal)modal.addEventListener("click",e=>{if(e.target===modal)modal.classList.remove("open")});
  const nl=$("#newsletter-form");
  if(nl)nl.addEventListener("submit",e=>{
    e.preventDefault();const em=$("#nl-email");
    if(!emailOk(em.value.trim())){toast("Enter a valid email to join the morning briefing list.");return}
    const list=store.get("newsletter",[]);
    if(list.includes(em.value.trim().toLowerCase())){toast("That email already receives the morning briefing.");return}
    list.push(em.value.trim().toLowerCase());store.set("newsletter",list);
    toast("You are on the list — first briefing arrives tomorrow at 7:00.");
    nl.reset();
  });
}

document.addEventListener("DOMContentLoaded",()=>{
  initChrome();initAuthForms();initSearch();initCities();initForecast();
  initMaps();initAlerts();initDashboard();initContact();initFaq();initArticles();
  if($("#now-card"))selectCity(selectedId,false);
});
})();
