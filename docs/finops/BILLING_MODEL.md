# Billing model

A workspace owns one or more billing accounts. A payer is unique by workspace, provider and normalized external ID. A payer can have multiple infrastructure connections. A connection can have only one payer. A mock payer may also exist independently. Changing mappings does not move charges or multiply spend. The simulator treats each distinct payer ID as a separate dataset. It cannot verify real organization hierarchies.

## Precision and currency

Signed decimal strings enter PostgreSQL NUMERIC(38,9). Inputs allow up to 20 integer digits and nine fractional digits. Larger precision is rejected. Integer billionths represented as BigInt handle summation and threshold checks. For each charge the conversion multiplies its source amount by the exact directed rate for its UTC charge date. Round once per line to nine places, with ties away from zero. Source amounts and currencies remain unchanged.

USD is the initial reporting currency. USD and INR are supported. A workspace administrator can record a positive, dated, one-way rate, provenance and recording time. There is no default market rate, interpolation, inferred inverse or present-day fallback. Missing rates suppress the affected reporting total. Native subtotals remain separated by currency. No implied exchange rate exists between the simulator's two independent price schedules.

Select one measure at a time. Totals include signed tax, credits, refunds, discounts and adjustments as reported on distinct lines. A missing measure suppresses a complete total. Available original subtotals can cover fewer rows, with a missing count. Usage is summed separately by unit. It never becomes a price. A charge labeled actual is still distinct from a finalized invoice. Applied credits do not establish a remaining balance.

## Cost Explorer

Use an inclusive UTC `start` and exclusive `end` up to 366 days apart. The UI translates its inclusive Through date. Optional filters are account, provider, service, project, region, environment, resource, category and state. Choose billed, effective or list with `measure`. Group by day, month, provider, account, service, region, resource, project, environment, category or tag. For tag grouping supply a tag key in `tag`. Missing dimensions stay unallocated.

Group keys sort lexically. Pages start at 1 and support 1–100 groups. The summary covers all matching lines before paging. Results include coverage, estimated flags, counts, missing rates, missing measures, original values and reporting totals. The overview compares the current UTC month to the full previous month. The daily chart spans 30 calendar days. The bounded query currently groups matching records in server memory after indexed ledger filtering. Profile before deploying large provider exports.

See [FOCUS mapping](FOCUS_MAPPING.md) and [budget calculations](BUDGET_ENGINE.md).
