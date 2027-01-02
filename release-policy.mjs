// Opt in only on the original Worker. Never use this flag to authorize external writes.
export const productionRelease=env=>env?.ALFRED_PRODUCTION_RELEASE==="v44.1"&&!env.BATCOMPUTER_CORE;
export const messagesEnabled=env=>!!env?.BATCOMPUTER_CORE||productionRelease(env);
export const messagesOrigin=env=>productionRelease(env)?"https://alfred.kianookinaga.workers.dev":"https://alfred-2-test.kianookinaga.workers.dev";
