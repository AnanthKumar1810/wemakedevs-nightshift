// Deliberate fixture bug. A promotion changes subsequent regular purchases.
const prices = new Map([['coffee', 100], ['tea', 60]]);
export function quote(item, discount = 0) {
  const total = prices.get(item) - discount;
  prices.set(item, total);
  return total;
}
