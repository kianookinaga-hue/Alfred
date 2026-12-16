// Owner-configured inference endpoint. Never accept an endpoint from chat input.
export function dedicatedRequested(env) {
  return env.ALFRED_INFERENCE_MODE === "dedicated";
}
export async function dedicatedReply(env, options, fetcher = fetch) {
  const endpoint = new URL(env.ALFRED_INFERENCE_URL || "");
  const token = env.ALFRED_INFERENCE_TOKEN;
  const model = env.ALFRED_INFERENCE_MODEL;
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== "/api/chat" || typeof token !== "string" || !token.trim() || typeof model !== "string" || !/^[a-zA-Z0-9_.:/-]{1,100}$/.test(model) || /cloud/i.test(model)) throw Error("Dedicated inference configuration invalid");
  const messages = options.messages.filter(m => ["system","user","assistant"].includes(m.role) && typeof m.content === "string").map(({role,content}) => ({role,content}));
  if (JSON.stringify(messages).length > 100000) throw Error("Inference context exceeds limit");
  const response = await fetcher(endpoint.href, {method:"POST",redirect:"error",headers:{"Authorization":"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({model,messages,stream:false,options:{num_predict:Math.max(1,Math.min(2048,Number(options.max_tokens)||200)),temperature:Math.max(0,Math.min(1,Number(options.temperature)||0))}}),signal:AbortSignal.timeout(35000)});
  if (!response.ok) throw Error("Dedicated inference unavailable");
  const data = await response.json();
  const text = data.message?.content;
  if (data.done !== true || typeof text !== "string" || !text.trim() || text.length > 30000) throw Error("Invalid dedicated inference response");
  return {response:text.trim(),model,grounding:null};
}
