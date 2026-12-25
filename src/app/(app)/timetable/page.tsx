import { today } from "@/server/core";
import { getSetup } from "@/server/setup";
import { daySchedule, listHolidays, listTimetables, weekTimetable } from "@/server/timetable";
import { TimetablePanel } from "./panel";

export const metadata = { title: "Timetable" };

export default async function TimetablePage() {
  const date = today();
  const [setup, versions, week, day, holidays] = await Promise.all([getSetup(), listTimetables(), weekTimetable({ date }), daySchedule(date), listHolidays(date)]);
  return (
    <TimetablePanel
      today={date}
      sections={[...new Map([...versions.map((v) => [v.sectionId, v.sectionName] as const), ...setup.sections.map((x) => [x.id, x.name] as const)]).entries()]
        .map(([id, name]) => ({ id, name })).sort((x, y) => x.name.localeCompare(y.name))}
      versions={JSON.parse(JSON.stringify(versions))}
      week={JSON.parse(JSON.stringify(week))}
      day={JSON.parse(JSON.stringify(day))}
      holidays={holidays}
    />
  );
}
