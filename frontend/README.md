# Course Explorer Frontend

This frontend visualizes InsightUBC data using interactive charts from `recharts`. Insights use **both**
data kinds where applicable: **`course_offerings`** (enrollment and grade patterns) and **`facilities`**
(room-type capacity). All data is fetched from the backend REST API (`/api/v2/search`).

## Insight 1: Enrollment Demand by Department

- **Data kind:** `course_offerings`
- **What it shows:** A bar chart of total enrollment (`pass + fail + audit`) per department.
- **Interaction:** Hover tooltips and a brush slider for zooming into subsets of departments.
- **Why this matters at UBC:** Faculty leaders can quickly see where demand is concentrated, which helps
  prioritize teaching allocations, section planning, and scheduling support in high-pressure departments.

## Insight 2: Grade vs Failure Pressure

- **Data kind:** `course_offerings`
- **What it shows:** A scatter plot comparing department average grade (x-axis) and fail rate (y-axis),
  with bubble size based on enrollment volume.
- **Interaction:** Hover details for each bubble, department labels on points, and a range slider to
  control how many top-demand departments are included.
- **Why this matters at UBC:** Decision-makers can spot departments that combine high enrollment with
  elevated failure pressure, which can guide targeted interventions such as tutoring, course redesign,
  or additional TA support.

## Insight 3: Room Inventory by Type (Seats)

- **Data kind:** `facilities`
- **What it shows:** A donut chart of how total **seat capacity** is distributed across **room types**
  (grouped from backend facilities rows).
- **Interaction:** Hover tooltips (seats, share of total, room count) and hover emphasis on segments.
- **Why this matters at UBC:** Facilities planners can see whether capacity skews toward large lectures vs
  smaller seminars or labs, informing renovations, scheduling blocks, and future building priorities.

## Data Loading Notes

- Insights load automatically on page load via backend API requests.
- Course charts appear when `course_offerings` data exists; the facilities chart appears when
  `facilities` data exists (otherwise that panel explains how to upload a facilities dataset).
- TAs should not need manual configuration beyond having datasets available on the server.
