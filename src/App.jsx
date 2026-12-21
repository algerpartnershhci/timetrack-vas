import { useState, useEffect } from "react";
import { LogIn, LogOut, Shield, Download, Edit2, Trash2, ArrowLeft, Eye, EyeOff, AlertCircle, User, CalendarDays, Timer, Pause, Play, Zap, AlertTriangle, UserPlus, Users, X, Loader2, Lock, Delete, UserX, Sun, Moon } from "lucide-react";
import { db } from "./firebase";
import { collection, doc, addDoc, setDoc, updateDoc, deleteDoc, onSnapshot, query, where, orderBy } from "firebase/firestore";

const ADMIN_PASSWORD    = "timetracker";
const TZ                = "America/Los_Angeles";
const DEFAULT_LIMIT_HRS = 8;
const OT_LIMIT_MS       = 2 * 60 * 60 * 1000;
const HOUR_OPTIONS      = [4,5,6,7,8,9,10,11,12];

const fmtTime  = (ts) => new Date(ts).toLocaleTimeString("en-GB",{hour12:false,timeZone:TZ});
const fmtDate  = (ts) => new Date(ts).toLocaleDateString("en-CA",{timeZone:TZ});
const todayLA  = ()   => new Date().toLocaleDateString("en-CA",{timeZone:TZ});
const hrsToMs  = (h)  => h * 3600000;
const empLimitMs  = (emp) => hrsToMs(emp?.dailyLimitHours || DEFAULT_LIMIT_HRS);
const sessLimitMs = (s)   => s?.dailyLimitMs || hrsToMs(DEFAULT_LIMIT_HRS);

const LEAVE_TYPES = [
  { key:"absent",     label:"Absent",                     short:"ABSENT",          color:"#c0392b" },
  { key:"sick",       label:"Sick Leave",                 short:"SICK LEAVE",      color:"#c0392b" },
  { key:"vac_paid",   label:"Vacation Leave with Pay",    short:"VACATION (PAID)", color:"#1a6b44" },
  { key:"vac_unpaid", label:"Vacation Leave without Pay", short:"VACATION (UNPAID)",color:"#4a4a4a" },
];
const leaveInfo = (e) => {
  const k = e?.leaveType || "absent";
  return LEAVE_TYPES.find(t=>t.key===k) || LEAVE_TYPES[0];
};

