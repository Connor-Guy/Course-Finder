# Course Explorer Frontend (Checkpoint 2 — Task 2)

This frontend satisfies **InsightUBC v2 Task 2**: three **distinct** interactive chart insights backed only by the **backend REST API** (`/api/v2/search`). Charts use **recharts** (an allowed visualization library).

**Data kinds:** Two insights use **`course_offerings`**; one uses **`facilities`**, meeting the requirement that insights may use course data, facilities data, or a mix.

---

## Insight 1: Enrollment demand by department

**What it shows:** Bar chart of total student enrollment per department (`pass + fail + audit`, aggregated on the server).

**Interactivity:** Tooltip on hover; **brush** control to zoom/pan across departments on the X axis.

**Why would a decision-maker at UBC care about this visualization?**  
Deans and department heads need to see **where instructional load and student demand concentrate**. Spikes help justify TA budgets, classroom blocks, and cross-department coordination when certain units carry a disproportionate share of enrollment.

---

## Insight 2: Grade outcomes vs failure pressure

**What it shows:** Scatter plot of **average grade** (x) vs **failure rate** (y) by department; bubble size reflects enrollment scale.

**Interactivity:** Tooltips; **range slider** to change how many high-enrollment departments are plotted; **department codes** labeled on points.

**Why would a decision-maker at UBC care about this visualization?**  
Academic leadership and student-success teams can spot departments that combine **large enrollments with elevated failure rates**—a signal to prioritize tutoring, curriculum review, or prerequisite support before problems show up in retention metrics.

---

## Insight 3: Room inventory by type (seat capacity)

**What it shows:** Donut chart of **total seats** grouped by **room type** from facilities data (aggregated on the server).

**Interactivity:** Rich tooltips (seats, % of total, room count); **hover emphasis** on segments.

**Why would a decision-maker at UBC care about this visualization?**  
Facilities and timetabling planners need to see whether capacity is skewed toward **large lectures vs seminars/labs**. That informs renovations, future building mix, and whether scheduling pressure is structural or fixable through room-type balance.

---

## Data loading (spec alignment)

- **Backend as source:** All series are produced from live **`POST /api/v2/search`** responses; nothing is hardcoded for grading.
- **No manual steps for TAs:** On first load, the app **automatically** requests aggregated course and facilities data. In environments where the **server already holds** course/facilities datasets (as in typical grading setups), charts populate **without** opening the upload UI.
- **Local development:** If the backend `data/` directory is empty, charts stay empty until datasets exist on the server (same as any client of the API).

---

## Run the demo

From repo root, `yarn demo` (or `npm run demo` in `frontend`) starts the backend and frontend together per project scripts.
