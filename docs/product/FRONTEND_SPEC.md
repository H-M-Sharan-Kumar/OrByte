# Frontend Requirements and Figma Collaboration Specification

## 1. Purpose

This document defines the frontend information architecture, pages, interactions and reusable components.

**Visual styling is intentionally not finalized here.** The product owner will choose the visual style, colours, typography, spacing, component appearance and overall design direction in Figma.

Claude Code must not invent or lock a visual design system before asking the owner the required design questions and inspecting the approved Figma designs.

## 2. Frontend principles

- Faculty is the only interactive end user in the initial release.
- Desktop-first, with responsive tablet/mobile support.
- Fast access to frequent tasks: timetable, attendance and marks.
- Data tables must be efficient for large class rosters.
- Use complete USN as the visible canonical identifier.
- Abbreviated suffix input is an attendance convenience.
- Provide clear loading, empty, validation, success and error states.
- Do not display sensitive student data unless needed and authorized.
- Use consistent reusable components.
- Accessibility: keyboard operation, semantic labels, visible focus and status text/icons in addition to colour.

## 3. Navigation / sidebar

Suggested information architecture:

### Overview
- Dashboard

### Teaching
- My Timetable
- My Subjects
- Class History

### Academics
- Attendance
  - Take Attendance
  - Attendance Register
  - Absentees
  - Attendance Analytics
- Marks & Assessments
  - Assessment Overview
  - Marks Entry
  - Performance Analytics
- Assignments

### Planning
- Syllabus Planner
  - My Syllabus
  - Lesson Plans
  - Progress

### Students
- Student Directory
- Activities

### AI Workspace
- Excel Studio
- Presentation Studio
- Research Studio
- Generated History

### Communication
- WhatsApp
- Notifications / Message History

### Insights
- Reports & Analytics

### Personal
- Settings
- Faculty Profile

Sidebar requirements:
- Expand/collapse.
- Remember preference.
- Active route state.
- Nested navigation.
- Responsive drawer on smaller screens.
- Avoid an overly deep navigation tree.

## 4. Page inventory

The following is a planning inventory; some related views may be implemented as tabs within a shared route.

### Authentication and onboarding
1. Login.
2. Forgot/reset password.
3. First-login profile verification.

### Core workspace
4. Faculty dashboard.
5. My timetable.
6. My subjects.
7. Subject/class workspace.
8. Class history.

### Attendance
9. Attendance method selection/session context.
10. Attendance workspace (manual grid and text/chat modes).
11. Attendance preview/confirmation.
12. Attendance register.
13. Absentee list.
14. Attendance analytics.
15. Attendance import result/errors.

### Students
16. Student directory (table/grid).
17. Student profile overview.
18. Student profile attendance tab.
19. Student profile marks tab.
20. Student profile assignments/activities/history tabs.

### Marks
21. Assessment overview.
22. Marks entry grid.
23. Marks import/validation preview.
24. Performance analytics.

### Syllabus
25. Syllabus overview.
26. Syllabus document extraction/review.
27. Lesson plan/calendar.
28. Syllabus progress.

### AI Studio
29. Excel Studio.
30. Presentation Studio.
31. Research Studio.
32. Generated jobs/history and output preview.

### Communication and reporting
33. WhatsApp integration/status.
34. WhatsApp message/attendance history.
35. Notifications.
36. Reports catalog/configuration/preview.

### Personal settings
37. Faculty profile.
38. Preferences and notification settings.

The final route count may be reduced by using tabs and drawers. Do not create a separate route for every modal.

## 5. Dashboard components

1. Institution and academic context header.
2. Faculty greeting/date/department.
3. Overview cards:
   - Classes today.
   - Classes completed.
   - Attendance pending.
   - Marks pending.
   - Syllabus completion.
   - Students requiring attention.
4. Today's timetable.
5. Quick action area.
6. Student academic overview table.
7. Attendance trend.
8. Assessment performance summary.
9. Syllabus progress summary.
10. Recent activity.
11. Upcoming tasks/deadlines.

The owner will decide visual layout, card treatment, chart style, colour and density in Figma.

## 6. Attendance UI requirements

### Session context
Display:
- Subject name/code.
- Section.
- Date and scheduled time.
- Academic year/semester.
- Total roster count.

When entered from timetable, preselect these fields.

### Input modes
- Manual list/grid.
- Abbreviated-USN text input.
- Excel import.
- WhatsApp-originated attendance review, when enabled.

### Abbreviated text input
Default example:
```text
ABSENT:
006, 012, 066, 068
```

Alternative:
```text
PRESENT:
001, 002, 003, 004
```

Explain clearly that only the last three digits are accepted as a shortcut and that the selected roster is the matching scope.

### Preview
Display:
- Total students.
- Present count.
- Absent count.
- Full USN.
- Student name.
- Final attendance status.
- Unknown/duplicate/ambiguous input warnings.

Actions:
- Edit input.
- Correct individual status.
- Reprocess.
- Confirm and save.

Do not save until teacher confirms.

### Student row
- Photo or initials avatar.
- Full USN.
- Student name.
- Attendance status.
- Optional relevant attendance context.

