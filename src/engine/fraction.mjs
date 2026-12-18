
const abs = x => (x < 0n ? -x : x);
function gcd(a, b) {
  a = abs(a); b = abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

export class Frac {
  constructor(n, d = 1n) {
    if (typeof n !== 'bigint' || typeof d !== 'bigint') throw new TypeError('Frac needs BigInt parts');
    if (d === 0n) throw new RangeError('Fraction with a zero denominator');
    if (d < 0n) { n = -n; d = -d; }
    const g = gcd(n, d) || 1n;
    this.n = n / g;
    this.d = d / g;
    Object.freeze(this);
  }

  static of(n, d = 1) { return new Frac(BigInt(n), BigInt(d)); }

  add(o) { return new Frac(this.n * o.d + o.n * this.d, this.d * o.d); }
  sub(o) { return new Frac(this.n * o.d - o.n * this.d, this.d * o.d); }
  mul(o) { return new Frac(this.n * o.n, this.d * o.d); }
  div(o) {
    if (o.n === 0n) throw new RangeError('Division by zero');
    return new Frac(this.n * o.d, this.d * o.n);
  }
  isZero() { return this.n === 0n; }
  cmp(o) {
    const l = this.n * o.d, r = o.n * this.d;
    return l < r ? -1 : l > r ? 1 : 0;
  }
  lt(o) { return this.cmp(o) < 0; }
  le(o) { return this.cmp(o) <= 0; }
  gt(o) { return this.cmp(o) > 0; }
  ge(o) { return this.cmp(o) >= 0; }
  eq(o) { return this.cmp(o) === 0; }

  round() {
    const q = abs(this.n) * 2n + this.d, r = (q / (2n * this.d));
    return this.n < 0n ? -r : r;
  }

  toFixed(dp) {
    const scale = 10n ** BigInt(dp);
    const scaled = this.mul(new Frac(scale)).round();
    const sign = scaled < 0n ? '-' : '';
    const digits = abs(scaled).toString().padStart(dp + 1, '0');
    return dp ? `${sign}${digits.slice(0, -dp)}.${digits.slice(-dp)}` : `${sign}${digits}`;
  }

  toString() { return `${this.n}/${this.d}`; }
}

export const ZERO = Frac.of(0);
export const ONE = Frac.of(1);
