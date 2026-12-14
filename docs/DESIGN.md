# CloudPilot Console Design Specification

## Design Read and Dials
Reading this as: an enterprise multi-cloud operations console for platform and infrastructure engineers, in a restrained high-density technical workspace style, dial `ENERGY 1 / RHYTHM 1 / MOTION 1`.

- **ENERGY 1 (Calm)**: High signal density, neutral surfaces, minimal visual noise, no promotional hero treatments.
- **RHYTHM 1 (Uniform)**: Deliberately consistent operational layout across resource, account, sync, and audit screens so engineers locate controls predictably.
- **MOTION 1 (Hover/Focus Only)**: Transitions limited to crisp hover, active, and focus-ring states; zero continuous loops, pulses, or decorative entrance animations; disabled under `prefers-reduced-motion: reduce`.

## Visual Identity Decisions (Written Reasons per R-31)
- **Wordmark (`CloudPilot`)**: Plain typographic mark paired with workspace badge (`[LOGO]` replaced by clean text wordmark per R-23) to avoid fabricated decorative graphics.
- **Palette (2 core neutrals + 1 deliberate accent, per R-29)**:
  - Light canvas `#F8FAFC` + white table/card surface `#FFFFFF` + slate ink `#0F172A` (ratio `17.06:1` / `17.85:1`) for daylight legibility during extended table review.
  - Dark canvas `#0B1120` + surface `#111827` + slate-200 ink `#E2E8F0` (ratio `15.27:1` / `14.39:1`) with a persistent Light/Dark toggle in the header (R-21, R-34).
  - Primary Accent: `#0F766E` with `#FFFFFF` text (`5.47:1`) in Light mode; `#2DD4BF` with `#042F2E` text (`7.77:1`) in Dark mode. Used exclusively for primary actions (connect account, trigger sync, active navigation state) so interactive focus stays clear.
  - Input & interactive borders: `#64748B` against `#FFFFFF` (`4.76:1`) in Light mode and `#64748B` against `#111827` (`3.73:1`) in Dark mode, satisfying WCAG 1.4.11 non-text contrast (`>= 3:1`).
  - Semantic status badges always pair a border/background tint, explicit icon, and text label (never color alone):
    - Healthy/Connected: `#047857` on `#ECFDF5` (`5.21:1` light), `#6EE7B7` on `#022C22` (`9.94:1` dark).
    - Stale/Warning: `#92400E` on `#FFFBEB` (`6.84:1` light), `#FCD34D` on `#451A03` (`10.39:1` dark).
    - Error/Disconnected/Denied: `#B91C1C` on `#FEF2F2` (`5.91:1` light), `#FCA5A5` on `#450A0A` (`8.51:1` dark).
- **Typography**: System UI sans stack (`"IBM Plex Sans", "Segoe UI", system-ui, sans-serif`) for operational labels and compact prose; monospace (`"IBM Plex Mono", ui-monospace, monospace`) strictly for IDs, secret references, regions, and timestamps where fixed-width alignment aids column scanning.
- **Border Radius and Elevation**: Sharp `6px` (`--radius-md`) for panels, inputs, and buttons; `4px` for compact status tags; flat `1px` borders instead of diffuse drop shadows except modal dialogs and popovers where elevation separates overlay layers from the workspace canvas.
- **Navigation Shell**: Collapsible left rail (`240px` expanded, `64px` icon-only with `aria-expanded` toggle and accessible tooltips/labels) on desktop; top mobile header with a `Menu` drawer trigger (`>= 44x44px` tap target, `Escape` closes and restores focus) on small screens.
- **Required Operational States**:
  - `loading`: Explicit contextual copy explaining what data is fetching.
  - `empty`: States why the table has no records and shows the authorized action (`Connect cloud account`) or explains read-only role restrictions.
  - `error`: Displays structured error code, cause, and retry action.
  - `disconnected`: Account badge + alert when credential validation failed, offering reconnect action for admins.
  - `permission-denied`: Dedicated 403 panel specifying required permission and current workspace role.
  - `stale-data`: Non-blocking warning bar showing elapsed time since `lastSyncedAt` with an immediate `Sync now` button for `operator+` roles.

## Workspace navigation

Keep the workspace switcher and theme controls visible on desktop. On small screens the same sections appear in a drawer. Changing workspaces resets account-specific navigation and unmounts the previous form. The default landing page remains Resource Inventory. Less frequently used views load on demand.

