/** New page orders for inserted and duplicated pages. Pure, so it is tested. */

/** `added` after `after` in `order`, or at the end when `after` is null or not in the order. */
export function insertAfter(
  order: readonly number[],
  after: number | null,
  added: readonly number[],
): number[] {
  const i = after === null ? -1 : order.indexOf(after);
  if (i < 0) return [...order, ...added];
  return [...order.slice(0, i + 1), ...added, ...order.slice(i + 1)];
}

/** Each page of `originals` followed by its copy (`copies[k]` is the copy of `originals[k]`). */
export function interleaveCopies(
  order: readonly number[],
  originals: readonly number[],
  copies: readonly number[],
): number[] {
  if (originals.length !== copies.length) throw new Error('Every page needs exactly one copy');
  const copyOf = new Map(originals.map((p, k) => [p, copies[k]!]));
  return order.flatMap((p) => (copyOf.has(p) ? [p, copyOf.get(p)!] : [p]));
}
