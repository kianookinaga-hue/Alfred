const prefix = "shared-library:file:";
const maxFiles = 20;
const previewTypes = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif",
  "audio/mpeg", "audio/wav", "audio/ogg",
  "video/mp4", "video/webm"
]);
const maxBytes = 8 * 1024 * 1024;
const idPattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const json = (body, status = 200) => Response.json(body, { status, headers });

async function listFiles(memory) {
  const { keys } = await memory.list({ prefix });
  return keys.map(key => key.metadata).filter(Boolean);
}

async function readFileBytes(request) {
  if (!request.body || Number(request.headers.get("Content-Length")) > maxBytes) return null;
  const reader = request.body.getReader();
  let size = 0;
  const chunks = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new Blob(chunks);
}

export async function sharedLibrary(request, memory) {
  const id = new URL(request.url).searchParams.get("id");
  if (!memory) return json({ error: "Shared library unavailable." }, 503);

  if (request.method === "GET" && !id) {
    return json({ files: await listFiles(memory) });
  }

  if (request.method === "POST" && !id) {
    let name;
    try {
      name = decodeURIComponent(request.headers.get("X-Batcomputer-Filename") || "").trim();
    } catch {
      return json({ error: "Invalid filename." }, 400);
    }
    if (!name || name.length > 160 || /[\u0000-\u001f\u007f/\\]/.test(name)) {
      return json({ error: "Choose a filename up to 160 characters." }, 400);
    }
    
    const blob = await readFileBytes(request);
    if (!blob || !blob.size) return json({ error: "Choose a nonempty file up to 8 MiB." }, 413);
    const data = await blob.arrayBuffer();
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)),b=>b.toString(16).padStart(2,"0")).join("");
    const existing = await listFiles(memory);
    const duplicate = existing.find(x=>x.name===name&&x.digest===digest);
    if(duplicate)return json({file:duplicate,duplicate:true});
    if(existing.length>=maxFiles)return json({error:"Shared library is full."},409);
    const requestedType = request.headers.get("Content-Type")?.split(";")[0].toLowerCase();
    const type = previewTypes.has(requestedType)||requestedType==="text/plain" ? requestedType : null;
    const file = { id: crypto.randomUUID(), name, size: blob.size, type, digest, created: new Date().toISOString() };
    await memory.put(prefix + file.id, data, { metadata: file });
    return json({ file }, 201);
  }

  if (!id || !idPattern.test(id)) return json({ error: "Invalid file ID." }, 400);
  if (request.method === "GET") {
    const { value, metadata } = await memory.getWithMetadata(prefix + id, "stream");
    if (!value || !metadata) return json({ error: "File not found." }, 404);
    const filename = encodeURIComponent(metadata.name).replace(/['()*]/g, char => "%" + char.charCodeAt(0).toString(16));
    return new Response(value, { headers: {
      ...headers,
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${filename}`
    } });
  }

  if (request.method === "PUT") {
    const previous = await memory.getWithMetadata(prefix + id, "arrayBuffer");
    if (!previous.value || !previous.metadata) return json({error:"File not found."},404);
    const meta = previous.metadata;
    if (!meta.digest || request.headers.get("If-Match") !== meta.digest) return json({error:"The file changed. Refresh before replacing."},409);
    const blob = await readFileBytes(request);
    if (!blob || !blob.size) return json({error:"Choose a nonempty replacement up to 8 MiB."},413);
    const data = await blob.arrayBuffer(), bytes = new Uint8Array(data);
    const text = new TextDecoder();
    const ext = meta.name.split(".").pop().toLowerCase();
    const starts = (...values) => values.every((v,i)=>bytes[i]===v);
    const valid = ext==="pdf"?text.decode(bytes.subarray(0,5))==="%PDF-":ext==="docx"?starts(80,75,3,4):ext==="png"?starts(137,80,78,71,13,10,26,10):["jpg","jpeg"].includes(ext)?starts(255,216,255):ext==="webp"?text.decode(bytes.subarray(0,4))==="RIFF"&&text.decode(bytes.subarray(8,12))==="WEBP":true;
    if (!valid) return json({error:"Replacement does not match the existing file format."},415);
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",data)),b=>b.toString(16).padStart(2,"0")).join("");
    const latest=await memory.getWithMetadata(prefix+id,"arrayBuffer");
    if(latest.metadata?.digest!==meta.digest)return json({error:"The file changed. Refresh before replacing."},409);
    await memory.put("shared-library:previous:"+id,previous.value,{metadata:meta});
    const file={...meta,size:data.byteLength,digest,modified:new Date().toISOString()};
    await memory.put(prefix+id,data,{metadata:file});
    return json({file});
  }

  if (request.method === "DELETE") {
    await memory.delete(prefix + id);
    await memory.delete("shared-library:previous:"+id);
    return new Response(null, { status: 204, headers });
  }

  return json({ error: "Method not allowed." }, 405);
}
