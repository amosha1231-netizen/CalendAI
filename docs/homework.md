# Courses and homework

A lecturer opens a course and shares its link (`https://www.calendai.org/c/<code>`) or the 6-letter code.
Everyone who joins sees the course's homework automatically: on the home screen card, in the calendar on the
due date, and in Tools → "Courses and homework".

## How it works
- `Course` (private, never in the public challenge search), `Assignment`, `AssignmentStatus` (a student's "submitted ✓").
- Homework is stored once per course and read live (`GET /api/courses/homework`). Nothing is copied into each
  student's calendar, so a changed due date or a deleted assignment reaches everyone at once, a student who joins
  late gets the open ones, and leaving the course removes them.
- Due dates are Israel time (`dueDate` + `dueTime`, default 23:59).
- Pushes: new homework, a moved due date, and 18:00 the evening before (only to members who have not marked it).
  Never on Shabbat. Dispatcher: `services/courseHomework.js`, started in `server.js`.
- The lecturer sees only counts ("18 of 25 submitted"), never names.
- Store rules (user content): students can report an assignment; 3 reports hide it.
- Links are allowed in homework (http/https only).

## Routes (`/api/courses`)
`GET /homework`, `GET /mine`, `POST /`, `GET|POST /join/:code`, `GET|PUT|DELETE /:id`, `POST /:id/new-code`,
`POST /:id/leave`, `POST /:id/assignments`, `PUT|DELETE /assignments/:aid`, `PUT /assignments/:aid/done`,
`POST /assignments/:aid/report`.

Screenshots: `docs/homework/`.
