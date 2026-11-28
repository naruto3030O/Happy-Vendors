/** Clock reads for server components (kept out of render bodies; times stored UTC, shown IST). */
export const nowMs = () => Date.now();
export const daysAgoIso = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
/** Today's date in IST as YYYY-MM-DD. */
export const istToday = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
