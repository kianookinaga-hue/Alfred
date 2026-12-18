// Dedicated BatCalendar Worker. Alfred remains the sole owner of calendar data and authentication.
const privacy = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "same-origin",
  "X-Frame-Options": "DENY"
};
const routes = new Map([
  ["/calendar/index.html", ["GET"]],
  ["/calendar/", ["GET"]],
  ["/calendar/data", ["POST"]],
  ["/calendar/icon.svg", ["GET","HEAD"]],
  ["/unlock", ["GET","POST"]],
  ["/lock", ["POST"]],
  ["/codeword/setup", ["GET","POST"]],
  ["/alfred-touch-v2.png", ["GET","HEAD"]],
  ["/alfred-icon-192-v2.png", ["GET","HEAD"]]
]);
const manifest = {
  id: "/", name: "BatCalendar", short_name: "BatCalendar",
  start_url: "/", scope: "/", display: "standalone",
  background_color: "#090a0c", theme_color: "#0a0b0d",
  icons: [{src:"/calendar/icon.svg",sizes:"any",type:"image/svg+xml",purpose:"any"}]
};
const respond = (body,status=200,headers={}) => new Response(body,{status,headers:{...privacy,...headers}});
const redirect = (path,status=303) => respond(null,status,{Location:path});
export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/" || path === "/calendar") {
      if (request.method !== "GET" && request.method !== "HEAD") return respond("Method not allowed",405);
      return redirect("/calendar/index.html");
    }
    if (path === "/manifest.webmanifest" || path === "/calendar/manifest.webmanifest") {
      if (!["GET","HEAD"].includes(request.method)) return respond("Method not allowed",405);
      return respond(request.method==="HEAD"?null:JSON.stringify(manifest),200,{"Content-Type":"application/manifest+json"});
    }
    const methods=routes.get(path);
    if(!methods)return respond("Not found",404);
    if(!methods.includes(request.method))return respond("Method not allowed",405,{Allow:methods.join(", ")});
    if(request.method==="POST"&&request.headers.get("Origin")!==url.origin)return respond("Forbidden",403);
    if(!env.ALFRED)return respond("Calendar service unavailable",503);
    if(path==="/unlock"&&request.method==="GET")url.searchParams.set("calendar","1");
    // Pass the original host, Origin and cookie through the private service
    // binding. Alfred validates its own owner session and CSRF protections.
    try {
      const upstream=await env.ALFRED.fetch(new Request(new Request(url,request),{redirect:"manual"}));
      const headers=new Headers(upstream.headers);
      for(const [key,value] of Object.entries(privacy)) headers.set(key,value);
      const location=headers.get("Location");
      if(location){
        const target=new URL(location,url);
        if(target.origin!==url.origin)return respond("Unexpected calendar redirect",502);
        if(target.pathname==="/unlock")target.searchParams.set("calendar","1");
        if(target.pathname==="/")target.pathname="/calendar/index.html";
        headers.set("Location",target.pathname+target.search);
      }
      if(path==="/unlock"&&headers.get("Content-Type")?.includes("text/html")){
        const page=(await upstream.text())
          .replace('<title>Restricted access</title>','<title>BatCalendar — Restricted access</title>')
          .replace('content="Alfred"','content="BatCalendar"')
          .replace(/\/alfred-touch-v2\.png|\/alfred-icon-192-v2\.png/g,"/calendar/icon.svg");
        headers.delete("Content-Length");
        return new Response(page,{status:upstream.status,headers});
      }
      return new Response(upstream.body,{status:upstream.status,headers});
    }catch{
      return respond("Calendar service unavailable",503);
    }
  }
};