| Section | Purpose |
| --- | --- |
| Overview | Show connected accounts, active inventory totals, breakdowns, recent runs and accounts needing attention. Use the workspace aggregate across every page. |
| Cloud Accounts | Connect accounts, inspect health and service access, validate credentials, sync, reconnect and disconnect. |
| Resource Inventory | Search names, identifiers, providers, account names and tags. Filter, sort and page through the results. Inspect a resource and follow supported console links. |
| Infrastructure | Group inventory by region and resource type. Open one account's resources directly. |
| Sync Runs | Review the trigger, timestamp and outcome. Identify partial results separately. |
| Audit Logs | Show workspace actions to owners and admins. |
| Members & RBAC | Show membership and authorized role controls. |
| Settings | Show workspace name, slug, current role and theme. |

## Connection and inspection

1. Select an enabled provider. The Cloudflare form explains required access, links to token creation and asks for the account ID and token owner type. The mock form offers simulation scenarios.
2. Review the connection without revealing the secret. The wizard clears sensitive input on cancellation, failure or success. Display a readiness warning when hardened storage is unavailable.
3. Once connected, show the queued run and refresh while syncing. A resource count opens the account breakdown. Service permissions and counts help explain partial results.
4. Open **Filter in Inventory** to inspect a single account. The detail view separates provider type and status from normalized values. Show a stale warning when a service could not refresh. Missing health information stays unknown.

See [the four browser captures](testing/PHASE_2_REPORT.md#browser-evidence) for the tested states.

## Simulated operations

The scrollable rail keeps the original workspace controls and groups Compute, Storage, Databases, Networking, Domains and DNS, and Applications under Services. Each opens the existing inventory with a server-side filter. DNS includes records as well as zones. The same views work in the mobile drawer.

Each inspector shows the account, state, region, synchronization time and metadata. For a current mock resource it also requests dependencies, protections, eligible actions and recent operation history. Unsupported actions are omitted. Change parameters before previewing. The preview highlights changed rows and discloses simulated effects, risk, downtime, approval requirements and any cost acknowledgement. Cost figures are unavailable.

Operations history polls for status, groups active, completed, failed and uncertain work and provides account, provider, date and resource filters. Review opens the stored configuration comparison and event timeline. Approval requests focus on pending decisions. Only queued and pending work has a cancel option. Unknown results offer a read-only reconciliation step.

Management access issues scoped mock credentials without a token form. Policies configure workspace restrictions. Resource protections can be adjusted through the inspector. Server enforcement applies independently of visible controls. [Browser evidence](testing/PHASE_3_REPORT.md#browser-evidence)

## FinOps

Use the existing neutral panels, compact controls and teal accent. The FinOps group appears for roles with cost access. Five active views share reporting currency and simulation labels. Disabled milestones remain visible but cannot be opened. The overview pairs monthly summaries with a daily trend, a service breakdown and shared budget alerts. Negative amounts retain a minus sign.

The explorer filters stored charges and shows original amounts next to reporting values. Coverage and missing data messages remain visible separately from reported estimates. Budget controls describe an advisory limit. Tables scroll inside their panels on narrow screens. See [browser evidence](testing/PHASE_4_REPORT.md#browser-evidence).

## Monitoring views

The existing console navigation adds a Monitoring group. Monitoring Overview summarizes current health and firing counts. Infrastructure Metrics and Resource Monitoring share provider, account, target and time-range controls. The resource view also distinguishes unsupported inventory from disconnected or permission-denied accounts. Uptime shows authorized endpoints, response codes, check history and recovery.

Every mock card names its simulated source. Unknown measurements display “No data” or a dash. A measured zero remains visible. The chart pairs each run with a value in the adjacent accessible table. The most recent sample and the requested history range are identified separately. Narrow screens keep the table within its own scroll region.

Alerts shows incident state and shared in-app read status. Alert Rules configures conditions and consecutive checks. Monitoring Settings controls scheduling, scenarios, expectations and temporary maintenance. Workspace changes reset the selected monitor. Role-based actions are enforced by the API. See [browser evidence](testing/PHASE_5_REPORT.md#browser-evidence).

## Security and Compliance

The console keeps its existing sidebar and workspace controls. Security Overview separates score from coverage and identifies the account, simulated source, policy version and assessment time. Security Assessment History shows each collection outcome. **View controls** expands a finished run, with its own pages of evidence and coverage calculated over the whole run. A later failure leaves earlier results available for review. Finding cards show severity and workflow state in text. Details include normalized evidence, first and last detection, episode, recommendations and review history.

Security Policies manages workspace requirements, exception review and per-account schedules. The scheduled fixture has its own selector, independent of the manual assessment fixture. Compliance Controls separates automated observations from manual review. Credential Security distinguishes the local reference status from simulated identity grants and expiration metadata. A missing value is unknown. Permission-denied, stale and unsupported states do not display a fresh score. See [browser evidence](testing/PHASE_6_REPORT.md#browser-evidence).
