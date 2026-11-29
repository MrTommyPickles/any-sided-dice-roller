/** Random sources. The app uses the platform CSPRNG; tests use a seeded generator. */
export type Rng = () => number;

export const cryptoRng: Rng = () => {
  const a = new Uint32Array(2);
  crypto.getRandomValues(a);
  // 53 random bits -> [0, 1)
  return (a[0] * 2 ** 21 + (a[1] >>> 11)) / 2 ** 53;
};

/** mulberry32 — small deterministic PRNG for reproducible tests. */
export function seededRng(seed: number): Rng {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uniformly distributed rotation (Shoemake), as [x, y, z, w]. */
export function randomQuaternion(rng: Rng): [number, number, number, number] {
  const u1 = rng();
  const u2 = rng() * 2 * Math.PI;
  const u3 = rng() * 2 * Math.PI;
  const a = Math.sqrt(1 - u1);
  const b = Math.sqrt(u1);
  return [a * Math.sin(u2), a * Math.cos(u2), b * Math.sin(u3), b * Math.cos(u3)];
}
