// Plan limits and the Pro price curve.
// The curve is a placeholder built from BotSpace's published points (500, 2,500, 10,000, 100,000, 1,000,000, 2,000,000).
// Replace with Vaelo's final price list before launch.
const PLANS = {
  free: { seats: 1, rules: 5 },
  pro: { seats: 5, rules: 10 },
  premium: { seats: null, rules: null }, // null = unlimited
};

const CURVE = [[500, 15], [2500, 20], [10000, 65], [100000, 420], [1000000, 3500], [2000000, 6600]];

function proPrice(engaged) {
  if (engaged <= CURVE[0][0]) return CURVE[0][1];
  for (let i = 1; i < CURVE.length; i++) {
    const [x0, y0] = CURVE[i - 1];
    const [x1, y1] = CURVE[i];
    if (engaged <= x1) return y0 + ((y1 - y0) * (engaged - x0)) / (x1 - x0);
  }
  return CURVE[CURVE.length - 1][1];
}

module.exports = { PLANS, proPrice };
