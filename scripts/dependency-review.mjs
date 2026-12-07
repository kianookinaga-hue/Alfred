// Read-only inventory of explicitly declared dependency specifications.
// Does not contact registries, resolve transitive packages, or claim CVE status.
import { readFile } from "node:fs/promises";
export function reviewDependencies(requirements, dockerfile, workflow) {
  const records = [];
  function add(source, spec) {
    spec = spec.trim().replace(/^["']|["']$/g,"");
    if (!spec || spec.startsWith("#")) return;
    const pinned = /^git\+/.test(spec) ? /@[a-f0-9]{40}$/i.test(spec) : /^[\w.-]+==[\w.+-]+$/.test(spec);
    records.push({source,spec,status:pinned?"version-pinned":"review-unpinned-or-range"});
  }
  for(const line of requirements.split(/\r?\n/)) add("wayne-cloud/requirements.txt",line);
  for(const line of dockerfile.split(/\r?\n/)) {
    if (!/^RUN pip install --no-cache-dir /.test(line)) continue;
    const command=line.replace(/^RUN pip install --no-cache-dir /,"").split(" --extra-index-url ")[0];
    for(const spec of command.split(/\s+/)) add("voice-server/Dockerfile",spec);
  }
  for(const match of workflow.matchAll(/uses:\s*([^\s#]+)/g)) {
    const spec=match[1];
    records.push({source:"voice-space.yml",spec,status:/@[a-f0-9]{40}$/i.test(spec)?"commit-pinned":"review-mutable-ref"});
  }
  for(const match of workflow.matchAll(/^\s+pip install ([^\r\n]+)/gm)) for(const spec of match[1].trim().split(/\s+/)) add("voice-space.yml",spec);
  return {scope:"direct Python and workflow declarations only",registryChecked:false,records,reviewCount:records.filter(x=>x.status.startsWith("review")).length};
}
if (process.argv[1] && import.meta.url === new URL("file://" + process.argv[1]).href) {
  const inputs=await Promise.all(["../wayne-cloud/requirements.txt","../voice-server/Dockerfile","../.github/workflows/voice-space.yml"].map(path=>readFile(new URL(path,import.meta.url),"utf8")));
  console.log(JSON.stringify(reviewDependencies(...inputs),null,2));
}
