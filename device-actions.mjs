// Explicit device commands produce a restricted payload for an authorized
// Apple Shortcut. This server cannot execute a local iPhone action or verify it.
const APP_NAMES=new Map([["calendar","calendar"],["notes","notes"],["settings","settings"],["clock","clock"],["batcomputer","batcomputer"],["alfred","alfred"]]);
const no=(recognized=false,reply="No supported device command was requested.")=>({recognized,reply,action:null});
export function deviceAction(message,configuredShortcuts=""){
  if(typeof message!=="string"||message.length>1000)return no();
  const q=message.trim().replace(/^(?:(?:hey )?alfred[, ]+)?(?:please )?/i,"").replace(/[.!]+$/,"").trim();
  // Require explicit iPhone targeting for opening applications; ordinary
  // Batcomputer open-app requests remain on their established bridge.
  const timer=q.match(/^(?:set|start) (?:a |an )?(?:phone |iphone )?timer (?:for )?(\d{1,5})\s*(seconds?|minutes?|hours?)$/i);
  if(timer){
    const seconds=Number(timer[1])*({s:1,m:60,h:3600}[timer[2][0].toLowerCase()]);
    if(seconds<1||seconds>86400)return no(true,"Choose a timer between one second and 24 hours.");
    return {recognized:true,reply:"Timer request prepared. Your authorized iPhone Shortcut must start it.",action:{type:"set_timer",seconds}};
  }
  if(/^(?:set|start) (?:a |an )?(?:phone |iphone )?timer\b/i.test(q))return no(true,"How long should the timer run? Use seconds, minutes or hours.");
  const open=q.match(/^open (?:the )?([a-z ]+) (?:on (?:my |the )?iphone|on (?:my |the )?phone)$/i);
  if(open){
    const app=APP_NAMES.get(open[1].trim().toLowerCase());
    if(!app)return no(true,"That iPhone application is not on the approved list.");
    return {recognized:true,reply:"Application request prepared. Your authorized iPhone Shortcut must open it.",action:{type:"open_app",app}};
  }
  const shortcut=q.match(/^run (?:the )?shortcut (.+)$/i);
  if(shortcut){
    const names=String(configuredShortcuts||"").split(",").map(x=>x.trim()).filter(x=>x&&x.length<=80);
    const name=names.find(x=>x.toLowerCase()===shortcut[1].trim().toLowerCase());
    if(!name)return no(true,"That Shortcut has not been approved in Alfred's configuration.");
    return {recognized:true,reply:"Shortcut request prepared. Your iPhone must run it.",action:{type:"run_shortcut",name}};
  }
  return no();
}
