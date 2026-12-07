import { readFile, readdir, stat } from "node:fs/promises";
import { resolve, relative, dirname, extname } from "node:path";
import { parse } from "acorn";

const root = process.cwd();
const config = JSON.parse(await readFile("wrangler.jsonc", "utf8"));
const assets = resolve(config.assets.directory);
const ignored = new Set(["node_modules", ".git", ".wrangler", ".release", ".public"]);
const failures = [];
const sourceFiles = [];
async function walk(dir) {
  for (const entry of await readdir(dir, {withFileTypes:true})) {
    if (ignored.has(entry.name)) continue;
    const path = resolve(dir,entry.name);
    if (entry.isDirectory()) await walk(path);
    else sourceFiles.push(path);
  }
}
await walk(root);
let allowlist;
try {
  const rules = (await readFile(resolve(assets,".assetsignore"),"utf8")).split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  if (rules.includes("/*")) allowlist = new Set(rules.filter(x=>x.startsWith("!/")).map(x=>x.slice(2)));
} catch (e) { if (e.code !== "ENOENT") throw e; }
async function requireFile(path, owner, published=false) {
  if (published && config.assets.directory === "./.public" && !path.startsWith(assets+"/")) path=resolve(assets,relative(root,path));
  try { if (!(await stat(path)).isFile()) throw Error("not a file"); }
  catch { failures.push(relative(root,owner)+": missing "+relative(root,path));return; }
  if (published && allowlist && !allowlist.has(relative(assets,path).replaceAll("\\","/")))
    failures.push(relative(root,owner)+": asset excluded by .assetsignore: "+relative(assets,path));
}
function syntax(source, path, sourceType) {
  try { return parse(source,{ecmaVersion:"latest",sourceType,allowHashBang:true}); }
  catch(e) { failures.push(relative(root,path)+": "+e.message); }
}
for(const path of sourceFiles) {
  if ([".js",".mjs"].includes(extname(path))) {
    const source=await readFile(path,"utf8");
    const ast=syntax(source,path,"module");
    for(const n of ast?.body || []) if (n.source?.value?.startsWith("."))
      await requireFile(resolve(dirname(path),n.source.value.split(/[?#]/)[0]),path);
  }
  if (extname(path)!==".html") continue;
  const html=await readFile(path,"utf8");
  for(const [,attrs,source] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/.test(attrs)) continue;
    const type=attrs.match(/\btype=["']([^"']+)/i)?.[1];
    if (!type || ["module","text/javascript","application/javascript"].includes(type))
      syntax(source,path,type==="module"?"module":"script");
  }
  for(const [,tag,attrs] of html.matchAll(/<(script|link|img)\b([^>]+)>/gi)) {
    const ref=attrs.match(/\b(?:src|href)=["']([^"']+)/i)?.[1];
    if (!ref || /^(?:[a-z]+:|\/\/|#)/i.test(ref)) continue;
    const clean=ref.split(/[?#]/)[0];
    await requireFile(clean.startsWith("/")?resolve(assets,"."+clean):resolve(dirname(path),clean),path,true);
  }
}
await requireFile(resolve(config.main),"wrangler.jsonc");
await requireFile(resolve(assets,"index.html"),"wrangler.jsonc",true);
for(const path of sourceFiles.filter(p=>p.endsWith(".webmanifest"))) {
 const manifest=JSON.parse(await readFile(path,"utf8"));
 for(const icon of manifest.icons || []) await requireFile(resolve(dirname(path),"."+icon.src),path,true);
}
if (failures.length) {console.error(failures.join("\n"));process.exit(1);}
console.log("Release checks passed: JavaScript, inline scripts, local imports, HTML assets and manifests.");
