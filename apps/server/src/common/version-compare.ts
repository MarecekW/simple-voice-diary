/** Compares `x.y.z` versions. Returns <0, 0 or >0. Non-numeric parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): number[] => v.split(".").map((p) => Number.parseInt(p, 10) || 0);
  const [pa, pb] = [parse(a), parse(b)];
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export const isVersion = (v: string): boolean => /^\d+\.\d+\.\d+$/.test(v);
