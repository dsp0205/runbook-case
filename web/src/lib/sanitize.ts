import type {
  SanitizeFlag,
  SanitizeResult,
  ShvLoad,
  WalmartTender,
} from "./types";

/** Manual process threshold from Dave (Part 1). Part 2 still pushes; we only FLAG. */
export const WEIGHT_MANUAL_LIMIT_LBS = 45_000;

/**
 * Trim all string fields. SHV rejects leading/trailing whitespace.
 * Failure mode if skipped: 422 on bol_number / shipper_name / mode-derived fields.
 */
export function cleanString(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

/**
 * Walmart dates are MMDDYYYY (API docs + Dave).
 * SHV requires DDMMYYYY (API 422 example proves this).
 *
 * Failure modes:
 * - No flip → SHV rejects with "looks like MMDDYYYY"
 * - Already DDMM (unlikely from WMT) → would double-flip wrong day
 * - Non-8-digit / non-numeric → flag + error
 *
 * UI sometimes shows 08/13/2026; API always sends 08132026.
 */
export function flipDateMmddToDdmm(raw: unknown): {
  value: string | null;
  error?: string;
  unexpected?: boolean;
} {
  const s = cleanString(raw);
  if (!s) return { value: null, error: "Date is empty" };

  // API form: MMDDYYYY
  if (/^\d{8}$/.test(s)) {
    const mm = s.slice(0, 2);
    const dd = s.slice(2, 4);
    const yyyy = s.slice(4, 8);
    const month = Number(mm);
    const day = Number(dd);
    if (month < 1 || month > 12 || day < 1 || day > 31) {
      return {
        value: null,
        error: `Date components out of range in "${s}" (expected MMDDYYYY)`,
        unexpected: true,
      };
    }
    return { value: `${dd}${mm}${yyyy}` };
  }

  // UI form sometimes: MM/DD/YYYY
  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) {
    const mm = slash[1].padStart(2, "0");
    const dd = slash[2].padStart(2, "0");
    const yyyy = slash[3];
    return { value: `${dd}${mm}${yyyy}`, unexpected: true };
  }

  return {
    value: null,
    error: `Unrecognized date format "${s}" (expected MMDDYYYY)`,
    unexpected: true,
  };
}

/**
 * Parse display weight like "37,340 lbs", "39,880 LBS", "39440".
 * SHV wants a JSON number, whole pounds, no units/commas.
 *
 * Failure modes:
 * - Leave "lbs" → type/format rejection
 * - Leave commas → parse failure or wrong number
 * - null weight → cannot build valid SOR row
 * - non-numeric garbage → error
 */
export function parseWeightLbs(raw: unknown): {
  value: number | null;
  error?: string;
} {
  if (raw === null || raw === undefined || cleanString(raw) === "") {
    return { value: null, error: "Weight is missing" };
  }
  const digits = cleanString(raw).replace(/[^\d]/g, "");
  if (!digits) {
    return { value: null, error: `Weight has no digits: "${raw}"` };
  }
  const n = Number(digits);
  if (!Number.isFinite(n) || n < 0) {
    return { value: null, error: `Weight unparseable: "${raw}"` };
  }
  // Whole pounds only
  return { value: Math.round(n) };
}

/**
 * Map Walmart mode → SHV equipment_type.
 * Dave: AMBIENT → Dry Van; refrigerated/freezer → Reefer.
 * API requires exact strings: "Dry Van 53'" | "Reefer 53'"
 *
 * Failure modes:
 * - Exact-match only fails on " wmt freezer " / mixed case
 * - Choosing Reefer for AMBIENT → shipper may reject at dock (ops risk)
 * - FRESH: Dave says escalate; Part 2 says load all → Reefer + flag
 * - Unknown mode: default Reefer is a judgment call (FLAGGED) — not 100% certain
 */
