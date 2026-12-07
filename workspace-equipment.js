const key = "workspace:equipment-v1";
const kinds = new Set(["Inventory","Maintenance","Battery","Upgrade"]);
const idPattern = /^[a-zA-Z0-9_-]{1,100}$/;
export function validServiceDate(date) {
  if (date === "") return true;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const ms = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === date;
}
export async function equipmentRequest(storage, body, makeId = () => crypto.randomUUID(), now = () => new Date().toISOString()) {
  if (body.action === "equipment-list") return { records: (await storage.get(key)) || [] };
  if (!["equipment-save","equipment-remove"].includes(body.action)) return { status:400,error:"Unsupported equipment operation." };
  return storage.transaction(async txn => {
    const rows = (await txn.get(key)) || [];
    if (body.action === "equipment-remove") {
      if (typeof body.id !== "string" || !idPattern.test(body.id)) return {status:400,error:"Invalid equipment ID."};
      if (!rows.some(r=>r.id===body.id)) return {status:404,error:"Record not found."};
      await txn.put(key,rows.filter(r=>r.id!==body.id));
      return {removed:true};
    }
    const row = body.record;
    if (!row || typeof row.equipment !== "string" || !row.equipment.trim() || row.equipment.length>100 || !kinds.has(row.kind) ||
        !validServiceDate(row.due) || typeof row.details !== "string" || row.details.length>1000) return {status:400,error:"Invalid equipment record."};
    const prior = row.id == null ? null : rows.find(r=>r.id===row.id);
    if (row.id != null && !prior) return {status:404,error:"Record not found."};
    if (prior && row.modified !== prior.modified) return {status:409,error:"Record was updated elsewhere. Refresh and try again."};
    if (!prior && rows.length>=100) return {status:409,error:"Equipment workspace is full."};
    const record={id:prior?.id||makeId(),equipment:row.equipment.trim(),kind:row.kind,due:row.due,details:row.details.trim(),created:prior?.created||now(),modified:makeId()};
    await txn.put(key,prior?rows.map(r=>r.id===record.id?record:r):[...rows,record]);
    return {record};
  });
}
