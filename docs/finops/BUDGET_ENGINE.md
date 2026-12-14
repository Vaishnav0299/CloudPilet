# Advisory budgets

Owners and admins create budgets for a workspace, provider, billing account, service, project or environment. Use an exact target, including the internal billing ID for account scope. Workspace scope requires a null target. Use a positive decimal limit and USD or INR. Default thresholds are 50, 75, 90 and 100 percent. A custom set accepts up to 12 distinct integer percentages from 1 to 1000.

Null start and end select calendar months in UTC. A custom period has an inclusive start and exclusive end in the API. The UI accepts an inclusive final day. Evaluations consider only elapsed days through today. Upcoming, missing, partial, incomplete and stale coverage or missing conversions withhold new alerts. A source becomes stale one hour after its refresh interval. A scope without charge lines has unknown spending.

Each successful publication, budget creation and recorded rate triggers evaluation. The engine sums signed billed charges, including current estimates explicitly labeled in the evaluation. It compares 100 times spend with threshold times limit using exact scaled integers. A unique key on budget, workspace, period start and threshold prevents duplicate alerts after retries, corrections or repeated evaluations. Earlier alerts stay in history after downward revisions. A monthly budget starts a new period on the next evaluation after month rollover.

The in-app alert is delivered when stored. Read status is shared within a workspace. There is no external delivery, forecast trigger, automated shutdown or resource mutation. Evaluation history records amount or reason, period, timestamp and estimate status. Financial dashboards display the last evaluation until the next trigger.
