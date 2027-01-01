// The website's five-minute job as a check starts it: at a time of the clock at which it does its own work. In two quiet hours of the night (04:00 to 06:00 UTC) every second run is for
// accounts that leave (accountsTurn in server/accounts.mjs). A check that took the clock as it stands failed every night from 04:05 to 04:09.
//   await worker.scheduled(fiveMinutes(), env, { waitUntil: … })
export const fiveMinutes = (now = Date.now()) => ({ cron: '*/5 * * * *', scheduledTime: Math.floor(now / 600000) * 600000 });
