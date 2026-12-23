/** Which of `n` ways to do something this time. Goes through them all, shuffled, before repeating any. */
const bags = new Map<string, { left: number[]; last: number }>();
export function vary(what: string, n: number): number {
  let bag = bags.get(what);
  if (!bag) bags.set(what, (bag = { left: [], last: -1 }));
  if (!bag.left.length) bag.left = Array.from({ length: n }, (_, i) => i);
  // The first of a new round can't be the last of the old one.
  const pool = bag.left.length > 1 ? bag.left.filter((i) => i !== bag!.last) : bag.left;
  const pick = pool[Math.floor(Math.random() * pool.length)]!;
  bag.left = bag.left.filter((i) => i !== pick);
  return (bag.last = pick);
}