## 7. Student directory and profile

### Directory
Support:
- Table as default data-processing view.
- Optional grid/card view.
- Search by full USN/name.
- Filters by section, subject and academic period.
- Configurable columns.
- Pagination/virtualization if needed.
- Export where authorized.

Suggested fields:
- Photo/avatar.
- Full USN.
- Name.
- Section.
- Attendance percentage.
- IA average.
- Academic indicator.
- Row actions.

### Profile
Tabs:
- Overview.
- Attendance.
- Marks.
- Assignments.
- Activities.
- Academic history.

Clicking a student from a table may open a quick side drawer for summary; a full profile route is available for detailed review.

## 8. Marks UI

- Assessment and section selectors.
- Student grid with full USN and name.
- Editable marks cells.
- Maximum marks context.
- Paste-from-spreadsheet support.
- Import preview and row-level validation errors.
- Save draft and submit actions.
- Confirmation before final submission.
- Edit/correction history where authorized.

## 9. Syllabus UI

- Subject selector.
- Unit/topic hierarchy.
- Progress summary.
- Planned versus actual dates.
- Calendar/timeline view.
- Topic status update.
- Document extraction review.
- Clear distinction between AI-extracted draft and approved syllabus.

## 10. AI Studio UI

Three separate task-oriented workspaces:
- Excel Studio.
- Presentation Studio.
- Research Studio.

Each should include:
- Input/configuration.
- Context selection.
- Generate action.
- Job progress.
- Output preview.
- Download/export.
- History/saved projects.
- Error/retry state.

Do not make the whole AI Studio a generic chatbot. Natural-language input can be one interaction method within structured tools.

## 11. Reusable frontend components

- App shell.
- Sidebar and nested navigation.
- Topbar.
- Page header/breadcrumbs.
- Academic context selector.
- Search field.
- Filter bar.
- Data table.
- Table toolbar.
- Student avatar.
- Student identity cell.
- Attendance status control.
- Attendance summary.
- USN suffix parser input.
- Validation/error list.
- Confirmation dialog.
- Right-side student drawer.
- Student profile header and tabs.
- Marks editable cell/grid.
- Assessment selector.
- Progress indicator.
- Syllabus topic tree.
- Calendar/timeline.
- Chart wrappers.
- File upload/dropzone.
- Import mapping/preview.
- Job status/progress.
- Notification item.
- Toast/alert.
- Empty state.
- Loading skeleton.
- Error state.
- Pagination.
- Export menu.

## 12. Figma as visual source of truth

Figma owns:
- Colour variables.
- Typography.
- Spacing scale.
- Grid and layout.
- Component appearance.
- Icon treatment.
- Responsive breakpoints.
- Light/dark theme decisions.
- Motion and interaction details.

Claude Code owns:
- Translating approved designs into working components.
- Implementing responsive behavior.
- Connecting components to APIs.
- Accessibility and interaction states.
- Visual comparison and refinement.

Do not treat a Figma screenshot as sufficient if editable design context/components are available through the configured Figma integration.

## 13. Required questions Claude Code must ask before frontend implementation

Claude Code must not immediately choose the visual style. It must ask the product owner these questions in small batches and wait for answers:

### Design direction
1. Which visual direction do you want: minimal enterprise, modern academic, data-dense professional, or another reference?
2. Which products/websites should be used as visual references? What should be borrowed and what should be avoided?
3. Do you want light mode only initially, or light and dark modes?

### Colour and typography
4. What primary and supporting colours should the product use?
5. Should the product use a neutral sidebar or a coloured sidebar?
6. Which typography do you prefer, or should Claude use the font selected in Figma?

### Layout and density
7. Should the sidebar be fixed, collapsible, or adaptive?
8. Do you prefer a spacious interface or a compact data-dense interface?
9. Should dashboard cards prioritize timetable, pending tasks, student alerts or analytics?
10. Should tables use row actions, inline editing, drawers or dedicated detail pages?

### Attendance interaction
11. Should abbreviated-USN attendance open as a chat-like composer, a text area, or a split view beside the student list?
12. Should the default mode be ABSENT list, with PRESENT list as an alternative?
13. Should the teacher see the full student roster immediately, or only the parsed preview until requested?
14. What should the confirmation screen show before saving?

### Figma workflow
15. Will the owner create the initial designs in Figma, or should Claude first create wireframes for approval?
16. Which Figma file/page contains the approved design system?
17. Should Claude implement one approved screen at a time and request review before proceeding?

Ask no more than 3–5 related questions in one interaction. Do not ask questions already answered in the PRD. Record answers in `docs/product/FRONTEND_DECISIONS.md`.

## 14. Frontend implementation gate

Before coding a page:
1. Confirm its purpose and acceptance criteria.
2. Ask any unresolved design questions.
3. Inspect the approved Figma frame/components.
4. Identify reusable components.
5. Confirm API contracts and data states.
6. Implement the page.
7. Compare implementation with Figma.
8. Test loading, empty, error, validation and success states.
9. Obtain owner review before applying a new visual direction to other pages.