// CSV export helpers — CSV always parses cleanly (no font/glyph issues)
const csvCell = (v) => {
  const s = (v==null?"":String(v));
  return /[",\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s;
};
const csvRow = (arr) => arr.map(csvCell).join(",");
const downloadCSV = (filename, rows) => {
  const csv = rows.map(csvRow).join("\r\n");
  const blob = new Blob(["\ufeff"+csv], {type:"text/csv;charset=utf-8;"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  document.body.removeChild(a); setTimeout(()=>URL.revokeObjectURL(url),1000);
};

const tzAbbr = (ts) => {
  const f = new Intl.DateTimeFormat("en-US",{timeZone:TZ,timeZoneName:"short"});
  return f.formatToParts(new Date(ts)).find(p=>p.type==="timeZoneName")?.value||"PT";
};
function prettyDate(ymd){const[y,mo,d]=ymd.split("-");const m=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];return`${m[+mo-1]} ${+d}, ${y}`;}
function laToUTC(dateStr,timeStr){let ts=new Date(`${dateStr}T${timeStr}-07:00`).getTime();if(fmtTime(ts)===timeStr&&fmtDate(ts)===dateStr)return ts;return new Date(`${dateStr}T${timeStr}-08:00`).getTime();}
function msToHMS(ms){ms=Math.max(0,ms);const h=Math.floor(ms/3600000),m=Math.floor((ms%3600000)/60000),s=Math.floor((ms%60000)/1000);return`${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;}
function workedMs(session,atTs=Date.now()){if(!session)return 0;let w=atTs-session.clockInTs-(session.totalPausedMs||0);if(session.status==="paused"&&session.pausedAt)w-=(atTs-session.pausedAt);return Math.max(0,w);}
function fmtTotal(ms){return`${Math.floor(ms/3600000)}h ${Math.floor((ms%3600000)/60000)}m`;}
function sumMs(list){return list.reduce((acc,e)=>acc+(e.clockOut-e.clockIn-(e.breakMs||0)),0);}

const CSS = `
  @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600;700&family=DM+Mono:wght@400;500&display=swap');
  *,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
  html{background:#ffffff}html[data-theme="dark"]{background:#0f1117}body{font-family:'DM Sans',sans-serif;min-height:100vh;transition:background .2s}
  body[data-theme="light"]{background:#ffffff;color:#1a1a1a}
  body[data-theme="dark"]{background:#0f1117;color:#e8eaf0}
  body[data-theme="light"]{--navy:#ffffff;--card:#fdf8f2;--border:#1a1a1a;--accent:#e18e2b;--green:#8dceaa;--green-dk:#1a6b44;--red:#c0392b;--amber:#e18e2b;--purple:#2d6e4e;--muted:#4a4a4a;--text:#1a1a1a;--idle-bg:#eee9e1;--idle-fg:#4a4a4a;--toggle-bg:#fdf0e0;--toggle-fg:#e18e2b}
  body[data-theme="dark"]{--navy:#0f1117;--card:#1e2333;--border:#2a2f45;--accent:#4f8ef7;--green:#3ecf8e;--green-dk:#3ecf8e;--red:#f76b6b;--amber:#f5a623;--purple:#a78bfa;--muted:#7a82a0;--text:#e8eaf0;--idle-bg:#2a2f45;--idle-fg:#7a82a0;--toggle-bg:#2a2f45;--toggle-fg:#7a82a0}
  ::-webkit-scrollbar{width:8px;height:8px}::-webkit-scrollbar-track{background:var(--navy)}::-webkit-scrollbar-thumb{background:var(--border);border-radius:4px}
  @keyframes spin{to{transform:rotate(360deg)}}
  @keyframes shake{0%,100%{transform:translateX(0)}20%,60%{transform:translateX(-8px)}40%,80%{transform:translateX(8px)}}
  @keyframes fadeUp{from{opacity:0;transform:translateX(-50%) translateY(12px)}to{opacity:1;transform:translateX(-50%) translateY(0)}}
  body[data-theme="light"] input[type="date"]::-webkit-calendar-picker-indicator{filter:none;cursor:pointer;opacity:.6}
  body[data-theme="dark"] input[type="date"]::-webkit-calendar-picker-indicator{filter:invert(1);cursor:pointer;opacity:.7}
  input[type="date"]::-webkit-calendar-picker-indicator:hover{opacity:1}
  .tt-admin-wrap{max-width:1080px;margin:0 auto;padding:0 4px}
  .tt-grid4{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
  .tt-grid3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px}
  .tt-emprow-actions{display:flex;gap:5px;flex:0 0 auto}
  @media(max-width:600px){
    .tt-grid4{grid-template-columns:1fr 1fr;gap:10px}
    .tt-grid3{grid-template-columns:1fr 1fr;gap:10px}
    .tt-admin-pad{padding:14px 12px !important}
    .tt-row-wrap{flex-direction:column !important;align-items:stretch !important;gap:10px !important}
    .tt-row-wrap > *{width:100% !important}
    .tt-fullbtn{width:100% !important}
    .tt-emprow{flex-direction:column !important;align-items:flex-start !important;gap:8px !important}
    .tt-emprow-actions{width:100%}
    .tt-clockctl-row{flex-wrap:wrap}
  }
`;

function Toast({msg,type}){const c={error:"var(--red)",warn:"var(--amber)",ot:"var(--purple)"};return<div style={{position:"fixed",bottom:28,left:"50%",transform:"translateX(-50%)",background:c[type]||"var(--green)",color:"#fff",padding:"12px 24px",borderRadius:10,fontWeight:600,fontSize:14,boxShadow:"0 8px 32px rgba(0,0,0,.4)",zIndex:9999,animation:"fadeUp .25s ease",maxWidth:"90vw"}}>{msg}</div>;}
function Spinner({msg="Connecting…"}){return<div style={{minHeight:"100vh",background:"var(--navy)",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:16}}><Loader2 size={36} color="var(--accent)" style={{animation:"spin 1s linear infinite"}}/><p style={{color:"var(--muted)",fontSize:14}}>{msg}</p></div>;}
function LiveClock(){const[t,setT]=useState(new Date());useEffect(()=>{const i=setInterval(()=>setT(new Date()),1000);return()=>clearInterval(i);},[]);return<div style={{textAlign:"center",padding:"28px 0 16px"}}><div style={{fontFamily:"'DM Mono',monospace",fontSize:38,fontWeight:500,color:"var(--accent)",letterSpacing:2}}>{t.toLocaleTimeString("en-GB",{hour12:false,timeZone:TZ})}<span style={{fontSize:14,marginLeft:10,color:"var(--muted)",verticalAlign:"middle",fontWeight:600}}>{tzAbbr(Date.now())}</span></div><div style={{color:"var(--muted)",fontSize:13,marginTop:6}}>{t.toLocaleDateString("en-US",{timeZone:TZ,weekday:"long",year:"numeric",month:"long",day:"numeric"})}</div></div>;}
function LiveDuration({session}){const[now,setNow]=useState(Date.now());useEffect(()=>{const i=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(i);},[]);return<span>{msToHMS(workedMs(session,now))}</span>;}

function Btn({onClick,children,variant="primary",disabled,fullWidth,size="md"}){
  const sz={sm:{padding:"7px 14px",fontSize:13},md:{padding:"13px 24px",fontSize:15}};
  const v={primary:{background:"var(--accent)",color:"#fff"},green:{background:"var(--green)",color:"#0f3d24"},red:{background:"var(--red)",color:"#fff"},amber:{background:"var(--amber)",color:"#fff"},purple:{background:"var(--purple)",color:"#fff"},ghost:{background:"var(--idle-bg)",color:"var(--text)"},outline:{background:"transparent",color:"var(--accent)",border:"1.5px solid var(--accent)"}};
  return<button onClick={disabled?undefined:onClick} style={{border:"none",cursor:disabled?"not-allowed":"pointer",borderRadius:10,fontFamily:"'DM Sans',sans-serif",fontWeight:600,transition:"all .18s",display:"inline-flex",alignItems:"center",justifyContent:"center",gap:8,width:fullWidth?"100%":"auto",opacity:disabled?.45:1,...sz[size],...v[variant]}}>{children}</button>;
}
function Input({label,...props}){return<div style={{display:"flex",flexDirection:"column",gap:6}}>{label&&<label style={{fontSize:11,fontWeight:600,color:"var(--muted)",textTransform:"uppercase",letterSpacing:.7}}>{label}</label>}<input {...props} style={{background:"var(--navy)",border:"1.5px solid var(--border)",borderRadius:8,color:"var(--text)",padding:"10px 14px",fontSize:14,fontFamily:"'DM Mono',monospace",outline:"none",width:"100%",...props.style}}/></div>;}

function ProgressBar({ms,limit,color}){
  const pct=Math.min(100,(ms/limit)*100);
  const col=color||(pct>=100?"var(--red)":pct>87.5?"var(--amber)":"var(--green)");
  return<div style={{marginTop:14}}><div style={{display:"flex",justifyContent:"space-between",fontSize:11,color:"var(--muted)",fontWeight:600,marginBottom:6,textTransform:"uppercase",letterSpacing:.7}}><span>Progress</span><span>{msToHMS(ms)} / {msToHMS(limit)}</span></div><div style={{background:"var(--navy)",borderRadius:6,height:8,overflow:"hidden"}}><div style={{width:`${pct}%`,height:"100%",background:col,transition:"width .5s ease"}}/></div></div>;
}

// ── PIN Entry ─────────────────────────────────────
function PinEntry({employee,onSuccess,onBack}){
  const[pin,setPin]=useState("");const[shake,setShake]=useState(false);const[err,setErr]=useState("");
  const pressDigit=(d)=>{if(shake)return;const next=pin+d;setPin(next);if(next.length===4){if(next===employee.pin)onSuccess();else{setShake(true);setErr("Incorrect PIN. Try again.");setTimeout(()=>{setPin("");setShake(false);setErr("");},1000);}}};
  const pressDel=()=>{if(!shake)setPin(p=>p.slice(0,-1));};
  return<div style={{maxWidth:360,margin:"0 auto",padding:20}}><button onClick={onBack} style={{background:"none",border:"none",color:"var(--muted)",cursor:"pointer",display:"flex",alignItems:"center",gap:6,fontSize:14,marginBottom:20,fontFamily:"'DM Sans'"}}><ArrowLeft size={16}/> Back</button><div style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:16,padding:28,textAlign:"center"}}><div style={{background:"rgba(225,142,43,.15)",borderRadius:14,padding:14,display:"inline-flex",marginBottom:16}}><Lock size={24} color="var(--accent)"/></div><h2 style={{fontSize:18,fontWeight:700,marginBottom:4}}>Enter Your PIN</h2><p style={{color:"var(--muted)",fontSize:13,marginBottom:24}}>{employee.name}</p><div style={{display:"flex",gap:16,justifyContent:"center",marginBottom:16,animation:shake?"shake .4s ease":"none"}}>{[0,1,2,3].map(i=><div key={i} style={{width:18,height:18,borderRadius:"50%",background:i<pin.length?"var(--accent)":"transparent",border:`2px solid ${i<pin.length?"var(--accent)":"var(--border)"}`,transition:"all .15s"}}/>)}</div>{err&&<p style={{color:"var(--red)",fontSize:13,marginBottom:12,fontWeight:600}}>{err}</p>}<div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:10,maxWidth:240,margin:"0 auto"}}>{[1,2,3,4,5,6,7,8,9,null,0,"del"].map((d,i)=>{if(d===null)return<div key={i}/>;const isDel=d==="del";return<button key={i} onClick={()=>isDel?pressDel():pressDigit(String(d))} style={{background:isDel?"var(--idle-bg)":"var(--navy)",border:"1.5px solid var(--border)",borderRadius:12,padding:"16px 0",color:"var(--text)",fontSize:isDel?14:22,fontWeight:600,cursor:"pointer",fontFamily:"'DM Sans'",display:"flex",alignItems:"center",justifyContent:"center"}}>{isDel?<Delete size={18}/>:d}</button>;})}</div><p style={{color:"var(--muted)",fontSize:11,marginTop:20}}>Enter the 4-digit PIN assigned to you</p></div></div>;
}

// ── Home Screen ───────────────────────────────────
function HomeScreen({onEmployee,onAdmin,onLeave}){
  return<div style={{minHeight:"100vh",background:"var(--navy)",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:24}}><div style={{marginBottom:12,background:"var(--accent)",borderRadius:16,padding:14,display:"inline-flex"}}><Timer size={28} color="#fff"/></div><h1 style={{fontSize:28,fontWeight:700,marginBottom:6}}>TimeTrack</h1><p style={{color:"var(--muted)",marginBottom:36,fontSize:14,textAlign:"center"}}>Employee Time Management • {tzAbbr(Date.now())} Timezone</p><div style={{display:"flex",flexDirection:"column",gap:14,width:"100%",maxWidth:340}}><button onClick={onEmployee} style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:14,color:"var(--text)",padding:"20px 24px",cursor:"pointer",textAlign:"left",fontFamily:"'DM Sans'"}} onMouseEnter={e=>e.currentTarget.style.borderColor="var(--accent)"} onMouseLeave={e=>e.currentTarget.style.borderColor="var(--border)"}><div style={{display:"flex",alignItems:"center",gap:12,marginBottom:6}}><User size={20} color="var(--accent)"/><span style={{fontWeight:700,fontSize:16}}>I'm an Employee</span></div><div style={{color:"var(--muted)",fontSize:13}}>Clock in, take breaks, view my records</div></button><button onClick={onAdmin} style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:14,color:"var(--text)",padding:"20px 24px",cursor:"pointer",textAlign:"left",fontFamily:"'DM Sans'"}} onMouseEnter={e=>e.currentTarget.style.borderColor="var(--green)"} onMouseLeave={e=>e.currentTarget.style.borderColor="var(--border)"}><div style={{display:"flex",alignItems:"center",gap:12,marginBottom:6}}><Shield size={20} color="var(--green)"/><span style={{fontWeight:700,fontSize:16}}>Admin Panel</span></div><div style={{color:"var(--muted)",fontSize:13}}>Manage employees, attendance, reports, OT</div></button><button onClick={onLeave} style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:14,color:"var(--text)",padding:"20px 24px",cursor:"pointer",textAlign:"left",fontFamily:"'DM Sans'"}} onMouseEnter={e=>e.currentTarget.style.borderColor="var(--green-dk)"} onMouseLeave={e=>e.currentTarget.style.borderColor="var(--border)"}><div style={{display:"flex",alignItems:"center",gap:12,marginBottom:6}}><CalendarDays size={20} color="var(--green-dk)"/><span style={{fontWeight:700,fontSize:16}}>Leave Calendar</span><span style={{fontSize:10,fontWeight:700,background:"var(--toggle-bg)",color:"var(--toggle-fg)",padding:"2px 8px",borderRadius:10}}>SOON</span></div><div style={{color:"var(--muted)",fontSize:13}}>Vacation &amp; leave schedule</div></button></div></div>;
}

function LeaveCalendarScreen({onBack}){
  return<div style={{minHeight:"100vh",background:"var(--navy)",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:24}}>
    <button onClick={onBack} style={{position:"absolute",top:18,left:18,background:"none",border:"none",color:"var(--muted)",cursor:"pointer",display:"flex",alignItems:"center",gap:6,fontSize:14,fontFamily:"'DM Sans'"}}><ArrowLeft size={16}/> Back</button>
    <div style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:16,padding:"44px 28px",textAlign:"center",maxWidth:380,width:"100%"}}>
      <div style={{display:"inline-flex",padding:18,borderRadius:18,background:"rgba(141,206,170,.2)",marginBottom:16}}><CalendarDays size={34} color="var(--green-dk)"/></div>
      <h2 style={{fontSize:20,fontWeight:700,marginBottom:8,color:"var(--text)"}}>Leave Calendar</h2>
      <p style={{color:"var(--muted)",fontSize:14,lineHeight:1.6,marginBottom:6}}>This page is under construction.</p>
      <p style={{color:"var(--muted)",fontSize:13}}>We're working on it — coming soon! 🚧</p>
    </div>
  </div>;
}

// ── My Records ────────────────────────────────────
function MyRecords({employeeName,onSwitch}){
  const defaultStart=new Date(Date.now()-30*24*60*60*1000).toLocaleDateString("en-CA",{timeZone:TZ});
  const[filterStart,setFilterStart]=useState(defaultStart);const[filterEnd,setFilterEnd]=useState("");
  const[allEntries,setAllEntries]=useState([]);const[loading,setLoading]=useState(true);
  useEffect(()=>{setLoading(true);const q=query(collection(db,"entries"),where("employee","==",employeeName));return onSnapshot(q,snap=>{setAllEntries(snap.docs.map(d=>({id:d.id,...d.data()})));setLoading(false);},()=>setLoading(false));},[employeeName]);
  const entries=allEntries.filter(e=>{if(filterStart&&e.date<filterStart)return false;if(filterEnd&&e.date>filterEnd)return false;return true;}).sort((a,b)=>b.date.localeCompare(a.date)||(b.clockIn||0)-(a.clockIn||0));
  const regular=entries.filter(e=>e.type==="regular"),ot=entries.filter(e=>e.type==="overtime"),absent=entries.filter(e=>e.type==="absent");
  const handleExport=()=>{
    const period=filterStart&&filterEnd?`${prettyDate(filterStart)} to ${prettyDate(filterEnd)}`:filterStart?`From ${prettyDate(filterStart)}`:"All Dates";
    const regRows=regular.map(e=>`<tr><td>${prettyDate(e.date)}</td><td>${fmtTime(e.clockIn)}</td><td>${fmtTime(e.clockOut)}</td><td>${msToHMS(e.breakMs||0)}</td><td style="font-weight:600">${e.duration}</td></tr>`).join("");
    const otRows=ot.map(e=>`<tr><td>${prettyDate(e.date)}</td><td>${fmtTime(e.clockIn)}</td><td>${fmtTime(e.clockOut)}</td><td>${msToHMS(e.breakMs||0)}</td><td style="font-weight:600;color:#7c3aed">${e.duration}</td></tr>`).join("");
    const absRows=absent.map(e=>{const li=leaveInfo(e);return`<tr style="background:#fdf2ee"><td>${prettyDate(e.date)}</td><td colspan="4" style="text-align:center;color:${li.color};font-weight:700">${li.short}</td></tr>`;}).join("");
    const html=`<!DOCTYPE html><html><head><title>My Time Records</title><style>body{font-family:Helvetica,Arial,sans-serif;padding:40px;color:#111}h1{font-size:22px;font-weight:700;margin-bottom:4px}h2{font-size:16px;font-weight:700;margin-top:28px;margin-bottom:10px;padding-bottom:6px;border-bottom:2px solid #0f1117}h2.ot{color:#7c3aed;border-bottom-color:#7c3aed}h2.abs{color:#c53030;border-bottom-color:#c53030}.meta{color:#555;font-size:13px;margin-bottom:18px}.badge{display:inline-block;background:#0f1117;color:#fff;padding:3px 10px;border-radius:20px;font-size:12px;font-weight:600;margin-bottom:18px}table{width:100%;border-collapse:collapse;font-size:13px;margin-bottom:8px}th{background:#0f1117;color:#fff;padding:10px 12px;text-align:left}th.ot{background:#7c3aed}th.abs{background:#c53030}td{padding:9px 12px;border-bottom:1px solid #eee}tr:nth-child(even) td{background:#f8f8f8}.sum{margin-top:8px;font-size:13px;color:#444;display:flex;gap:24px}.sum span{font-weight:700;color:#0f1117}.empty{color:#999;font-style:italic;padding:12px 0}.footer{margin-top:24px;font-size:11px;color:#999;border-top:1px solid #eee;padding-top:12px}</style></head><body><h1>My Time Records</h1><div class="meta">Employee: <strong>${employeeName}</strong> | Period: <strong>${period}</strong> | Timezone: <strong>${tzAbbr(Date.now())} (Los Angeles)</strong></div><div class="badge">Generated: ${new Date().toLocaleString("en-US",{timeZone:TZ})}</div><h2>Regular Shifts</h2>${regular.length>0?`<table><thead><tr><th>Date</th><th>Clock In</th><th>Clock Out</th><th>Break</th><th>Total</th></tr></thead><tbody>${regRows}</tbody></table><div class="sum"><div>Entries: <span>${regular.length}</span></div><div>Total Hours: <span>${fmtTotal(sumMs(regular))}</span></div></div>`:'<p class="empty">No regular shifts in this period.</p>'}<h2 class="abs">Leave / Absent Days</h2>${absent.length>0?`<table><thead><tr><th class="abs">Date</th><th class="abs" colspan="4">Status</th></tr></thead><tbody>${absRows}</tbody></table><div class="sum"><div>Absent Days: <span>${absent.length}</span></div></div>`:'<p class="empty">No absent days in this period.</p>'}<h2 class="ot">Overtime</h2>${ot.length>0?`<table><thead><tr><th class="ot">Date</th><th class="ot">Clock In</th><th class="ot">Clock Out</th><th class="ot">Break</th><th class="ot">Total</th></tr></thead><tbody>${otRows}</tbody></table><div class="sum"><div>OT Entries: <span>${ot.length}</span></div><div>OT Hours: <span style="color:#7c3aed">${fmtTotal(sumMs(ot))}</span></div></div>`:'<p class="empty">No overtime in this period.</p>'}<div class="footer">All times in PST/PDT (Los Angeles, California)</div></body></html>`;
    const w=window.open("","_blank");if(!w){alert("Please allow popups");return;}w.document.write(html);w.document.close();setTimeout(()=>w.print(),600);
  };
  const handleCSV=()=>{
    const rows=[["My Time Records"],["Employee",employeeName],["Period",(filterStart&&filterEnd?prettyDate(filterStart)+" to "+prettyDate(filterEnd):filterStart?"From "+prettyDate(filterStart):"All Dates")],["Timezone",tzAbbr(Date.now())+" (Los Angeles)"],["Generated",new Date().toLocaleString("en-US",{timeZone:TZ})],[]];
    rows.push(["REGULAR SHIFTS"]);rows.push(["Date","Clock In","Clock Out","Break","Total"]);
    regular.forEach(e=>rows.push([prettyDate(e.date),fmtTime(e.clockIn),fmtTime(e.clockOut),msToHMS(e.breakMs||0),e.duration]));
    rows.push([]);rows.push(["LEAVE / ABSENT"]);rows.push(["Date","Type"]);
    absent.forEach(e=>rows.push([prettyDate(e.date),leaveInfo(e).label]));
    rows.push([]);rows.push(["OVERTIME"]);rows.push(["Date","Clock In","Clock Out","Break","Total"]);
    ot.forEach(e=>rows.push([prettyDate(e.date),fmtTime(e.clockIn),fmtTime(e.clockOut),msToHMS(e.breakMs||0),e.duration]));
    downloadCSV(`${employeeName.replace(/[^a-z0-9]+/gi,"_")}_time_records.csv`,rows);
  };
  const selStyle={width:"100%",background:"var(--navy)",border:"1.5px solid var(--border)",borderRadius:8,color:"var(--text)",padding:"8px 10px",fontSize:13,fontFamily:"'DM Mono'",outline:"none"};
  return(
    <div style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:14,padding:20}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:16}}><div style={{fontWeight:700,fontSize:16}}>{employeeName}</div><button onClick={onSwitch} style={{background:"none",border:"none",color:"var(--muted)",cursor:"pointer",fontSize:12,fontFamily:"'DM Sans'"}}>← Switch</button></div>
      <div style={{display:"flex",gap:8,marginBottom:14,flexWrap:"wrap"}}>
        <div style={{flex:1}}><label style={{fontSize:10,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.7,display:"block",marginBottom:4}}>From</label><input type="date" value={filterStart} onChange={e=>setFilterStart(e.target.value)} style={selStyle}/></div>
        <div style={{flex:1}}><label style={{fontSize:10,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.7,display:"block",marginBottom:4}}>To</label><input type="date" value={filterEnd} onChange={e=>setFilterEnd(e.target.value)} style={selStyle}/></div>
        <div style={{display:"flex",alignItems:"flex-end",gap:6}}><button onClick={handleExport} style={{background:"var(--accent)",border:"none",borderRadius:8,color:"#fff",padding:"8px 14px",cursor:"pointer",fontWeight:600,fontSize:13,fontFamily:"'DM Sans'",display:"flex",alignItems:"center",gap:6}}><Download size={14}/> PDF</button><button onClick={handleCSV} style={{background:"var(--green)",border:"none",borderRadius:8,color:"#0f3d24",padding:"8px 14px",cursor:"pointer",fontWeight:600,fontSize:13,fontFamily:"'DM Sans'",display:"flex",alignItems:"center",gap:6,whiteSpace:"nowrap"}}><Download size={14}/> CSV</button></div>
      </div>
      <p style={{fontSize:11,color:"var(--muted)",marginTop:-4,marginBottom:12}}>📄 PDF for printing • 📊 CSV for sending data to be calculated. Send both if asked.</p>
      {loading?<div style={{textAlign:"center",padding:"32px 0"}}><Loader2 size={22} color="var(--accent)" style={{animation:"spin 1s linear infinite"}}/></div>:entries.length===0?<div style={{textAlign:"center",padding:"32px 0",color:"var(--muted)"}}><CalendarDays size={28} style={{marginBottom:10,opacity:.4}}/><p style={{fontSize:13}}>No entries found for this period.</p></div>:(
        <div>
          <div className="tt-grid4" style={{marginBottom:14}}>
            {[["Regular",regular.length,"var(--accent)"],["Reg Hrs",fmtTotal(sumMs(regular)),"var(--green)"],["OT",ot.length,"var(--purple)"],["Absent",absent.length,"var(--red)"]].map(([l,v,c])=>(
              <div key={l} style={{background:"var(--navy)",borderRadius:8,padding:"10px 12px"}}><div style={{fontSize:10,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.6,marginBottom:4}}>{l}</div><div style={{fontSize:18,fontWeight:700,color:c}}>{v}</div></div>
            ))}
          </div>
          {regular.length>0&&<div style={{marginBottom:14}}><div style={{fontSize:11,fontWeight:700,color:"var(--muted)",textTransform:"uppercase",letterSpacing:.8,marginBottom:8}}>Regular Shifts</div><div style={{display:"flex",flexDirection:"column",gap:6}}>{regular.map(e=><div key={e.id} style={{background:"var(--navy)",borderRadius:8,padding:"10px 14px",display:"grid",gridTemplateColumns:"1fr 1fr 1fr 1fr",gap:8,fontSize:12}}><div><div style={{color:"var(--muted)",fontSize:10,marginBottom:2}}>DATE</div><div style={{fontWeight:600}}>{prettyDate(e.date)}</div></div><div><div style={{color:"var(--muted)",fontSize:10,marginBottom:2}}>IN</div><div style={{fontFamily:"'DM Mono'",color:"var(--green)"}}>{fmtTime(e.clockIn)}</div></div><div><div style={{color:"var(--muted)",fontSize:10,marginBottom:2}}>OUT</div><div style={{fontFamily:"'DM Mono'",color:"var(--red)"}}>{fmtTime(e.clockOut)}</div></div><div><div style={{color:"var(--muted)",fontSize:10,marginBottom:2}}>TOTAL</div><div style={{fontFamily:"'DM Mono'",color:"var(--accent)",fontWeight:600}}>{e.duration}</div></div></div>)}</div></div>}
          {absent.length>0&&<div style={{marginBottom:14}}><div style={{fontSize:11,fontWeight:700,color:"var(--red)",textTransform:"uppercase",letterSpacing:.8,marginBottom:8,display:"flex",alignItems:"center",gap:6}}><UserX size={12}/> Leave / Absent Days</div><div style={{display:"flex",flexDirection:"column",gap:6}}>{absent.map(e=>{const li=leaveInfo(e);return<div key={e.id} style={{background:li.color+"14",border:"1px solid "+li.color+"40",borderRadius:8,padding:"10px 14px",display:"flex",alignItems:"center",justifyContent:"space-between",fontSize:12}}><div style={{fontWeight:600}}>{prettyDate(e.date)}</div><span style={{background:li.color+"22",color:li.color,padding:"3px 10px",borderRadius:20,fontWeight:700,fontSize:11}}>{li.short}</span></div>;})}</div></div>}
          {ot.length>0&&<div><div style={{fontSize:11,fontWeight:700,color:"var(--purple)",textTransform:"uppercase",letterSpacing:.8,marginBottom:8,display:"flex",alignItems:"center",gap:6}}><Zap size={12}/> Overtime</div><div style={{display:"flex",flexDirection:"column",gap:6}}>{ot.map(e=><div key={e.id} style={{background:"rgba(45,110,78,.08)",border:"1px solid rgba(45,110,78,.2)",borderRadius:8,padding:"10px 14px",display:"grid",gridTemplateColumns:"1fr 1fr 1fr 1fr",gap:8,fontSize:12}}><div><div style={{color:"var(--muted)",fontSize:10,marginBottom:2}}>DATE</div><div style={{fontWeight:600}}>{prettyDate(e.date)}</div></div><div><div style={{color:"var(--muted)",fontSize:10,marginBottom:2}}>IN</div><div style={{fontFamily:"'DM Mono'",color:"var(--green)"}}>{fmtTime(e.clockIn)}</div></div><div><div style={{color:"var(--muted)",fontSize:10,marginBottom:2}}>OUT</div><div style={{fontFamily:"'DM Mono'",color:"var(--red)"}}>{fmtTime(e.clockOut)}</div></div><div><div style={{color:"var(--muted)",fontSize:10,marginBottom:2}}>TOTAL</div><div style={{fontFamily:"'DM Mono'",color:"var(--purple)",fontWeight:600}}>{e.duration}</div></div></div>)}</div></div>}
        </div>
      )}
    </div>
  );
}

// ── Session Views ─────────────────────────────────
function RegularSessionView({session,onPause,onResume,onClockOut}){
  const[,setT]=useState(0);useEffect(()=>{const i=setInterval(()=>setT(x=>x+1),1000);return()=>clearInterval(i);},[]);
  const[busy,setBusy]=useState(false);const doClockOut=()=>{if(busy)return;setBusy(true);onClockOut();};
  const limit=sessLimitMs(session);const w=workedMs(session);const atLimit=w>=limit;const limitHrs=Math.round(limit/3600000);
  return<div>{atLimit&&<div style={{background:"rgba(192,57,43,.1)",border:"1px solid rgba(192,57,43,.4)",borderRadius:10,padding:14,marginTop:14,display:"flex",gap:12,alignItems:"flex-start"}}><AlertTriangle size={18} color="var(--red)" style={{flexShrink:0,marginTop:2}}/><div><div style={{color:"var(--red)",fontWeight:700,fontSize:13,marginBottom:4}}>{limitHrs}-hour daily limit reached</div><div style={{color:"var(--muted)",fontSize:12,lineHeight:1.5}}>Please clock out. Ask admin to authorize OT if needed.</div></div></div>}<div style={{background:"var(--navy)",borderRadius:10,padding:18,marginTop:14,textAlign:"center"}}><div style={{fontSize:11,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.7,marginBottom:6}}>{session.status==="working"?"Time Worked":"On Break"}</div><div style={{fontSize:34,fontWeight:700,fontFamily:"'DM Mono',monospace",color:atLimit?"var(--red)":session.status==="paused"?"var(--amber)":"var(--green)"}}><LiveDuration session={session}/></div><div style={{fontSize:12,color:"var(--muted)",marginTop:6}}>Clocked in at {fmtTime(session.clockInTs)} {tzAbbr(session.clockInTs)}{(session.totalPausedMs>0||(session.status==="paused"&&session.pausedAt))&&<span> • Break: {msToHMS((session.totalPausedMs||0)+(session.status==="paused"&&session.pausedAt?Date.now()-session.pausedAt:0))}</span>}</div><ProgressBar ms={w} limit={limit}/></div><div style={{display:"flex",gap:8,marginTop:14}}>{session.status==="working"&&!atLimit&&<Btn variant="amber" fullWidth onClick={onPause}><Pause size={18}/> Take Break</Btn>}{session.status==="paused"&&!atLimit&&<Btn variant="green" fullWidth onClick={onResume}><Play size={18}/> Resume</Btn>}<Btn variant="red" fullWidth onClick={doClockOut} disabled={busy}><LogOut size={18}/> {busy?"Clocking out…":"Clock Out"}</Btn></div></div>;
}

function OvertimeSessionView({session,onPause,onResume,onClockOut}){
  const[,setT]=useState(0);useEffect(()=>{const i=setInterval(()=>setT(x=>x+1),1000);return()=>clearInterval(i);},[]);
  const[busy,setBusy]=useState(false);const doClockOut=()=>{if(busy)return;setBusy(true);onClockOut();};
  const w=workedMs(session);const atLimit=w>=OT_LIMIT_MS;
  return<div><div style={{background:"rgba(45,110,78,.1)",border:"1px solid rgba(45,110,78,.4)",borderRadius:10,padding:12,marginTop:14,display:"flex",gap:10,alignItems:"center"}}><Zap size={16} color="var(--purple)"/><span style={{color:"var(--purple)",fontWeight:700,fontSize:13}}>OVERTIME IN PROGRESS</span></div>{atLimit&&<div style={{background:"rgba(192,57,43,.1)",border:"1px solid rgba(192,57,43,.4)",borderRadius:10,padding:14,marginTop:10,display:"flex",gap:12,alignItems:"flex-start"}}><AlertTriangle size={18} color="var(--red)" style={{flexShrink:0,marginTop:2}}/><div><div style={{color:"var(--red)",fontWeight:700,fontSize:13,marginBottom:4}}>2-hour overtime limit reached</div><div style={{color:"var(--muted)",fontSize:12,lineHeight:1.5}}>Please clock out.</div></div></div>}<div style={{background:"var(--navy)",borderRadius:10,padding:18,marginTop:14,textAlign:"center"}}><div style={{fontSize:11,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.7,marginBottom:6}}>{session.status==="working"?"Overtime Worked":"On Break"}</div><div style={{fontSize:34,fontWeight:700,fontFamily:"'DM Mono',monospace",color:atLimit?"var(--red)":session.status==="paused"?"var(--amber)":"var(--purple)"}}><LiveDuration session={session}/></div><div style={{fontSize:12,color:"var(--muted)",marginTop:6}}>OT started at {fmtTime(session.clockInTs)} {tzAbbr(session.clockInTs)}</div><ProgressBar ms={w} limit={OT_LIMIT_MS} color={atLimit?"var(--red)":w/OT_LIMIT_MS>0.875?"var(--amber)":"var(--purple)"}/></div><div style={{display:"flex",gap:8,marginTop:14}}>{session.status==="working"&&!atLimit&&<Btn variant="amber" fullWidth onClick={onPause}><Pause size={18}/> Take Break</Btn>}{session.status==="paused"&&!atLimit&&<Btn variant="purple" fullWidth onClick={onResume}><Play size={18}/> Resume</Btn>}<Btn variant="red" fullWidth onClick={doClockOut} disabled={busy}><LogOut size={18}/> {busy?"Clocking out…":"Clock Out"}</Btn></div></div>;
}

// ── Employee Screen ───────────────────────────────
function EmployeeScreen({employees,activeSessions,onClockIn,onStartOT,onPause,onResume,onClockOut,onBack}){
  const[selected,setSelected]=useState("");const[pinVerified,setPinVerified]=useState(false);
  const[empView,setEmpView]=useState("today");const[todayEnt,setTodayEnt]=useState([]);const[tick,setTick]=useState(0);
  useEffect(()=>{const i=setInterval(()=>setTick(x=>x+1),1000);return()=>clearInterval(i);},[]);
  const selectEmployee=(name)=>{setSelected(name);setPinVerified(false);setEmpView("today");};
  const switchBack=()=>{setSelected("");setPinVerified(false);setEmpView("today");};
  useEffect(()=>{if(!selected||!pinVerified){setTodayEnt([]);return;}const q=query(collection(db,"entries"),where("employee","==",selected),where("date","==",todayLA()));return onSnapshot(q,snap=>setTodayEnt(snap.docs.map(d=>({id:d.id,...d.data()}))));},[selected,pinVerified]);
  useEffect(()=>{if(!selected||!pinVerified)return;const s=activeSessions[selected];if(!s)return;if(s.type==="regular"&&s.status==="working"&&workedMs(s)>=sessLimitMs(s))onPause(selected);if(s.type==="overtime"&&s.status==="working"&&workedMs(s)>=OT_LIMIT_MS)onPause(selected);},[tick,selected,pinVerified,activeSessions]);
  const selEmp=employees.find(e=>e.name===selected);
  const session=selected?activeSessions[selected]:null;
  const todayRegular=todayEnt.find(e=>e.type==="regular");
  const todayAbsent=todayEnt.find(e=>e.type==="absent");
  const todayOTs=todayEnt.filter(e=>e.type==="overtime");
  const otAuth=!!todayRegular?.otAuthorized;

  if(!selected)return(
    <div style={{minHeight:"100vh",background:"var(--navy)",padding:20,maxWidth:480,margin:"0 auto"}}>
      <button onClick={onBack} style={{background:"none",border:"none",color:"var(--muted)",cursor:"pointer",display:"flex",alignItems:"center",gap:6,fontSize:14,marginBottom:12,fontFamily:"'DM Sans'"}}><ArrowLeft size={16}/> Back</button>
      <LiveClock/>
      <div style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:14,padding:20}}>
        <label style={{fontSize:11,fontWeight:600,color:"var(--muted)",textTransform:"uppercase",letterSpacing:.8,display:"block",marginBottom:12}}>Select Your Name</label>
        {employees.length===0?<p style={{color:"var(--muted)",fontSize:13,textAlign:"center",padding:"20px 0"}}>No employees yet.</p>:<div style={{display:"flex",flexDirection:"column",gap:8}}>{employees.map(emp=>{const s=activeSessions[emp.name];let badge="IDLE",bg="var(--idle-bg)",fg="var(--idle-fg)";if(s?.type==="overtime"&&s?.status==="working"){badge="⚡ ON OT";bg="rgba(45,110,78,.18)";fg="var(--purple)";}else if(s?.type==="overtime"&&s?.status==="paused"){badge="⚡ OT BREAK";bg="rgba(45,110,78,.18)";fg="var(--purple)";}else if(s?.type==="regular"&&s?.status==="working"){badge="● WORKING";bg="rgba(141,206,170,.18)";fg="var(--green)";}else if(s?.type==="regular"&&s?.status==="paused"){badge="❙❙ BREAK";bg="rgba(225,142,43,.18)";fg="var(--amber)";}return<button key={emp.id} onClick={()=>selectEmployee(emp.name)} style={{background:"var(--navy)",border:"1.5px solid var(--border)",borderRadius:10,padding:"12px 16px",cursor:"pointer",textAlign:"left",color:"var(--text)",fontFamily:"'DM Sans'",display:"flex",alignItems:"center",justifyContent:"space-between"}}><span style={{fontWeight:600,fontSize:14}}>{emp.name}</span><span style={{fontSize:10,fontWeight:700,padding:"3px 9px",borderRadius:20,background:bg,color:fg}}>{badge}</span></button>;})}</div>}
      </div>
    </div>
  );

  if(!pinVerified){
    if(!selEmp?.pin)return<div style={{minHeight:"100vh",background:"var(--navy)",padding:20,maxWidth:480,margin:"0 auto"}}><button onClick={switchBack} style={{background:"none",border:"none",color:"var(--muted)",cursor:"pointer",display:"flex",alignItems:"center",gap:6,fontSize:14,marginBottom:20,fontFamily:"'DM Sans'"}}><ArrowLeft size={16}/> Back</button><div style={{background:"var(--card)",border:"1.5px solid var(--amber)",borderRadius:14,padding:24,textAlign:"center",marginTop:40}}><AlertTriangle size={32} color="var(--amber)" style={{marginBottom:12}}/><h3 style={{fontWeight:700,marginBottom:8}}>No PIN Set</h3><p style={{color:"var(--muted)",fontSize:13,marginBottom:16}}>Ask your admin to set a PIN for you.</p><Btn variant="ghost" onClick={switchBack}>Go Back</Btn></div></div>;
    return<div style={{minHeight:"100vh",background:"var(--navy)"}}><PinEntry employee={selEmp} onSuccess={()=>setPinVerified(true)} onBack={switchBack}/></div>;
  }

  return(
    <div style={{minHeight:"100vh",background:"var(--navy)",padding:20,maxWidth:480,margin:"0 auto"}}>
      <LiveClock/>
      <div style={{display:"flex",gap:8,marginBottom:14}}>
        {[["today","Today's Shift"],["records","My Records"]].map(([v,label])=>(
          <button key={v} onClick={()=>setEmpView(v)} style={{flex:1,background:empView===v?"var(--accent)":"var(--card)",border:empView===v?"1.5px solid var(--accent)":"1.5px solid var(--border)",borderRadius:10,padding:"10px 0",color:empView===v?"#fff":"var(--muted)",fontWeight:600,fontSize:13,cursor:"pointer",fontFamily:"'DM Sans'",transition:"all .18s"}}>{label}</button>
        ))}
      </div>
      {empView==="records"&&<MyRecords employeeName={selected} onSwitch={switchBack}/>}
      {empView==="today"&&(
        <div style={{background:"var(--card)",border:session?.type==="overtime"?"1.5px solid var(--purple)":todayAbsent?"1.5px solid var(--red)":"1.5px solid var(--border)",borderRadius:14,padding:20}}>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:4}}>
            <div style={{fontWeight:700,fontSize:16}}>{selected}</div>
            <button onClick={switchBack} style={{background:"none",border:"none",color:"var(--muted)",cursor:"pointer",fontSize:12,fontFamily:"'DM Sans'"}}>← Switch</button>
          </div>
          {todayAbsent&&!session&&(()=>{const li=leaveInfo(todayAbsent);return<div style={{background:li.color+"1a",border:"1px solid "+li.color+"66",borderRadius:10,padding:20,marginTop:14,textAlign:"center"}}><UserX size={32} color={li.color} style={{marginBottom:10}}/><div style={{color:li.color,fontWeight:700,fontSize:15,marginBottom:8}}>{li.label} Today</div><div style={{color:"var(--muted)",fontSize:13,lineHeight:1.6}}>Contact your admin if this is a mistake.</div></div>;})()}
          {session?.type==="regular"&&<RegularSessionView session={session} onPause={()=>onPause(selected)} onResume={()=>onResume(selected)} onClockOut={()=>onClockOut(selected)}/>}
          {session?.type==="overtime"&&<OvertimeSessionView session={session} onPause={()=>onPause(selected)} onResume={()=>onResume(selected)} onClockOut={()=>onClockOut(selected)}/>}
          {!session&&!todayRegular&&!todayAbsent&&<div style={{marginTop:14}}><p style={{color:"var(--muted)",fontSize:13,marginBottom:14}}>Ready to start your shift?</p><Btn variant="green" fullWidth onClick={()=>onClockIn(selected)}><LogIn size={18}/> Clock In</Btn></div>}
          {!session&&todayRegular&&(
            <div>
              <div style={{background:"rgba(141,206,170,.08)",border:"1px solid rgba(141,206,170,.25)",borderRadius:10,padding:16,marginTop:14}}>
                <div style={{color:"var(--green)",fontWeight:700,fontSize:13,marginBottom:10}}>✓ Regular shift complete</div>
                <div className="tt-grid3">{[["Clock In",fmtTime(todayRegular.clockIn)],["Clock Out",fmtTime(todayRegular.clockOut)],["Total",todayRegular.duration]].map(([l,v])=><div key={l}><div style={{fontSize:10,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.6,marginBottom:4}}>{l}</div><div style={{fontFamily:"'DM Mono',monospace",fontSize:14,fontWeight:500}}>{v}</div></div>)}</div>
                {todayRegular.breakMs>0&&<div style={{marginTop:10,fontSize:12,color:"var(--muted)"}}>Break: <span style={{color:"var(--amber)",fontFamily:"'DM Mono'"}}>{msToHMS(todayRegular.breakMs)}</span></div>}
              </div>
              {todayOTs.length>0&&<div style={{background:"rgba(45,110,78,.08)",border:"1px solid rgba(45,110,78,.3)",borderRadius:10,padding:16,marginTop:12}}><div style={{color:"var(--purple)",fontWeight:700,fontSize:13,marginBottom:10,display:"flex",alignItems:"center",gap:6}}><Zap size={14}/> Overtime today ({todayOTs.length})</div>{todayOTs.map(ot=><div key={ot.id} style={{background:"rgba(45,110,78,.05)",borderRadius:6,padding:"8px 12px",marginBottom:6,fontSize:12,fontFamily:"'DM Mono'",display:"flex",justifyContent:"space-between"}}><span>{fmtTime(ot.clockIn)} – {fmtTime(ot.clockOut)}</span><span style={{color:"var(--purple)",fontWeight:600}}>{ot.duration}</span></div>)}</div>}
              {otAuth&&<div style={{marginTop:14}}><Btn variant="purple" fullWidth onClick={()=>onStartOT(selected)}><Zap size={18}/> Start Overtime</Btn><p style={{color:"var(--muted)",fontSize:12,textAlign:"center",marginTop:10}}>Overtime authorized by admin</p></div>}
              {!otAuth&&todayOTs.length===0&&<p style={{color:"var(--muted)",fontSize:13,textAlign:"center",marginTop:14}}>See you tomorrow! 👋</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Admin Login ───────────────────────────────────
function AdminLogin({onAuth,onBack}){
  const[pw,setPw]=useState("");const[show,setShow]=useState(false);const[err,setErr]=useState(false);
  const attempt=()=>{if(pw.trim()===ADMIN_PASSWORD)onAuth();else{setErr(true);setTimeout(()=>setErr(false),2200);}};
  return<div style={{minHeight:"100vh",background:"var(--navy)",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:24}}><button onClick={onBack} style={{position:"absolute",top:20,left:20,background:"none",border:"none",color:"var(--muted)",cursor:"pointer",display:"flex",alignItems:"center",gap:6,fontSize:14,fontFamily:"'DM Sans'"}}><ArrowLeft size={16}/> Back</button><div style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:16,padding:32,width:"100%",maxWidth:360}}><div style={{textAlign:"center",marginBottom:24}}><div style={{background:"rgba(141,206,170,.15)",borderRadius:14,padding:14,display:"inline-flex",marginBottom:12}}><Shield size={24} color="var(--green)"/></div><h2 style={{fontSize:20,fontWeight:700}}>Admin Access</h2><p style={{color:"var(--muted)",fontSize:13,marginTop:4}}>Enter your password to continue</p></div><div style={{position:"relative",marginBottom:14}}><input type={show?"text":"password"} value={pw} onChange={e=>setPw(e.target.value)} onKeyDown={e=>e.key==="Enter"&&attempt()} placeholder="Password" autoFocus style={{width:"100%",background:"var(--navy)",border:`1.5px solid ${err?"var(--red)":"var(--border)"}`,borderRadius:8,color:"var(--text)",padding:"12px 44px 12px 14px",fontSize:15,fontFamily:"'DM Sans'",outline:"none"}}/><button onClick={()=>setShow(!show)} style={{position:"absolute",right:12,top:"50%",transform:"translateY(-50%)",background:"none",border:"none",color:"var(--muted)",cursor:"pointer"}}>{show?<EyeOff size={16}/>:<Eye size={16}/>}</button></div>{err&&<p style={{color:"var(--red)",fontSize:13,marginBottom:12,textAlign:"center"}}>Incorrect password.</p>}<Btn variant="green" fullWidth onClick={attempt}><Shield size={16}/> Enter Admin Panel</Btn></div></div>;
}

// ── Edit Modal ────────────────────────────────────
function EditModal({entry,employees,onSave,onClose}){
  const[dateStr,setDateStr]=useState(entry.date);const[clockInStr,setClockInStr]=useState(fmtTime(entry.clockIn));const[clockOutStr,setClockOutStr]=useState(fmtTime(entry.clockOut));
  const save=()=>{const inTs=laToUTC(dateStr,clockInStr),outTs=laToUTC(dateStr,clockOutStr);if(isNaN(inTs)||isNaN(outTs))return alert("Invalid time values");if(outTs<=inTs)return alert("Clock Out must be after Clock In");let w=outTs-inTs-(entry.breakMs||0);const emp=employees&&employees.find(e=>e.name===entry.employee);const regLimit=hrsToMs((emp&&emp.dailyLimitHours)||DEFAULT_LIMIT_HRS);if(entry.type==="overtime"&&w>OT_LIMIT_MS)w=OT_LIMIT_MS;if(entry.type==="regular"&&w>regLimit)w=regLimit;onSave({...entry,date:dateStr,clockIn:inTs,clockOut:outTs,duration:msToHMS(w)});};
  return<div style={{position:"fixed",inset:0,background:"rgba(0,0,0,.7)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:999,padding:20}}><div style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:16,padding:28,width:"100%",maxWidth:400}}><h3 style={{fontWeight:700,fontSize:17,marginBottom:4}}>Edit {entry.type==="overtime"?"Overtime":"Time"} Entry {entry.type==="overtime"&&<Zap size={16} color="var(--purple)" style={{verticalAlign:"middle"}}/>}</h3><p style={{color:"var(--muted)",fontSize:13,marginBottom:20}}>{entry.employee} • Times in {tzAbbr(entry.clockIn)}</p><div style={{display:"flex",flexDirection:"column",gap:14}}><Input label="Date" type="date" value={dateStr} onChange={e=>setDateStr(e.target.value)}/><Input label="Clock In" type="time" step="1" value={clockInStr} onChange={e=>setClockInStr(e.target.value)}/><Input label="Clock Out" type="time" step="1" value={clockOutStr} onChange={e=>setClockOutStr(e.target.value)}/></div><p style={{color:"var(--muted)",fontSize:11,marginTop:10}}>{entry.type==="overtime"?"Overtime is capped at 2 hours.":`Regular time is capped at ${((employees&&employees.find(e=>e.name===entry.employee)?.dailyLimitHours)||DEFAULT_LIMIT_HRS)} hours for this employee.`}</p><div style={{display:"flex",gap:10,marginTop:16}}><Btn variant="ghost" onClick={onClose} fullWidth>Cancel</Btn><Btn variant="primary" onClick={save} fullWidth>Save Changes</Btn></div></div></div>;
}

// ── Employee Management (with per-employee daily hrs) ──
function EmployeeManagement({employees,onAdd,onRemove,onSetPin,onSetDailyLimit}){
  const[newName,setNewName]=useState("");const[newPin,setNewPin]=useState("");const[newHrs,setNewHrs]=useState(8);const[pinErr,setPinErr]=useState("");
  const[removeId,setRemoveId]=useState(null);const[editPinId,setEditPinId]=useState(null);const[pinInput,setPinInput]=useState("");
  const[editHrsId,setEditHrsId]=useState(null);const[hrsInput,setHrsInput]=useState(8);
  const validPin=(p)=>/^\d{4}$/.test(p);
  const add=()=>{const name=newName.trim();if(!name)return;if(!validPin(newPin)){setPinErr("PIN must be exactly 4 digits");return;}if(employees.some(e=>e.name.toLowerCase()===name.toLowerCase())){setPinErr("Employee already exists");return;}onAdd(name,newPin,newHrs);setNewName("");setNewPin("");setNewHrs(8);setPinErr("");};
  const savePin=(id)=>{if(!validPin(pinInput)){setPinErr("PIN must be exactly 4 digits");return;}onSetPin(id,pinInput);setEditPinId(null);setPinInput("");setPinErr("");};
  const saveHrs=(id)=>{onSetDailyLimit(id,hrsInput);setEditHrsId(null);};
  const ss={background:"var(--navy)",border:"1.5px solid var(--border)",borderRadius:8,color:"var(--text)",padding:"9px 12px",fontSize:13,fontFamily:"'DM Sans'",outline:"none"};
  return(
    <div>
      {removeId&&<div style={{position:"fixed",inset:0,background:"rgba(0,0,0,.7)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:999,padding:20}}><div style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:16,padding:28,width:"100%",maxWidth:360,textAlign:"center"}}><AlertCircle size={32} color="var(--amber)" style={{marginBottom:12}}/><h3 style={{fontWeight:700,marginBottom:8}}>Remove Employee?</h3><p style={{color:"var(--muted)",fontSize:13,marginBottom:8}}>{employees.find(e=>e.id===removeId)?.name} will be removed.</p><p style={{color:"var(--muted)",fontSize:12,marginBottom:20}}>Their time entries will <strong style={{color:"var(--text)"}}>remain</strong> in the records.</p><div style={{display:"flex",gap:10}}><Btn variant="ghost" fullWidth onClick={()=>setRemoveId(null)}>Cancel</Btn><Btn variant="red" fullWidth onClick={()=>{onRemove(removeId);setRemoveId(null);}}>Remove</Btn></div></div></div>}
      <div style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:12,padding:16,marginBottom:16}}>
        <div style={{fontSize:12,fontWeight:700,color:"var(--muted)",textTransform:"uppercase",letterSpacing:.8,marginBottom:12,display:"flex",alignItems:"center",gap:8}}><Users size={14}/> Manage Employees ({employees.length})</div>
        <div style={{marginBottom:14}}>
          <div className="tt-row-wrap" style={{display:"flex",gap:8,marginBottom:6}}>
            <input type="text" value={newName} onChange={e=>setNewName(e.target.value)} onKeyDown={e=>e.key==="Enter"&&add()} placeholder="Full name" style={{flex:3,background:"var(--navy)",border:`1.5px solid ${pinErr?"var(--red)":"var(--border)"}`,borderRadius:8,color:"var(--text)",padding:"10px 14px",fontSize:14,fontFamily:"'DM Sans'",outline:"none"}}/>
            <input type="text" value={newPin} onChange={e=>{setNewPin(e.target.value.replace(/\D/g,""));setPinErr("");}} placeholder="PIN" maxLength={4} style={{width:70,background:"var(--navy)",border:`1.5px solid ${pinErr?"var(--red)":"var(--border)"}`,borderRadius:8,color:"var(--text)",padding:"10px 10px",fontSize:14,fontFamily:"'DM Mono'",outline:"none",textAlign:"center",letterSpacing:4}}/>
            <select value={newHrs} onChange={e=>setNewHrs(Number(e.target.value))} style={{...ss,width:80}}>
              {[4,5,6,7,8,9,10,11,12].map(h=><option key={h} value={h}>{h}h</option>)}
            </select>
            <Btn variant="primary" size="sm" onClick={add} disabled={!newName.trim()||newPin.length!==4}><UserPlus size={14}/> Add</Btn>
          </div>
          <p style={{fontSize:11,color:pinErr?"var(--red)":"var(--muted)"}}>{pinErr||"PIN = 4 digits • Daily hrs = shift length for this employee"}</p>
        </div>
        {employees.length===0?<p style={{color:"var(--muted)",fontSize:13,textAlign:"center",padding:"20px 0"}}>No employees yet.</p>:(
          <div style={{display:"flex",flexDirection:"column",gap:6,maxHeight:400,overflowY:"auto"}}>
            {employees.map(emp=>{
              const hrs=emp.dailyLimitHours||DEFAULT_LIMIT_HRS;
              return(
                <div key={emp.id} style={{background:"var(--navy)",borderRadius:8,padding:"10px 14px"}}>
                  <div className="tt-emprow" style={{display:"flex",alignItems:"center",justifyContent:"space-between"}}>
                    <div>
                      <div style={{fontSize:13,fontWeight:600}}>{emp.name}</div>
                      <div style={{fontSize:11,marginTop:3,display:"flex",alignItems:"center",gap:12,color:"var(--muted)",flexWrap:"wrap"}}>
                        <span style={{display:"flex",alignItems:"center",gap:4}}><Lock size={10}/>{emp.pin?<span style={{fontFamily:"'DM Mono'",color:"var(--accent)",fontWeight:600,letterSpacing:3}}>PIN: {emp.pin}</span>:<span style={{color:"var(--amber)"}}>⚠ No PIN</span>}</span>
                        <span style={{display:"flex",alignItems:"center",gap:4}}><Timer size={10}/><span style={{color:"var(--green)",fontWeight:600}}>{hrs}h/day</span></span>
                      </div>
                    </div>
                    <div className="tt-emprow-actions" style={{display:"flex",gap:5,flexWrap:"wrap",justifyContent:"flex-end"}}>
                      <button onClick={()=>{setEditPinId(emp.id);setPinInput("");setPinErr("");setEditHrsId(null);}} style={{background:"rgba(225,142,43,.15)",border:"none",borderRadius:6,padding:"5px 8px",cursor:"pointer",color:"var(--accent)",fontSize:11,fontWeight:600,fontFamily:"'DM Sans'"}}>{emp.pin?"PIN":"Set PIN"}</button>
                      <button onClick={()=>{setEditHrsId(emp.id);setHrsInput(hrs);setEditPinId(null);setPinErr("");}} style={{background:"rgba(141,206,170,.15)",border:"none",borderRadius:6,padding:"5px 8px",cursor:"pointer",color:"var(--green)",fontSize:11,fontWeight:600,fontFamily:"'DM Sans'"}}>Hrs</button>
                      <button onClick={()=>setRemoveId(emp.id)} style={{background:"rgba(192,57,43,.15)",border:"none",borderRadius:6,padding:"5px 8px",cursor:"pointer",color:"var(--red)",display:"flex",alignItems:"center"}}><X size={13}/></button>
                    </div>
                  </div>
                  {editPinId===emp.id&&(
                    <div style={{marginTop:10}}>
                      <div style={{display:"flex",gap:8,marginBottom:6}}>
                        <input type="text" value={pinInput} onChange={e=>{setPinInput(e.target.value.replace(/\D/g,""));setPinErr("");}} placeholder="New PIN" maxLength={4} autoFocus style={{flex:1,background:"var(--card)",border:`1.5px solid ${pinErr?"var(--red)":"var(--border)"}`,borderRadius:8,color:"var(--text)",padding:"8px 12px",fontSize:16,fontFamily:"'DM Mono'",outline:"none",textAlign:"center",letterSpacing:6}}/>
                        <Btn variant="primary" size="sm" onClick={()=>savePin(emp.id)} disabled={pinInput.length!==4}>Save</Btn>
                        <Btn variant="ghost" size="sm" onClick={()=>{setEditPinId(null);setPinErr("");}}>Cancel</Btn>
                      </div>
                      {pinErr&&<p style={{fontSize:11,color:"var(--red)"}}>{pinErr}</p>}
                    </div>
                  )}
                  {editHrsId===emp.id&&(
                    <div style={{marginTop:10,display:"flex",gap:8,alignItems:"center"}}>
                      <label style={{fontSize:12,color:"var(--muted)",whiteSpace:"nowrap"}}>Daily shift:</label>
                      <select value={hrsInput} onChange={e=>setHrsInput(Number(e.target.value))} style={{flex:1,background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:8,color:"var(--text)",padding:"8px 12px",fontSize:14,fontFamily:"'DM Sans'",outline:"none"}}>
                        {[4,5,6,7,8,9,10,11,12].map(h=><option key={h} value={h}>{h} hours/day</option>)}
                      </select>
                      <Btn variant="green" size="sm" onClick={()=>saveHrs(emp.id)}>Save</Btn>
                      <Btn variant="ghost" size="sm" onClick={()=>setEditHrsId(null)}>Cancel</Btn>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Admin Clock Control ───────────────────────────
function AdminClockControl({employees,activeSessions,onAdminClockIn,onAdminClockOut}){
  const[,setTick]=useState(0);useEffect(()=>{const i=setInterval(()=>setTick(x=>x+1),1000);return()=>clearInterval(i);},[]);
  const[selEmployee,setSelEmployee]=useState("");const[sessionType,setSessionType]=useState("regular");
  const activeList=Object.entries(activeSessions).filter(([,s])=>s);
  const inactiveEmployees=employees.filter(emp=>!activeSessions[emp.name]);
  const ss={background:"var(--navy)",border:"1.5px solid var(--border)",borderRadius:8,color:"var(--text)",padding:"9px 12px",fontSize:13,fontFamily:"'DM Sans'",outline:"none"};
  return(
    <div style={{background:"var(--card)",border:"1.5px solid rgba(225,142,43,.4)",borderRadius:12,padding:16,marginBottom:16}}>
      <div style={{fontSize:12,fontWeight:700,color:"var(--muted)",textTransform:"uppercase",letterSpacing:.8,marginBottom:14,display:"flex",alignItems:"center",gap:8}}><Timer size={14} color="var(--accent)"/> Admin Clock Control</div>
      {activeList.length>0&&(
        <div style={{marginBottom:16}}>
          <p style={{fontSize:11,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.6,marginBottom:8}}>Currently clocked in — click to clock out</p>
          <div style={{display:"flex",flexDirection:"column",gap:8}}>
            {activeList.map(([name,s])=>{
              const w=workedMs(s);const isOT=s.type==="overtime";
              const limit=isOT?OT_LIMIT_MS:sessLimitMs(s);
              return<div key={name} style={{display:"flex",alignItems:"center",background:"var(--navy)",borderRadius:8,padding:"10px 14px",gap:12}}>
                <div style={{width:8,height:8,borderRadius:"50%",background:isOT?"var(--purple)":s.status==="paused"?"var(--amber)":"var(--green)",flexShrink:0}}/>
                <div style={{flex:1}}>
                  <div style={{fontWeight:600,fontSize:13}}>{name}</div>
                  <div style={{fontSize:11,color:"var(--muted)",fontFamily:"'DM Mono'",marginTop:2}}>{isOT?"⚡ OT":s.status==="paused"?"On break":"Working"} • {msToHMS(w)} / {msToHMS(limit)}</div>
                </div>
                <Btn variant="red" size="sm" onClick={()=>onAdminClockOut(name)}><LogOut size={13}/> Clock Out</Btn>
              </div>;
            })}
          </div>
        </div>
      )}
      {activeList.length>0&&<div style={{borderTop:"1px solid var(--border)",marginBottom:14}}/>}
      <p style={{fontSize:11,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.6,marginBottom:8}}>Clock in an employee manually</p>
      {inactiveEmployees.length===0?<p style={{color:"var(--muted)",fontSize:13}}>All employees are currently clocked in.</p>:(
        <div>
          <div style={{display:"flex",gap:8,alignItems:"flex-end"}}>
            <div style={{flex:2}}><label style={{fontSize:10,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.6,display:"block",marginBottom:5}}>Employee</label><select value={selEmployee} onChange={e=>setSelEmployee(e.target.value)} style={{...ss,width:"100%"}}><option value="">Select employee…</option>{inactiveEmployees.map(e=><option key={e.id} value={e.name}>{e.name}</option>)}</select></div>
            <div style={{flex:1}}><label style={{fontSize:10,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.6,display:"block",marginBottom:5}}>Session type</label><select value={sessionType} onChange={e=>setSessionType(e.target.value)} style={ss}><option value="regular">Regular shift</option><option value="overtime">Overtime</option></select></div>
            <Btn variant="green" size="sm" onClick={()=>{onAdminClockIn(selEmployee,sessionType);setSelEmployee("");setSessionType("regular");}} disabled={!selEmployee}><LogIn size={13}/> Clock In</Btn>
          </div>
          <p style={{fontSize:11,color:"var(--muted)",marginTop:8}}>OT clock-in auto-authorizes overtime for that employee.</p>
        </div>
      )}
    </div>
  );
}

// ── Mark Absent Form ──────────────────────────────
function MarkAbsentForm({employees,onMarkAbsent}){
  const[empName,setEmpName]=useState("");const[date,setDate]=useState(todayLA());const[leaveType,setLeaveType]=useState("absent");
  const submit=()=>{if(!empName||!date)return;onMarkAbsent(empName,date,leaveType);setEmpName("");setDate(todayLA());setLeaveType("absent");};
  const selStyle={width:"100%",background:"var(--navy)",border:"1.5px solid var(--border)",borderRadius:8,padding:"9px 12px",fontSize:13,fontFamily:"'DM Sans'"};
  return(
    <div style={{background:"var(--card)",border:"1.5px solid rgba(192,57,43,.4)",borderRadius:12,padding:16,marginBottom:16}}>
      <div style={{fontSize:12,fontWeight:700,color:"var(--muted)",textTransform:"uppercase",letterSpacing:.8,marginBottom:12,display:"flex",alignItems:"center",gap:8}}><UserX size={14} color="var(--red)"/> Mark Leave / Absent</div>
      <div className="tt-row-wrap" style={{display:"flex",gap:8,alignItems:"flex-end",flexWrap:"wrap"}}>
        <div style={{flex:2,minWidth:160}}><label style={{fontSize:10,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.6,display:"block",marginBottom:6}}>Employee</label><select value={empName} onChange={e=>setEmpName(e.target.value)} style={{...selStyle,color:empName?"var(--text)":"var(--muted)"}}><option value="">Select employee…</option>{employees.map(e=><option key={e.id} value={e.name}>{e.name}</option>)}</select></div>
        <div style={{flex:2,minWidth:160}}><label style={{fontSize:10,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.6,display:"block",marginBottom:6}}>Leave Type</label><select value={leaveType} onChange={e=>setLeaveType(e.target.value)} style={{...selStyle,color:"var(--text)"}}>{LEAVE_TYPES.map(t=><option key={t.key} value={t.key}>{t.label}</option>)}</select></div>
        <div style={{flex:1,minWidth:130}}><label style={{fontSize:10,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.6,display:"block",marginBottom:6}}>Date</label><input type="date" value={date} onChange={e=>setDate(e.target.value)} style={{...selStyle,fontFamily:"'DM Mono'",color:"var(--text)",outline:"none"}}/></div>
        <Btn variant="red" size="sm" onClick={submit} disabled={!empName||!date}><UserX size={14}/> Mark</Btn>
      </div>
      <p style={{fontSize:11,color:"var(--muted)",marginTop:8}}>Employee won't be able to clock in on the marked date. Click 🗑️ in Time Entries to remove.</p>
    </div>
  );
}

// ── Entries Table ─────────────────────────────────
function EntriesTable({entries,type,onEdit,onDelete,onToggleOT}){
  const isOT=type==="overtime";
  if(entries.length===0)return<div style={{padding:"48px 20px",textAlign:"center",color:"var(--muted)"}}>{isOT?<Zap size={32} style={{marginBottom:12,opacity:.4}}/>:<CalendarDays size={32} style={{marginBottom:12,opacity:.4}}/>}<p style={{fontSize:14}}>No {isOT?"overtime":"regular"} entries found{isOT&&" yet"}.</p></div>;
  return<div style={{overflowX:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",fontSize:13}}><thead><tr style={{background:"rgba(0,0,0,.03)"}}>{["Employee","Date","Clock In","Clock Out","Break","Total",...(isOT?[]:["Auth OT"]),"Actions"].map((h,i)=><th key={i} style={{padding:"10px 14px",textAlign:"left",color:"var(--muted)",fontWeight:600,fontSize:11,textTransform:"uppercase",letterSpacing:.7,whiteSpace:"nowrap",borderBottom:"1px solid var(--border)"}}>{h}</th>)}</tr></thead><tbody>{entries.map((e,i)=>{const isAbsent=e.type==="absent";const li=leaveInfo(e);return<tr key={e.id} style={{borderBottom:i<entries.length-1?"1px solid var(--border)":"none",background:isAbsent?li.color+"14":"transparent"}}><td style={{padding:"12px 14px",fontWeight:600}}>{e.employee}</td><td style={{padding:"12px 14px",color:"var(--muted)"}}>{prettyDate(e.date)}</td>{isAbsent?<><td colSpan={4} style={{padding:"12px 14px",textAlign:"center"}}><span style={{background:li.color+"22",color:li.color,padding:"4px 14px",borderRadius:20,fontWeight:700,fontSize:12,display:"inline-flex",alignItems:"center",gap:6}}><UserX size={13}/> {li.short}</span></td>{!isOT&&<td style={{padding:"12px 14px"}}/>}<td style={{padding:"12px 14px"}}><button onClick={()=>onDelete(e.id)} style={{background:"rgba(192,57,43,.15)",border:"none",borderRadius:6,padding:"6px 8px",cursor:"pointer",color:"var(--red)"}}><Trash2 size={13}/></button></td></>:<><td style={{padding:"12px 14px",fontFamily:"'DM Mono'",color:"var(--green)"}}>{fmtTime(e.clockIn)}</td><td style={{padding:"12px 14px",fontFamily:"'DM Mono'",color:"var(--red)"}}>{fmtTime(e.clockOut)}</td><td style={{padding:"12px 14px",fontFamily:"'DM Mono'",color:"var(--amber)"}}>{msToHMS(e.breakMs||0)}</td><td style={{padding:"12px 14px",fontFamily:"'DM Mono'",fontWeight:600,color:isOT?"var(--purple)":"var(--accent)"}}>{e.duration}</td>{!isOT&&<td style={{padding:"12px 14px"}}><button onClick={()=>onToggleOT(e.id)} style={{background:e.otAuthorized?"rgba(45,110,78,.2)":"var(--idle-bg)",border:e.otAuthorized?"1.5px solid var(--purple)":"1.5px solid transparent",borderRadius:6,padding:"5px 10px",cursor:"pointer",color:e.otAuthorized?"var(--purple)":"var(--idle-fg)",fontFamily:"'DM Sans'",fontSize:11,fontWeight:700,display:"inline-flex",alignItems:"center",gap:4}}>{e.otAuthorized?<><Zap size={11}/> ON</>:"OFF"}</button></td>}<td style={{padding:"12px 14px"}}><div style={{display:"flex",gap:6}}><button onClick={()=>onEdit(e)} style={{background:"rgba(225,142,43,.15)",border:"none",borderRadius:6,padding:"6px 8px",cursor:"pointer",color:"var(--accent)"}}><Edit2 size={13}/></button><button onClick={()=>onDelete(e.id)} style={{background:"rgba(192,57,43,.15)",border:"none",borderRadius:6,padding:"6px 8px",cursor:"pointer",color:"var(--red)"}}><Trash2 size={13}/></button></div></td></>}</tr>;})}</tbody></table></div>;
}

// ── Admin Dashboard ───────────────────────────────
function BackfillForm({employees,onBackfill}){
  const[open,setOpen]=useState(false);
  useEffect(()=>{
    let buf="";const SECRET="backfill";
    const onKey=(e)=>{
      if(e.target&&(e.target.tagName==="INPUT"||e.target.tagName==="SELECT"||e.target.tagName==="TEXTAREA"))return;
      if(e.key&&e.key.length===1){buf=(buf+e.key.toLowerCase()).slice(-SECRET.length);if(buf===SECRET)setOpen(o=>!o);}
    };
    window.addEventListener("keydown",onKey);
    return()=>window.removeEventListener("keydown",onKey);
  },[]);
  const[empName,setEmpName]=useState("");
  const[startDate,setStartDate]=useState("");
  const[endDate,setEndDate]=useState("");
  const[inFrom,setInFrom]=useState("08:00:00");
  const[inTo,setInTo]=useState("10:00:00");
  const[outFrom,setOutFrom]=useState("17:00:00");
  const[outTo,setOutTo]=useState("18:00:00");
  const[skipWeekends,setSkipWeekends]=useState(true);
  const[vary,setVary]=useState(true);
  const[busy,setBusy]=useState(false);
  const selStyle={width:"100%",background:"var(--navy)",border:"1.5px solid var(--border)",borderRadius:8,padding:"9px 12px",fontSize:13,fontFamily:"'DM Sans'",color:"var(--text)"};
  const labelStyle={fontSize:10,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.6,display:"block",marginBottom:5};
  const submit=async()=>{
    if(!empName||!startDate||!endDate||busy)return;
    setBusy(true);
    await onBackfill({empName,startDate,endDate,inFrom,inTo,outFrom,outTo,skipWeekends});
    setBusy(false);
  };
  if(!open){return null;}
  return(
    <div style={{background:"var(--card)",border:"1.5px solid rgba(45,110,78,.4)",borderRadius:12,padding:16,marginBottom:16}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:6}}>
        <div style={{fontSize:12,fontWeight:700,color:"var(--muted)",textTransform:"uppercase",letterSpacing:.8,display:"flex",alignItems:"center",gap:8}}><CalendarDays size={14} color="var(--purple)"/> Backfill Missing Days</div>
        <button onClick={()=>setOpen(false)} style={{background:"none",border:"none",color:"var(--muted)",fontSize:11,cursor:"pointer",fontFamily:"'DM Sans'"}}>✕ close</button>
      </div>
      <p style={{fontSize:11,color:"var(--muted)",marginBottom:12}}>Adds regular entries for a date range. Each day gets a random clock-in &amp; clock-out within the ranges below. Skips any day that already has an entry, so it's safe to re-run.</p>
      <div style={{display:"flex",flexDirection:"column",gap:10}}>
        <div><label style={labelStyle}>Employee</label><select value={empName} onChange={e=>setEmpName(e.target.value)} style={{...selStyle,color:empName?"var(--text)":"var(--muted)"}}><option value="">Select employee…</option>{employees.map(e=><option key={e.id} value={e.name}>{e.name}</option>)}</select></div>
        <div className="tt-row-wrap" style={{display:"flex",gap:8}}>
          <div style={{flex:1}}><label style={labelStyle}>From date</label><input type="date" value={startDate} onChange={e=>setStartDate(e.target.value)} style={{...selStyle,fontFamily:"'DM Mono'"}}/></div>
          <div style={{flex:1}}><label style={labelStyle}>To date</label><input type="date" value={endDate} onChange={e=>setEndDate(e.target.value)} style={{...selStyle,fontFamily:"'DM Mono'"}}/></div>
        </div>
        <div><label style={labelStyle}>Clock in — random between</label>
          <div className="tt-row-wrap" style={{display:"flex",gap:8,alignItems:"center"}}>
            <input type="time" step="1" value={inFrom} onChange={e=>setInFrom(e.target.value)} style={{...selStyle,fontFamily:"'DM Mono'"}}/>
            <span style={{color:"var(--muted)",fontSize:12}}>to</span>
            <input type="time" step="1" value={inTo} onChange={e=>setInTo(e.target.value)} style={{...selStyle,fontFamily:"'DM Mono'"}}/>
          </div>
        </div>
        <div><label style={labelStyle}>Clock out — random between</label>
          <div className="tt-row-wrap" style={{display:"flex",gap:8,alignItems:"center"}}>
            <input type="time" step="1" value={outFrom} onChange={e=>setOutFrom(e.target.value)} style={{...selStyle,fontFamily:"'DM Mono'"}}/>
            <span style={{color:"var(--muted)",fontSize:12}}>to</span>
            <input type="time" step="1" value={outTo} onChange={e=>setOutTo(e.target.value)} style={{...selStyle,fontFamily:"'DM Mono'"}}/>
          </div>
        </div>
        <div style={{display:"flex",gap:16,flexWrap:"wrap"}}>
          <label style={{display:"flex",alignItems:"center",gap:7,fontSize:12,color:"var(--text)",cursor:"pointer"}}><input type="checkbox" checked={skipWeekends} onChange={e=>setSkipWeekends(e.target.checked)} style={{width:16,height:16,cursor:"pointer"}}/> Skip weekends (Sat/Sun)</label>
        </div>
        <Btn variant="purple" fullWidth onClick={submit} disabled={busy||!empName||!startDate||!endDate}><CalendarDays size={16}/> {busy?"Adding entries…":"Backfill Entries"}</Btn>
      </div>
    </div>
  );
}

function AdminDashboard({employees,activeSessions,onSaveEntry,onDeleteEntry,onToggleEntryOT,onAddEmployee,onRemoveEmployee,onSetPin,onSetDailyLimit,onMarkAbsent,onBackfill,onAdminClockIn,onAdminClockOut,onBack}){
  const defaultStart=new Date(Date.now()-30*24*60*60*1000).toLocaleDateString("en-CA",{timeZone:TZ});
  const[filterEmp,setFilterEmp]=useState("all");const[filterStart,setFilterStart]=useState(defaultStart);const[filterEnd,setFilterEnd]=useState("");
  const[editEntry,setEditEntry]=useState(null);const[toast,setToast]=useState(null);const[delConfirm,setDelConfirm]=useState(null);
  const[entries,setEntries]=useState([]);const[loading,setLoading]=useState(true);
  const showToast=(msg,type="success")=>{setToast({msg,type});setTimeout(()=>setToast(null),3000);};
  useEffect(()=>{setLoading(true);const c=[];if(filterStart)c.push(where("date",">=",filterStart));if(filterEnd)c.push(where("date","<=",filterEnd));const q=c.length?query(collection(db,"entries"),...c):collection(db,"entries");return onSnapshot(q,snap=>{setEntries(snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>b.date.localeCompare(a.date)||(b.clockIn||0)-(a.clockIn||0)));setLoading(false);},()=>setLoading(false));},[filterStart,filterEnd]);
  const filtered=entries.filter(e=>filterEmp==="all"||e.employee===filterEmp);
  const regular=filtered.filter(e=>e.type==="regular"),ot=filtered.filter(e=>e.type==="overtime"),absent=filtered.filter(e=>e.type==="absent");
  const timeTable=filtered.filter(e=>e.type==="regular"||e.type==="absent").sort((a,b)=>b.date.localeCompare(a.date)||(b.clockIn||0)-(a.clockIn||0));
  const handleExport=()=>{
    const period=filterStart&&filterEnd?`${prettyDate(filterStart)} – ${prettyDate(filterEnd)}`:filterStart?`From ${prettyDate(filterStart)}`:"All Dates";
    const empLabel=filterEmp==="all"?"All Employees":filterEmp;
    const regRows=regular.map(e=>`<tr><td>${e.employee}</td><td>${prettyDate(e.date)}</td><td>${fmtTime(e.clockIn)}</td><td>${fmtTime(e.clockOut)}</td><td>${msToHMS(e.breakMs||0)}</td><td style="font-weight:600">${e.duration}</td></tr>`).join("");
    const otRows=ot.map(e=>`<tr><td>${e.employee}</td><td>${prettyDate(e.date)}</td><td>${fmtTime(e.clockIn)}</td><td>${fmtTime(e.clockOut)}</td><td>${msToHMS(e.breakMs||0)}</td><td style="font-weight:600;color:#7c3aed">${e.duration}</td></tr>`).join("");
    const absRows=absent.map(e=>{const li=leaveInfo(e);return`<tr style="background:#fdf2ee"><td>${e.employee}</td><td>${prettyDate(e.date)}</td><td colspan="4" style="text-align:center;color:${li.color};font-weight:700">${li.short}</td></tr>`;}).join("");
    const html=`<!DOCTYPE html><html><head><title>Time Report</title><style>body{font-family:Helvetica,Arial,sans-serif;padding:40px;color:#111}h1{font-size:22px;font-weight:700;margin-bottom:4px}h2{font-size:16px;font-weight:700;margin-top:28px;margin-bottom:10px;padding-bottom:6px;border-bottom:2px solid #0f1117}h2.ot{color:#7c3aed;border-bottom-color:#7c3aed}h2.abs{color:#c53030;border-bottom-color:#c53030}.meta{color:#555;font-size:13px;margin-bottom:6px}.badge{display:inline-block;background:#0f1117;color:#fff;padding:3px 10px;border-radius:20px;font-size:12px;font-weight:600;margin-bottom:18px}table{width:100%;border-collapse:collapse;font-size:13px;margin-bottom:8px}th{background:#0f1117;color:#fff;padding:10px 12px;text-align:left}th.ot{background:#7c3aed}th.abs{background:#c53030}td{padding:9px 12px;border-bottom:1px solid #eee}tr:nth-child(even) td{background:#f8f8f8}.sum{margin-top:8px;font-size:13px;color:#444;display:flex;gap:24px}.sum span{font-weight:700;color:#0f1117}.empty{color:#999;font-style:italic;padding:12px 0}.footer{margin-top:24px;font-size:11px;color:#999;border-top:1px solid #eee;padding-top:12px}</style></head><body><h1>Employee Time Report</h1><div class="meta">Period: <strong>${period}</strong> | Employee: <strong>${empLabel}</strong> | Timezone: <strong>${tzAbbr(Date.now())} (Los Angeles)</strong></div><div class="badge">Generated: ${new Date().toLocaleString("en-US",{timeZone:TZ})}</div><h2>Regular Time Entries</h2>${regular.length>0?`<table><thead><tr><th>Employee</th><th>Date</th><th>Clock In</th><th>Clock Out</th><th>Break</th><th>Total</th></tr></thead><tbody>${regRows}</tbody></table><div class="sum"><div>Entries: <span>${regular.length}</span></div><div>Total Hours: <span>${fmtTotal(sumMs(regular))}</span></div></div>`:'<p class="empty">No regular entries in this period.</p>'}<h2 class="abs">Leave / Absent Records</h2>${absent.length>0?`<table><thead><tr><th class="abs">Employee</th><th class="abs">Date</th><th class="abs" colspan="4">Status</th></tr></thead><tbody>${absRows}</tbody></table><div class="sum"><div>Absent Records: <span>${absent.length}</span></div></div>`:'<p class="empty">No absent records.</p>'}<h2 class="ot">Overtime Entries</h2>${ot.length>0?`<table><thead><tr><th class="ot">Employee</th><th class="ot">Date</th><th class="ot">Clock In</th><th class="ot">Clock Out</th><th class="ot">Break</th><th class="ot">Total</th></tr></thead><tbody>${otRows}</tbody></table><div class="sum"><div>OT Entries: <span>${ot.length}</span></div><div>OT Hours: <span style="color:#7c3aed">${fmtTotal(sumMs(ot))}</span></div></div>`:'<p class="empty">No overtime entries.</p>'}<div class="footer">All times in PST/PDT (Los Angeles, California) • Regular: ${fmtTotal(sumMs(regular))} • OT: ${fmtTotal(sumMs(ot))} • Absent: ${absent.length} day(s)</div></body></html>`;
    const w=window.open("","_blank");if(!w){alert("Please allow popups");return;}w.document.write(html);w.document.close();setTimeout(()=>w.print(),600);
  };
  const handleCSV=()=>{
    const period=filterStart&&filterEnd?`${prettyDate(filterStart)} - ${prettyDate(filterEnd)}`:filterStart?`From ${prettyDate(filterStart)}`:"All Dates";
    const empLabel=filterEmp==="all"?"All Employees":filterEmp;
    const rows=[["Employee Time Report"],["Period",period],["Employee",empLabel],["Timezone",tzAbbr(Date.now())+" (Los Angeles)"],["Generated",new Date().toLocaleString("en-US",{timeZone:TZ})],[]];
    rows.push(["REGULAR TIME ENTRIES"]);rows.push(["Employee","Date","Clock In","Clock Out","Break","Total"]);
    regular.forEach(e=>rows.push([e.employee,prettyDate(e.date),fmtTime(e.clockIn),fmtTime(e.clockOut),msToHMS(e.breakMs||0),e.duration]));
    rows.push([]);rows.push(["LEAVE / ABSENT RECORDS"]);rows.push(["Employee","Date","Type"]);
    absent.forEach(e=>rows.push([e.employee,prettyDate(e.date),leaveInfo(e).label]));
    rows.push([]);rows.push(["OVERTIME ENTRIES"]);rows.push(["Employee","Date","Clock In","Clock Out","Break","Total"]);
    ot.forEach(e=>rows.push([e.employee,prettyDate(e.date),fmtTime(e.clockIn),fmtTime(e.clockOut),msToHMS(e.breakMs||0),e.duration]));
    downloadCSV(`time_report_${todayLA()}.csv`,rows);
  };
  return(
    <div className="tt-admin-pad" style={{minHeight:"100vh",background:"var(--navy)",padding:20}}>
      {toast&&<Toast {...toast}/>}
      {editEntry&&<EditModal entry={editEntry} employees={employees} onSave={u=>{onSaveEntry(u);setEditEntry(null);showToast("Entry updated");}} onClose={()=>setEditEntry(null)}/>}
      {delConfirm&&<div style={{position:"fixed",inset:0,background:"rgba(0,0,0,.7)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:999,padding:20}}><div style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:16,padding:28,width:"100%",maxWidth:360,textAlign:"center"}}><AlertCircle size={32} color="var(--red)" style={{marginBottom:12}}/><h3 style={{fontWeight:700,marginBottom:8}}>Delete Entry?</h3><p style={{color:"var(--muted)",fontSize:13,marginBottom:20}}>This action cannot be undone.</p><div style={{display:"flex",gap:10}}><Btn variant="ghost" fullWidth onClick={()=>setDelConfirm(null)}>Cancel</Btn><Btn variant="red" fullWidth onClick={()=>{onDeleteEntry(delConfirm);setDelConfirm(null);showToast("Entry deleted","error");}}>Delete</Btn></div></div></div>}
      <div style={{maxWidth:1100,margin:"0 auto"}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:24}}>
          <div style={{display:"flex",alignItems:"center",gap:12}}>
            <button onClick={onBack} style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:8,color:"var(--muted)",cursor:"pointer",display:"flex",padding:8}}><ArrowLeft size={18}/></button>
            <div><h1 style={{fontSize:20,fontWeight:700}}>Admin Dashboard</h1><p style={{color:"var(--muted)",fontSize:12}}>{new Date().toLocaleDateString("en-US",{timeZone:TZ,weekday:"long",year:"numeric",month:"long",day:"numeric"})} • {tzAbbr(Date.now())}</p></div>
          </div>
          <div style={{display:"flex",alignItems:"center",gap:12}}>
            <a href="https://github.com/algerpartnershhci/timetrack-vas/blob/main/src/App.jsx" target="_blank" rel="noopener noreferrer" style={{fontSize:11,color:"var(--muted)",textDecoration:"none"}}>⚙️ Change password</a>
            <Btn variant="outline" onClick={handleExport} size="sm"><Download size={15}/> Export PDF</Btn><Btn variant="green" onClick={handleCSV} size="sm"><Download size={15}/> CSV</Btn>
          </div>
        </div>
        <AdminClockControl employees={employees} activeSessions={activeSessions} onAdminClockIn={(name,type)=>onAdminClockIn(name,type,showToast)} onAdminClockOut={name=>onAdminClockOut(name,showToast)}/>
        <EmployeeManagement employees={employees} onAdd={(n,p,h)=>{onAddEmployee(n,p,h);showToast(`${n} added`);}} onRemove={id=>{onRemoveEmployee(id);showToast("Employee removed","warn");}} onSetPin={(id,p)=>{onSetPin(id,p);showToast("PIN updated");}} onSetDailyLimit={(id,h)=>{onSetDailyLimit(id,h);showToast(`Daily limit updated to ${h}h`);}}/>
        <MarkAbsentForm employees={employees} onMarkAbsent={(name,date,leaveType)=>onMarkAbsent(name,date,leaveType,showToast)}/>
        <BackfillForm employees={employees} onBackfill={(opts)=>onBackfill(opts,showToast)}/>
        <div className="tt-grid4" style={{marginBottom:20}}>
          {[["Regular",regular.length,"var(--accent)"],["Regular Hrs",fmtTotal(sumMs(regular)),"var(--green)"],["OT Entries",ot.length,"var(--purple)"],["Leave/Absent",absent.length,"var(--red)"]].map(([l,v,c])=>(
            <div key={l} style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:12,padding:"16px 20px"}}><div style={{fontSize:11,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.8,marginBottom:8}}>{l}</div><div style={{fontSize:24,fontWeight:700,color:c}}>{v}</div></div>
          ))}
        </div>
        <div style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:12,padding:16,marginBottom:16}}>
          <div style={{fontSize:12,fontWeight:600,color:"var(--muted)",textTransform:"uppercase",letterSpacing:.8,marginBottom:12}}>Filter Reports</div>
          <div className="tt-grid3">
            <div><label style={{fontSize:11,color:"var(--muted)",fontWeight:600,textTransform:"uppercase",letterSpacing:.6,display:"block",marginBottom:6}}>Employee</label><select value={filterEmp} onChange={e=>setFilterEmp(e.target.value)} style={{width:"100%",background:"var(--navy)",border:"1.5px solid var(--border)",borderRadius:8,color:"var(--text)",padding:"9px 12px",fontSize:13,fontFamily:"'DM Sans'"}}><option value="all">All Employees</option>{employees.map(e=><option key={e.id} value={e.name}>{e.name}</option>)}</select></div>
            <Input label="From Date" type="date" value={filterStart} onChange={e=>setFilterStart(e.target.value)}/>
            <Input label="To Date"   type="date" value={filterEnd}   onChange={e=>setFilterEnd(e.target.value)}/>
          </div>
          <p style={{marginTop:8,color:"var(--muted)",fontSize:11}}>Default shows last 30 days.</p>
        </div>
        {loading?<div style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:12,padding:48,textAlign:"center"}}><Loader2 size={24} color="var(--accent)" style={{animation:"spin 1s linear infinite",marginBottom:12}}/><p style={{color:"var(--muted)",fontSize:13}}>Loading entries…</p></div>:(
          <div>
            <div style={{background:"var(--card)",border:"1.5px solid var(--border)",borderRadius:12,overflow:"hidden",marginBottom:20}}>
              <div style={{padding:"14px 20px",borderBottom:"1px solid var(--border)",display:"flex",alignItems:"center",justifyContent:"space-between"}}><span style={{fontWeight:700,fontSize:14}}>Time Entries</span><div style={{display:"flex",alignItems:"center",gap:12}}>{absent.length>0&&<span style={{fontSize:11,color:"var(--red)",fontWeight:600}}>{absent.length} leave/absent</span>}<span style={{color:"var(--muted)",fontSize:13}}>{timeTable.length} record{timeTable.length!==1?"s":""}</span></div></div>
              <EntriesTable entries={timeTable} type="regular" onEdit={setEditEntry} onDelete={setDelConfirm} onToggleOT={id=>{onToggleEntryOT(id);showToast("OT authorization updated");}}/>
            </div>
            <div style={{background:"var(--card)",border:"1.5px solid var(--purple)",borderRadius:12,overflow:"hidden"}}>
              <div style={{padding:"14px 20px",borderBottom:"1px solid var(--border)",display:"flex",alignItems:"center",justifyContent:"space-between",background:"rgba(45,110,78,.05)"}}><span style={{fontWeight:700,fontSize:14,display:"flex",alignItems:"center",gap:8,color:"var(--purple)"}}><Zap size={15}/> Overtime Entries <span style={{fontSize:11,color:"var(--muted)",fontWeight:400}}>(2h max)</span></span><span style={{color:"var(--muted)",fontSize:13}}>{ot.length} record{ot.length!==1?"s":""}</span></div>
              <EntriesTable entries={ot} type="overtime" onEdit={setEditEntry} onDelete={setDelConfirm}/>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Root App ──────────────────────────────────────
export default function App(){
  const[view,setView]=useState("home");const[employees,setEmployees]=useState([]);const[activeSessions,setActiveSessions]=useState({});const[toast,setToast]=useState(null);const[loaded,setLoaded]=useState(false);
  const[theme,setTheme]=useState(()=>{try{return localStorage.getItem("tt-theme")||"light";}catch{return "light";}});
  useEffect(()=>{const bg=theme==="dark"?"#0f1117":"#ffffff";document.body.setAttribute("data-theme",theme);document.documentElement.setAttribute("data-theme",theme);document.documentElement.style.background=bg;document.body.style.background=bg;try{localStorage.setItem("tt-theme",theme);}catch{}},[theme]);
  const toggleTheme=()=>setTheme(t=>t==="light"?"dark":"light");
  useEffect(()=>{
    const unsubEmp=onSnapshot(query(collection(db,"employees"),orderBy("createdAt","asc")),snap=>{setEmployees(snap.docs.map(d=>({id:d.id,...d.data()})));setLoaded(true);},()=>setLoaded(true));
    const unsubAct=onSnapshot(collection(db,"activeSessions"),snap=>{const s={};snap.docs.forEach(d=>{s[d.id]=d.data();});setActiveSessions(s);});
    return()=>{unsubEmp();unsubAct();};
  },[]);
  const showToast=(msg,type="success")=>{setToast({msg,type});setTimeout(()=>setToast(null),3000);};
  const safe=async(fn,errMsg="Operation failed")=>{try{await fn();}catch(e){console.error(e);showToast(errMsg,"error");}};

  const handleAddEmployee    = (name,pin,hrs=DEFAULT_LIMIT_HRS) => safe(()=>addDoc(collection(db,"employees"),{name,pin,dailyLimitHours:hrs,createdAt:Date.now()}));
  const handleRemoveEmployee = (id)        => safe(()=>deleteDoc(doc(db,"employees",id)));
  const handleSetPin         = (id,pin)    => safe(()=>updateDoc(doc(db,"employees",id),{pin}));
  const handleSetDailyLimit  = (id,hrs)    => safe(()=>updateDoc(doc(db,"employees",id),{dailyLimitHours:hrs}));

  const handleMarkAbsent=async(name,date,leaveType="absent",showT)=>{
    if(typeof leaveType==="function"){showT=leaveType;leaveType="absent";}
    const info=LEAVE_TYPES.find(t=>t.key===leaveType)||LEAVE_TYPES[0];
    const{getDocs}=await import("firebase/firestore");
    const regCheck=await getDocs(query(collection(db,"entries"),where("employee","==",name),where("date","==",date),where("type","==","regular")));
    if(!regCheck.empty){showT(`${name.split(" ")[0]} already has a shift on ${prettyDate(date)}`,"error");return;}
    const absCheck=await getDocs(query(collection(db,"entries"),where("employee","==",name),where("date","==",date),where("type","==","absent")));
    if(!absCheck.empty){showT(`${name.split(" ")[0]} already has leave/absent on ${prettyDate(date)}`,"warn");return;}
    await safe(()=>addDoc(collection(db,"entries"),{type:"absent",leaveType,employee:name,date,markedAt:Date.now()}));
    showT(`${name.split(" ")[0]}: ${info.label} on ${prettyDate(date)}`,"warn");
  };

  const handleBackfill=async({empName,startDate,endDate,inFrom,inTo,outFrom,outTo,skipWeekends},showT)=>{
    if(!empName||!startDate||!endDate)return;
    const{getDocs}=await import("firebase/firestore");
    const emp=employees.find(e=>e.name===empName);
    const limitMs=hrsToMs((emp&&emp.dailyLimitHours)||DEFAULT_LIMIT_HRS);
    // Existing dates for this employee, to skip
    const existSnap=await getDocs(query(collection(db,"entries"),where("employee","==",empName)));
    const taken=new Set(existSnap.docs.map(d=>d.data().date));
    // Build date list
    const start=new Date(startDate+"T12:00:00");const end=new Date(endDate+"T12:00:00");
    if(isNaN(start)||isNaN(end)||end<start){showT("Invalid date range","error");return;}
    let created=0,skipped=0;
    const toSec=(t)=>{const[h,m,s]=t.split(":").map(Number);return h*3600+m*60+(s||0);};
    const pad=(n)=>String(n).padStart(2,"0");
    const secToHMS=(sec)=>`${pad(Math.floor(sec/3600))}:${pad(Math.floor(sec%3600/60))}:${pad(sec%60)}`;
    // Normalize ranges (swap if from>to)
    let inLo=toSec(inFrom),inHi=toSec(inTo);if(inHi<inLo){const t=inLo;inLo=inHi;inHi=t;}
    let outLo=toSec(outFrom),outHi=toSec(outTo);if(outHi<outLo){const t=outLo;outLo=outHi;outHi=t;}
    const randIn=(lo,hi)=>lo+Math.floor(Math.random()*(hi-lo+1));
    for(let dt=new Date(start);dt<=end;dt.setDate(dt.getDate()+1)){
      const dow=dt.getDay();
      if(skipWeekends&&(dow===0||dow===6)){continue;}
      const y=dt.getFullYear(),mo=pad(dt.getMonth()+1),da=pad(dt.getDate());
      const dateStr=`${y}-${mo}-${da}`;
      if(taken.has(dateStr)){skipped++;continue;}
      // random time within each range
      const inSec=randIn(inLo,inHi),outSec=randIn(outLo,outHi);
      const inHMS=secToHMS(inSec),outHMS=secToHMS(outSec);
      const clockIn=laToUTC(dateStr,inHMS),clockOut=laToUTC(dateStr,outHMS);
      let worked=clockOut-clockIn;if(worked>limitMs)worked=limitMs;if(worked<0)worked=limitMs;
      await addDoc(collection(db,"entries"),{type:"regular",employee:empName,date:dateStr,clockIn,clockOut,breakMs:0,duration:msToHMS(worked),otAuthorized:false,backfilled:true});
      created++;
      taken.add(dateStr);
    }
    showT(`Backfill done: ${created} added, ${skipped} skipped (already had entries)`,created>0?"success":"warn");
  };

  const handleAdminClockIn=async(name,sessionType,showT)=>{
    if(!name)return;
    const today=todayLA();const{getDocs}=await import("firebase/firestore");
    const emp=employees.find(e=>e.name===name);
    if(sessionType==="regular"){
      const absCheck=await getDocs(query(collection(db,"entries"),where("employee","==",name),where("date","==",today),where("type","==","absent")));
      if(!absCheck.empty){showT(`${name.split(" ")[0]} is marked absent today`,"error");return;}
      const regCheck=await getDocs(query(collection(db,"entries"),where("employee","==",name),where("date","==",today),where("type","==","regular")));
      if(!regCheck.empty){showT(`${name.split(" ")[0]} already has a regular shift today`,"error");return;}
      const dailyLimitMs=empLimitMs(emp);
      await safe(()=>setDoc(doc(db,"activeSessions",name),{type:"regular",clockInTs:Date.now(),status:"working",pausedAt:null,totalPausedMs:0,dailyLimitMs}));
      showT(`Clocked in ${name.split(" ")[0]} for regular shift (${emp?.dailyLimitHours||DEFAULT_LIMIT_HRS}h day)`);
    }else{
      const snap=await getDocs(query(collection(db,"entries"),where("employee","==",name),where("date","==",today),where("type","==","regular")));
      if(snap.empty){showT(`${name.split(" ")[0]} needs a completed regular shift first`,"error");return;}
      const regEntry=snap.docs[0];
      await updateDoc(doc(db,"entries",regEntry.id),{otAuthorized:true});
      await safe(()=>setDoc(doc(db,"activeSessions",name),{type:"overtime",clockInTs:Date.now(),status:"working",pausedAt:null,totalPausedMs:0,parentEntryId:regEntry.id}));
      showT(`Started OT for ${name.split(" ")[0]} ⚡`,"ot");
    }
  };

  const handleAdminClockOut=async(name,showT)=>{
    const s=activeSessions[name];if(!s)return;
    const outTs=Date.now();let totalPaused=s.totalPausedMs||0;
    if(s.status==="paused"&&s.pausedAt)totalPaused+=(outTs-s.pausedAt);
    let worked=outTs-s.clockInTs-totalPaused;
    const limit=s.type==="overtime"?OT_LIMIT_MS:sessLimitMs(s);
    if(worked>limit)worked=limit;
    const entry={type:s.type,employee:name,date:fmtDate(s.clockInTs),clockIn:s.clockInTs,clockOut:outTs,breakMs:totalPaused,duration:msToHMS(worked),...(s.type==="regular"?{otAuthorized:false}:{parentEntryId:s.parentEntryId||null})};
    await safe(async()=>{await addDoc(collection(db,"entries"),entry);await deleteDoc(doc(db,"activeSessions",name));});
    showT(`${name.split(" ")[0]} clocked out — ${entry.duration} logged`,s.type==="overtime"?"ot":"success");
  };

  const handleClockIn=async(name)=>{
    const today=todayLA();const{getDocs}=await import("firebase/firestore");
    const absCheck=await getDocs(query(collection(db,"entries"),where("employee","==",name),where("date","==",today),where("type","==","absent")));
    if(!absCheck.empty){showToast("You are marked absent today. Contact your admin.","error");return;}
    const existing=await getDocs(query(collection(db,"entries"),where("employee","==",name),where("date","==",today),where("type","==","regular")));
    if(!existing.empty){showToast("You've already done your regular shift today","error");return;}
    const emp=employees.find(e=>e.name===name);
    const dailyLimitMs=empLimitMs(emp);
    await safe(()=>setDoc(doc(db,"activeSessions",name),{type:"regular",clockInTs:Date.now(),status:"working",pausedAt:null,totalPausedMs:0,dailyLimitMs}));
    showToast(`${name.split(" ")[0]} clocked in at ${fmtTime(Date.now())} ${tzAbbr(Date.now())}`);
  };

  const handleStartOT=async(name)=>{
    const today=todayLA();const{getDocs}=await import("firebase/firestore");
    const snap=await getDocs(query(collection(db,"entries"),where("employee","==",name),where("date","==",today),where("type","==","regular")));
    if(snap.empty||!snap.docs[0].data().otAuthorized){showToast("Overtime not authorized","error");return;}
    await safe(()=>setDoc(doc(db,"activeSessions",name),{type:"overtime",clockInTs:Date.now(),status:"working",pausedAt:null,totalPausedMs:0,parentEntryId:snap.docs[0].id}));
    showToast(`${name.split(" ")[0]} started overtime ⚡`,"ot");
  };

  const handlePause=(name)=>safe(async()=>{
    const s=activeSessions[name];if(!s||s.status!=="working")return;
    await updateDoc(doc(db,"activeSessions",name),{status:"paused",pausedAt:Date.now()});
    showToast(`${name.split(" ")[0]} on break`,"warn");
  });

  const handleResume=(name)=>safe(async()=>{
    const s=activeSessions[name];if(!s||s.status!=="paused")return;
    const limit=s.type==="overtime"?OT_LIMIT_MS:sessLimitMs(s);
    if(workedMs(s)>=limit){showToast(`${s.type==="overtime"?"2h OT":"Daily"} limit reached. Please clock out.`,"error");return;}
    const breakLen=Date.now()-s.pausedAt;
    await updateDoc(doc(db,"activeSessions",name),{status:"working",pausedAt:null,totalPausedMs:(s.totalPausedMs||0)+breakLen});
    showToast(`${name.split(" ")[0]} resumed`);
  });

  const handleClockOut=(name)=>safe(async()=>{
    const s=activeSessions[name];if(!s)return;
    const{getDoc}=await import("firebase/firestore");
    const outTs=Date.now();let totalPaused=s.totalPausedMs||0;
    if(s.status==="paused"&&s.pausedAt)totalPaused+=(outTs-s.pausedAt);
    let worked=outTs-s.clockInTs-totalPaused;
    const limit=s.type==="overtime"?OT_LIMIT_MS:sessLimitMs(s);
    if(worked>limit)worked=limit;
    const entry={type:s.type,employee:name,date:fmtDate(s.clockInTs),clockIn:s.clockInTs,clockOut:outTs,breakMs:totalPaused,duration:msToHMS(worked),...(s.type==="regular"?{otAuthorized:false}:{parentEntryId:s.parentEntryId||null})};
    const ref=doc(db,"activeSessions",name);
    const snap=await getDoc(ref);
    if(!snap.exists())return;
    await deleteDoc(ref);
    await addDoc(collection(db,"entries"),entry);
    showToast(`${name.split(" ")[0]} clocked out — ${entry.duration} ${s.type==="overtime"?"OT logged ⚡":"logged"}`,s.type==="overtime"?"ot":"success");
  });

  const handleSaveEntry=(u)=>safe(()=>updateDoc(doc(db,"entries",u.id),{date:u.date,clockIn:u.clockIn,clockOut:u.clockOut,duration:u.duration}));
  const handleDeleteEntry=(id)=>safe(()=>deleteDoc(doc(db,"entries",id)));
  const handleToggleEntryOT=(id)=>safe(async()=>{const{getDoc}=await import("firebase/firestore");const snap=await getDoc(doc(db,"entries",id));if(snap.exists())await updateDoc(doc(db,"entries",id),{otAuthorized:!snap.data().otAuthorized});});

  const ThemeToggle=()=><button onClick={toggleTheme} title={theme==="light"?"Switch to dark mode":"Switch to light mode"} style={{position:"fixed",top:14,right:14,zIndex:9999,width:38,height:38,borderRadius:10,border:"1.5px solid var(--border)",background:"var(--toggle-bg)",color:"var(--toggle-fg)",cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center"}}>{theme==="light"?<Moon size={17}/>:<Sun size={17}/>}</button>;
  if(!loaded)return<><style>{CSS}</style><Spinner/></>;
  return(
    <>
      <style>{CSS}</style>
      <ThemeToggle/>
      {toast&&<Toast {...toast}/>}
      {view==="home"        &&<HomeScreen onEmployee={()=>setView("employee")} onAdmin={()=>setView("admin-login")} onLeave={()=>setView("leave")}/>}
      {view==="leave"       &&<LeaveCalendarScreen onBack={()=>setView("home")}/>}
      {view==="employee"    &&<EmployeeScreen employees={employees} activeSessions={activeSessions} onClockIn={handleClockIn} onStartOT={handleStartOT} onPause={handlePause} onResume={handleResume} onClockOut={handleClockOut} onBack={()=>setView("home")}/>}
      {view==="admin-login" &&<AdminLogin onAuth={()=>setView("admin")} onBack={()=>setView("home")}/>}
      {view==="admin"       &&<AdminDashboard employees={employees} activeSessions={activeSessions} onSaveEntry={handleSaveEntry} onDeleteEntry={handleDeleteEntry} onToggleEntryOT={handleToggleEntryOT} onAddEmployee={handleAddEmployee} onRemoveEmployee={handleRemoveEmployee} onSetPin={handleSetPin} onSetDailyLimit={handleSetDailyLimit} onMarkAbsent={handleMarkAbsent} onBackfill={handleBackfill} onAdminClockIn={handleAdminClockIn} onAdminClockOut={handleAdminClockOut} onBack={()=>setView("home")}/>}
    </>
  );
}