export function mapModeToEquipment(rawMode: unknown): {
  equipment: ShvLoad["equipment_type"] | null;
  flags: SanitizeFlag[];
  notes: string[];
  error?: string;
} {
  const flags: SanitizeFlag[] = [];
  const notes: string[] = [];
  const mode = cleanString(rawMode).toUpperCase().replace(/\s+/g, " ");

  if (!mode) {
    return {
      equipment: null,
      flags,
      notes,
      error: "Mode is empty — cannot choose equipment",
    };
  }

  // Ambient / room temp → Dry Van
  if (mode === "AMBIENT" || mode.includes("AMBIENT") || mode === "DRY") {
    return {
      equipment: "Dry Van 53'",
      flags,
      notes: [`Mode "${cleanString(rawMode)}" → Dry Van 53' (room temp)`],
    };
  }

  // Fresh: manual process escalates; Part 2 still requires a valid equipment value
  if (mode === "FRESH" || mode.includes("FRESH")) {
    flags.push("MODE_FRESH_MANUAL_ESCALATION");
    notes.push(
      `Mode "${cleanString(rawMode)}": Dave would email Walmart for temp range. Part 2 loads all records — using Reefer 53' and flagging.`
    );
    return { equipment: "Reefer 53'", flags, notes };
  }

  // Freezer / reefer / refrigerated / aliases like "wmt freezer"
  if (
    mode.includes("FREEZER") ||
    mode.includes("REEFER") ||
    mode.includes("REFRIGER") ||
    mode.includes("COLD") ||
    mode.includes("FROZEN")
  ) {
    return {
      equipment: "Reefer 53'",
      flags,
      notes: [`Mode "${cleanString(rawMode)}" → Reefer 53' (temp-controlled)`],
    };
  }

  // Unknown — judgment call. Prefer Reefer to avoid ambient product in uncontrolled trailer? 
  // Actually for unknown, Dry Van might be safer for non-food... We don't know.
  // Flag heavily. Default Reefer is conservative for food shippers in this dataset,
  // but WRONG if it was dry goods mislabeled. Operator must review flags.
  flags.push("MODE_UNKNOWN_DEFAULTED");
  notes.push(
    `Unknown mode "${cleanString(rawMode)}": defaulted to Reefer 53'. Review before relying on this load.`
  );
  return { equipment: "Reefer 53'", flags, notes };
}

/**
 * Full tender → SHV load transform.
 * Part 2: do NOT block on 45k or FRESH; still flag them for transparency.
 */
export function sanitizeTender(tender: WalmartTender): SanitizeResult {
  const flags: SanitizeFlag[] = [];
  const notes: string[] = [];
  const errors: string[] = [];

  const load_number = cleanString(tender.load_no);
  if (!load_number) errors.push("load_no is empty");

  const bol_number = cleanString(tender.frt_ord_no);
  if (!bol_number) errors.push("frt_ord_no (BOL) is empty");

  const shipper_name = cleanString(tender.shipper_nm);
  if (!shipper_name) errors.push("shipper_nm is empty");

  const origin_city = cleanString(tender.orig_city);
  const origin_state = cleanString(tender.orig_st);
  const destination_city = cleanString(tender.dest_city);
  const destination_state = cleanString(tender.dest_st);

  if (!origin_city || !origin_state) errors.push("Origin city/state incomplete");
  if (!destination_city || !destination_state)
    errors.push("Destination city/state incomplete");

  const ship = flipDateMmddToDdmm(tender.shp_dt);
  const del = flipDateMmddToDdmm(tender.del_dt);
  if (ship.unexpected || del.unexpected) flags.push("DATE_FORMAT_UNEXPECTED");
  if (ship.error) errors.push(`ship_date: ${ship.error}`);
  if (del.error) errors.push(`delivery_date: ${del.error}`);
  if (ship.value) notes.push(`Ship date ${cleanString(tender.shp_dt)} → ${ship.value} (DDMMYYYY)`);
  if (del.value)
    notes.push(`Delivery date ${cleanString(tender.del_dt)} → ${del.value} (DDMMYYYY)`);

  const weightParsed = parseWeightLbs(tender.wgt);
  if (weightParsed.error) {
    flags.push("WEIGHT_MISSING_OR_UNPARSEABLE");
    errors.push(weightParsed.error);
  } else if (
    weightParsed.value !== null &&
    weightParsed.value > WEIGHT_MANUAL_LIMIT_LBS
  ) {
    // Part 1: stop and fix on Walmart. Part 2: still push, flag only.
    flags.push("WEIGHT_OVER_45K_MANUAL_GATE");
    notes.push(
      `Weight ${weightParsed.value} lbs exceeds 45,000. Dave would run Walmart correction before building. Part 2 still pushes.`
    );
  }

  const equip = mapModeToEquipment(tender.mode);
  flags.push(...equip.flags);
  notes.push(...equip.notes);
  if (equip.error) errors.push(equip.error);

  if (errors.length > 0 || !equip.equipment || weightParsed.value === null) {
    return {
      ok: false,
      load_number: load_number || "(missing)",
      flags,
      errors,
      notes,
    };
  }

  // Enforce SHV string limits (200 chars) and no edge whitespace (already trimmed)
  const load: ShvLoad = {
    load_number: load_number.slice(0, 200),
    bol_number: bol_number.slice(0, 200),
    shipper_name: shipper_name.slice(0, 200),
    origin_city: origin_city.slice(0, 200),
    origin_state: origin_state.slice(0, 200),
    destination_city: destination_city.slice(0, 200),
    destination_state: destination_state.slice(0, 200),
    ship_date: ship.value!,
    delivery_date: del.value!,
    weight: weightParsed.value,
    equipment_type: equip.equipment,
  };

  return { ok: true, load_number, load, flags, errors: [], notes };
}

export function sanitizeAll(tenders: WalmartTender[]): SanitizeResult[] {
  return tenders.map(sanitizeTender);
}
