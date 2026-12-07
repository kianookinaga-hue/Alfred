(() => {
  "use strict";
  const root=document.getElementById("mobile-workspace");
  if(!root)return;
  let generation=0;
  const node=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=String(text);return e;};
  const button=(label,fn)=>{const b=node("button",label);b.type="button";b.onclick=fn;return b;};
  const field=(label,type="text",max=200)=>{const wrap=node("label",label+" ");const input=node("input");input.type=type;input.maxLength=max;wrap.append(input);return {wrap,input};};
  const select=(label,values)=>{const wrap=node("label",label+" ");const input=node("select");for(const value of values){const o=node("option",value);o.value=value;input.append(o);}wrap.append(input);return{wrap,input};};
  const list=(items,render)=>{const ul=node("ul");for(const item of items){const li=node("li");render(li,item);ul.append(li);}if(!items.length)ul.append(node("li","No matching records."));return ul;};
  const fmt=value=>value&&Number.isFinite(new Date(value).getTime())?new Date(value).toLocaleString():"Not recorded";
  async function api(path,body={}){
    const response=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+getAccessKey()},body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
    if(response.status===401){localStorage.removeItem("alfred-key");throw Error("Access key rejected. Tap the action again to enter your key.");}
    if(!response.ok){const e=await response.json().catch(()=>({}));throw Error(e.error||"Request failed (HTTP "+response.status+").");}
    return response.json();
  }
  const mobile=body=>api("/api/mobile-tools",body);
  function activate(page){
    const id=++generation;root.replaceChildren();
    root.hidden=!["memory","thoughts","activity","knowledge","tools","operations","archives"].includes(page);
    if(root.hidden)return;
    document.getElementById("module-description").textContent="";
    const status=node("p");status.setAttribute("role","status");
    const controls=node("div"),results=node("div");root.append(controls,status,results);
    let busy=false;
    const run=async fn=>{
      if(busy||id!==generation)return;busy=true;status.textContent="Working…";
      try{const result=await fn();if(id!==generation)return;results.replaceChildren(result);status.textContent="";}
      catch(e){if(id===generation)status.textContent=e.message||"Request failed.";}
      finally{busy=false;}
    };
    const load=(label,fn)=>controls.append(button(label,()=>run(fn)));
    if(page==="memory"){
      const q=field("Search conversation history");controls.append(q.wrap);
      load("Load memory",async()=>{const d=await api("/api/memory");const search=q.input.value.trim().toLowerCase();return list((Array.isArray(d.history)?d.history:[]).filter(x=>String(x.content||"").toLowerCase().includes(search)).slice(-100).reverse(),(li,x)=>li.textContent=(x.role||"Entry")+": "+String(x.content||""));});
    } else if(page==="thoughts"){
      controls.append(node("p","Recorded observations and objectives, not private thoughts or consciousness."));
      load("Load observations",async()=>{const [r,i]=await Promise.all([api("/api/reflections"),api("/api/initiative")]);const box=node("div");box.append(node("h3","Objectives"),list(Array.isArray(i.goals)?i.goals:[],(li,x)=>li.textContent=typeof x==="string"?x:JSON.stringify(x)),node("h3","Recorded observations"),list(Array.isArray(r.observations)?r.observations.slice(-30).reverse():[],(li,x)=>li.textContent=typeof x==="string"?x:JSON.stringify(x)));return box;});
    } else if(page==="activity"){
      load("Daily briefing",async()=>{const d=await api("/api/duties");const box=node("div");box.append(node("h3","Daily briefing"),node("p","Reviewed "+fmt(d.reviewedAt)),node("p",d.pendingCount+" pending · "+d.dueCount+" due · "+d.conflictCount+" schedule conflicts"),node("p","Batcomputer: "+(d.desktopOnline?"Connected":"Offline")),list(Array.isArray(d.due)?d.due:[],(li,x)=>li.textContent=x.title+" · "+(x.date||"No date")),node("h3","Recent activity"),list(Array.isArray(d.activity)?d.activity:[],(li,x)=>li.textContent=fmt(x.at)+" · "+x.action));return box;});
      const label=field("Recurring report name","text",80),frequency=select("Frequency",["daily","weekly"]);controls.append(label.wrap,frequency.wrap);
      const jobs=async()=>{const d=await mobile({action:"recurring-list"});return list(d.jobs||[],(li,j)=>{li.textContent=j.label+" · "+j.frequency+(j.latest?" · Last report "+fmt(j.latest.at)+": "+j.latest.pendingCount+" pending, "+j.latest.dueCount+" due":" · Awaiting scheduled run");li.append(" ",button("Remove",()=>{if(confirm("Remove this recurring report?"))run(async()=>{await mobile({action:"recurring-remove",id:j.id});return jobs();});}));});};
      load("Recurring reports",jobs);load("Create report",async()=>{if(!label.input.value.trim())throw Error("Enter a report name.");await mobile({action:"recurring-create",label:label.input.value,frequency:frequency.input.value});label.input.value="";return jobs();});
    } else if(page==="knowledge"){
      const q=field("Public research topic","text",400),url=field("Official documentation URL","url",500);
      controls.append(q.wrap,node("p","Retrieved excerpts are references, not independent verification of every claim."));
      const render=report=>{
        if(!report)throw Error("No report returned.");
        const box=node("div");
        box.append(node("h3",report.topic),node("p",report.body));
        if(report.coverage)box.append(node("p",report.coverage));
        box.append(list(report.sources||[],(li,s)=>{try{const u=new URL(s.url);if(u.protocol!=="https:"||u.username||u.password)return;const a=node("a",s.title||u.hostname);a.href=u.href;a.target="_blank";a.rel="noopener noreferrer";li.append(a);}catch{}}));
        return box;
      };
      load("Research",async()=>{if(!q.input.value.trim())throw Error("Enter a public topic.");return render((await mobile({action:"research-report",topic:q.input.value})).report);});
      load("Deep research",async()=>{if(!q.input.value.trim())throw Error("Enter a public topic.");return render((await mobile({action:"deep-research",topic:q.input.value})).report);});
      controls.append(url.wrap,node("p","Reader supports selected official documentation domains, including MDN, Python, React, GitHub, Cloudflare, NASA and NOAA. No redirects, private sites or PDFs."));
      load("Read public page",async()=>{if(!url.input.value.trim())throw Error("Enter an approved public URL.");return render((await mobile({action:"read-public-page",url:url.input.value,question:q.input.value})).report);});
      load("Provider configuration",async()=>{const d=await mobile({action:"research-status"});const box=node("div");box.append(node("p",d.note),list(d.providers||[],(li,p)=>li.textContent=p.name+" · "+(p.configured?"Configured":"Not configured")));return box;});
    } else if(page==="tools"){
      const title=field("Title"),kind=select("Type",["task","event","schedule"]),date=field("Date (Honolulu)","date"),time=field("Time (Honolulu)","time");controls.append(title.wrap,kind.wrap,date.wrap,time.wrap);
      const tasks=async()=>{const d=await api("/api/organizer",{action:"list"});return list((d.entries||[]).slice().sort((a,b)=>Number(a.done)-Number(b.done)||String(a.date||"9999").localeCompare(String(b.date||"9999"))),(li,x)=>{li.textContent=(x.done?"Completed: ":"")+x.title+" · "+x.kind+(x.date?" · "+x.date:"")+(x.time?" "+x.time+" HST":"");if(!x.done)li.append(" ",button("Complete",()=>run(async()=>{await api("/api/organizer",{action:"complete",id:x.id});return tasks();})));});};
      load("Load tasks and calendar",tasks);load("Add entry",async()=>{if(!title.input.value.trim())throw Error("Enter a title.");if(kind.input.value!=="task"&&!date.input.value)throw Error("Choose a date.");await api("/api/organizer",{action:"add",entry:{title:title.input.value.trim(),kind:kind.input.value,date:date.input.value,time:time.input.value}});title.input.value="";return tasks();});
    } else if(page==="operations"){
      controls.append(node("p","Engineering reports are diagnostic evidence only. Alfred cannot grant himself deployment permissions or change his own security rules."));
      load("System health",async()=>{const d=await mobile({action:"engineering-report"});const box=node("div");box.append(node("h3","Latest scheduled diagnostics"),node("p",d.diagnostics?(d.diagnostics.ok?"Binding checks passed":"Review required")+" · "+fmt(d.diagnostics.at):"No report recorded yet."),list(d.diagnostics?.checks||[],(li,c)=>li.textContent=c.name+" · "+(c.ok?"PASS":"FAIL")+(Number.isFinite(c.elapsedMs)?" · "+c.elapsedMs+" ms":"")),node("h3","Repair recommendations"),list(d.repair?.actions||[],(li,x)=>li.textContent=x.component+": "+x.recommendation),node("h3","Optimization"),node("p",d.optimization?.status||"No optimization report"),node("p",d.readiness?.sampleCount!=null?"Samples: "+d.readiness.sampleCount+" · p95: "+(d.readiness.p95Ms??"N/A")+" ms":"Trend data not available"),node("h3","Upgrade proposals"),list(d.readiness?.proposals||[],(li,x)=>li.textContent=x.title+" · "+x.evidence),node("p","Release status: "+(d.readiness?.release?.status||"Not evaluated")),node("p","Worker version: "+(d.version||"Unavailable")));return box;});
    } else if(page==="archives"){
      const q=field("Search journal","text",200);const entry=node("textarea");entry.maxLength=8000;entry.placeholder="Write a personal journal entry";entry.setAttribute("aria-label","Journal entry");controls.append(q.wrap,entry);
      const journal=async()=>{const d=await mobile({action:"journal-list",query:q.input.value});return list((d.entries||[]).slice().reverse(),(li,x)=>li.textContent=fmt(x.created)+" · "+x.content);};
      load("Search journal",journal);load("Save entry",async()=>{if(!entry.value.trim())throw Error("Write an entry first.");await mobile({action:"journal-add",content:entry.value});entry.value="";q.input.value="";return journal();});
    }
  }
  document.querySelectorAll(".tile").forEach(tile=>tile.addEventListener("click",()=>activate(tile.dataset.page)));
})();