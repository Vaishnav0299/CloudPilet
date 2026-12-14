# FOCUS mapping

CloudPilot uses [FOCUS 1.2](https://focus.finops.org/docs/specification/v1-2/) terminology as a reference. This internal model is a subset and has not undergone conformance validation. The mock source supplies daily UTC intervals. The [billing period end](https://focus.finops.org/docs/specification/v1-2/columns/billing-period-end/) is exclusive.

| Reference concept | Internal field | Handling |
| --- | --- | --- |
| BillingAccountId | payer | Workspace and provider form the identity namespace |
| BillingPeriodStart and BillingPeriodEnd | periodStart, periodEnd | Calendar month boundaries |
| ChargePeriodStart and ChargePeriodEnd | chargeStart, chargeEnd | Daily boundaries for the mock source |
| BillingCurrency | currency | Preserved alongside each measure |
| BilledCost | billed | Signed charge used by advisory budgets |
| EffectiveCost | effective | Separate provider measure, nullable |
| ListCost | list | Separate undiscounted measure, nullable |
| ConsumedQuantity and ConsumedUnit | quantity, unit | Both present or both missing |
| ServiceName, RegionId, ResourceId and Tags | service, region, resource, tags | Preserve missing values |
| InvoiceId | invoiceId | Optional reference only |

Source IDs, revision IDs, estimate flags, environment, project and commitment references are internal fields. Local category names include refunds, discounts and adjustments. They are not a direct FOCUS ChargeCategory enumeration. No FOCUS file import or export is enabled.
