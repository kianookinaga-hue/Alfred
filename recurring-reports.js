const prefix = "recurring-report:definition:";
const resultKey = id => "recurring-report:result:" + id;
const day = 24 * 60 * 60 * 1000;
const limit = 10;
const intervals = { daily: day, weekly: 7 * day };

async function definitions(memory) {
  const { keys } = await memory.list({ prefix, limit });
  return keys.map(key => key.metadata).filter(job => job && Object.hasOwn(intervals, job.frequency));
}

export async function recurringReportRequest(memory, body) {
  const jobs = await definitions(memory);
  if (body.action === "recurring-list") {
    return {
      jobs: await Promise.all(jobs.map(async job => ({
        ...job,
        latest: await memory.get(resultKey(job.id), "json")
      })))
    };
  }

  if (body.action === "recurring-create") {
    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (!label || label.length > 80 || !Object.hasOwn(intervals, body.frequency)) {
      return { error: "Enter a report name and choose a frequency.", status: 400 };
    }
    if (jobs.length >= limit) return { error: "Remove a recurring report before adding another.", status: 409 };
    const job = { id: crypto.randomUUID(), label, frequency: body.frequency, created: Date.now() };
    await memory.put(prefix + job.id, "1", { metadata: job });
    return { job };
  }

  const job = jobs.find(entry => entry.id === body.id);
  if (!job) return { error: "Report schedule not found.", status: 404 };
  await memory.delete(prefix + job.id);
  return { removed: true };
}

export async function runRecurringReports(memory, scheduledTime, review) {
  const jobs = await definitions(memory);
  const pending = await Promise.all(jobs.map(async job => {
    const period = Math.floor((scheduledTime - job.created) / intervals[job.frequency]);
    if (period < 0) return null;
    const latest = await memory.get(resultKey(job.id), "json");
    return !latest || latest.period < period ? { job, period } : null;
  }));
  const due = pending.filter(Boolean);
  if (!due.length) return 0;
  const report = await review();
  await Promise.all(due.map(({ job, period }) => memory.put(resultKey(job.id), JSON.stringify({
    period,
    at: report.reviewedAt,
    pendingCount: report.pendingCount,
    dueCount: report.dueCount,
    conflictCount: report.conflictCount,
    desktopOnline: report.desktopOnline
  }), { expirationTtl: 30 * 24 * 60 * 60 })));
  return due.length;
}
