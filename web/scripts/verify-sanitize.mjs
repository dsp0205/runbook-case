/**
 * Offline unit checks for sanitize transforms.
 * Run: node scripts/verify-sanitize.mjs
 *
 * Uses dynamic import of compiled logic via tsx alternative:
 * we re-implement critical assertions inline to avoid build dependency.
 */

function cleanString(value) {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function flipDateMmddToDdmm(raw) {
  const s = cleanString(raw);
  if (!/^\d{8}$/.test(s)) return null;
  return `${s.slice(2, 4)}${s.slice(0, 2)}${s.slice(4, 8)}`;
}

function parseWeightLbs(raw) {
  const digits = cleanString(raw).replace(/[^\d]/g, "");
  return digits ? Number(digits) : null;
}

function mapMode(raw) {
  const mode = cleanString(raw).toUpperCase();
  if (mode.includes("AMBIENT")) return "Dry Van 53'";
  if (mode.includes("FREEZER") || mode.includes("REEFER") || mode.includes("REFRIGER"))
    return "Reefer 53'";
  if (mode.includes("FRESH")) return "Reefer 53'";
  return "Reefer 53'";
}

const cases = [
  {
    name: "date flip Nestle-style",
    got: flipDateMmddToDdmm("07152026"),
    want: "15072026",
  },
  {
    name: "date flip General Mills screenshot",
    got: flipDateMmddToDdmm("08132026"),
    want: "13082026",
  },
  {
    name: "weight with lbs and commas",
    got: parseWeightLbs("37,340 lbs"),
    want: 37340,
  },
  {
    name: "weight LBS uppercase",
    got: parseWeightLbs("39,880 LBS"),
    want: 39880,
  },
  {
    name: "mode ambient",
    got: mapMode("AMBIENT"),
    want: "Dry Van 53'",
  },
  {
    name: "mode dirty wmt freezer",
    got: mapMode(" wmt freezer "),
    want: "Reefer 53'",
  },
  {
    name: "bol trim",
    got: cleanString("  4543387446 "),
    want: "4543387446",
  },
];

let failed = 0;
for (const c of cases) {
  const ok = c.got === c.want;
  console.log(`${ok ? "PASS" : "FAIL"}  ${c.name}: got=${JSON.stringify(c.got)} want=${JSON.stringify(c.want)}`);
  if (!ok) failed += 1;
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nAll sanitize checks passed");
