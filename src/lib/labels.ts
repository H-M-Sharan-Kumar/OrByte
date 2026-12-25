export const ACTION_LABEL: Record<string, string> = {
  "attendance.record": "Attendance recorded", "attendance.correct": "Attendance corrected",
  "marks.record": "Marks entered", "marks.correct": "Marks corrected",
  "session.cancel": "Class cancelled", "session.restore": "Class restored", "session.reschedule": "Class rescheduled",
  "timetable.publish": "Timetable published", "timetable.revise": "Timetable revision started", "timetable.edit": "Timetable draft edited",
  "timetable.create": "Timetable draft created", "timetable.discard": "Timetable draft discarded", "timetable.verify": "Timetable period verified",
  "holiday.add": "Holiday added", "holiday.remove": "Holiday removed",
  "student.create": "Student added", "student.update": "Student updated",
  "assessment.create": "Assessment created", "assessment.update": "Assessment updated",
  "section.create": "Section added", "section.range": "Section USN range set", "section.rename": "Section renamed",
  "subject.create": "Subject added", "subject.assign": "Subject assigned",
  "year.create": "Academic year added", "year.set_current": "Current year changed",
};
export const SOURCE_LABEL: Record<string, string> = { website: "Website", website_image: "Website photo", whatsapp_text: "WhatsApp", whatsapp_image: "WhatsApp photo" };
export const CATEGORY_OPTIONS = [
  ["ia1", "IA 1"], ["ia2", "IA 2"], ["ia3", "IA 3"], ["assignment", "Assignment"], ["practical", "Practical"], ["semester", "Semester Examination"],
] as const;
