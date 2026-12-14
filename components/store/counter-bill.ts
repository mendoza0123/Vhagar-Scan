// The bill in progress at the Counter, kept in the browser (survives a refresh or a
// dead hotspot). The Exchange page hands its returned pieces over through it.
export const COUNTER_KEY = "vhagar.counter.v1";

export type ExchangeInBill = {
  of: number;       // the bill being exchanged
  bill_no: string;
  lines: { item: number; sku: string; name: string; size: string; price: number; qty: number; codes: string[] }[];
};
export type CreditInBill = { note_no: string; balance: number; valid_until: string };
