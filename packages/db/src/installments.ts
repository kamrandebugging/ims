/** Equal parts of an amount. The paisa that are left over go to the first parts, one each. */
export function splitEvenly(totalPaisa: bigint, parts: number): bigint[] {
  const count = BigInt(parts);
  return Array.from(
    { length: parts },
    (_, i) => totalPaisa / count + (BigInt(i) < totalPaisa % count ? 1n : 0n),
  );
}
