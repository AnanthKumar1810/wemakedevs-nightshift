export const cache = new Map();
export const billing = { overridesEnabled: false, rates: new Map() };

export function checkout(sku) {
  return cache.get(sku) ?? 100;
}

export function invoice(subtotal) {
  const rate = billing.overridesEnabled ? billing.rates.get('standard') : undefined;
  return subtotal + Math.round(subtotal * (rate ?? 0.18));
}
