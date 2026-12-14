import type { BillingAdapter, BillingRequest } from '@cloudpilot/provider-core';
import { amount, monthStart, shiftDay, type CostLine } from '@cloudpilot/shared';

// Each seven-day partition is a complete, deterministic statement for one mock payer.
async function costs({ payer, currency, start, end, cursor, signal }: BillingRequest) {
  signal.throwIfAborted();
  const items: CostLine[] = [];
  const until = [shiftDay(cursor ?? start, 7), end].sort()[0]!;
  for (let date = cursor ?? start; date < until; date = shiftDay(date, 1)) {
    const n = Number(date.slice(-2));
    const estimated = date >= monthStart(shiftDay(end, -1));
    const factor = currency === 'USD' ? 1n : 60n;
    function line(category: CostLine['category'], service: string, cents: number, usage?: [string, string]) {
      const billed = amount(BigInt(cents) * factor * 10000000n);
      items.push({
        sourceId: [date, service, category].join('/'),
        currency,
        category,
        service,
        periodStart: monthStart(date),
        periodEnd: monthStart(date, 1),
        chargeStart: date,
        chargeEnd: shiftDay(date, 1),
        billed,
        list: usage ? amount(BigInt(cents + 25) * factor * 10000000n) : null,
        effective: billed,
        estimated,
        region: usage ? 'mock-east' : null,
        project: usage ? 'Atlas' : null,
        environment: usage ? 'development' : null,
        resource: usage ? payer + '/' + service : null,
        tags: usage ? { team: 'Platform' } : {},
        quantity: usage?.[0] ?? null,
        unit: usage?.[1] ?? null,
        invoiceId: null,
        commitmentId: null,
      });
    }
    line('usage', 'Compute', 310 + ((n * 47) % 190), ['24', 'hours']);
    line('usage', 'Storage', 84 + n, [String(80 + n), 'GB-day']);
    if (n === 1) line('purchase', 'Subscription', 800);
    if (n === 3) line('credit', 'Promotional', -250);
    if (n === 5) line('discount', 'Compute', -70);
    if (n === 7) line('refund', 'Storage', -50);
    if (n === 9) line('adjustment', 'Compute', -12);
    if (n === 10) line('tax', 'Tax', 135);
  }
  return { payer, currency, items, next: until === end ? null : until, complete: true };
}
export const mockBilling = {
  async identify({ payer, currency }, signal) {
    signal.throwIfAborted();
    return { payer, currency };
  },
  costs,
  async usage(request) {
    const page = await costs(request);
    return { ...page, items: page.items.filter((x) => x.quantity !== null) };
  },
} satisfies BillingAdapter;
