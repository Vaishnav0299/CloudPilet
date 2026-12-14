import type { CostLine, Currency } from '@cloudpilot/shared';

export interface Payer {
  payer: string;
  currency: Currency;
}
export interface BillingRequest extends Payer {
  start: string;
  end: string;
  cursor: string | null;
  signal: AbortSignal;
}
export interface BillingPage<T> extends Payer {
  items: T[];
  next: string | null;
  complete: boolean;
}
interface Statement extends Payer {
  id: string;
  start: string;
  end: string;
  total: string;
}
type FetchPage<T> = (request: BillingRequest) => Promise<BillingPage<T>>;
export interface BillingAdapter {
  identify(input: Payer, signal: AbortSignal): Promise<Payer>;
  costs?: FetchPage<CostLine>;
  usage?: FetchPage<Pick<CostLine, 'sourceId' | 'quantity' | 'unit' | 'service' | 'chargeStart'>>;
  invoices?: FetchPage<Statement & { finalized: boolean }>;
  credits?: FetchPage<Statement & { expires: string | null; remaining: string | null }>;
  forecasts?: FetchPage<Statement & { calculatedAt: string; method: string }>;
}
export function billingCapabilities(adapter?: BillingAdapter) {
  return {
    costs: !!adapter?.costs,
    usage: !!adapter?.usage,
    invoices: !!adapter?.invoices,
    credits: !!adapter?.credits,
    forecasts: !!adapter?.forecasts,
  };
}
