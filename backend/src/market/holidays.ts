// Known NSE equity-segment trading holidays that fall on weekdays.
// Source of truth is the NSE circular published each December; load next
// year's list with `POST /api/admin/holidays` (or edit this file and re-seed).
// Only dates that are fixed every year are listed for 2027 until NSE publishes
// its circular, because festival dates move with the lunar calendar.

export const NSE_HOLIDAYS: { date: string; description: string }[] = [
  { date: "2026-12-25", description: "Christmas" },
  { date: "2027-01-26", description: "Republic Day" },
  { date: "2027-05-01", description: "Maharashtra Day" },
];
