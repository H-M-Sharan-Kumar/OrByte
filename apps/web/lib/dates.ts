/** YYYY-MM-DD for "now" in the institution's timezone (en-CA formats as ISO dates). */
export const todayIn = (timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());

/** "Thursday, 17 December" for an ISO date (dates are calendar days, so format them in UTC). */
export const longDate = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));

export const shortDate = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));

/** "24 December, 1:30 am" for an instant, in the institution's timezone. */
export const dateTimeIn = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone }).format(new Date(iso));
