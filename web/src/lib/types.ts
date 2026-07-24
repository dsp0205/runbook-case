/** Raw tender shape from Walmart GET /api/sap/loads */
export type WalmartTender = {
  load_no: string;
  tender_id?: string;
  frt_ord_no: string;
  carrier_scac?: string;
  shipper_nm: string;
  vendor_nbr?: string;
  orig_city: string;
  orig_st: string;
  dc_nbr?: string;
  dest_city: string;
  dest_st: string;
  dept_nbr?: string;
  shp_dt: string;
  del_dt: string;
  pallet_cnt?: string;
  case_cnt?: string;
  wgt: string | null;
  dist_mi?: string;
  hazmat_flg?: string;
  mode: string;
};

/** SHV SOR payload — all fields required by API docs */
export type ShvLoad = {
  load_number: string;
  bol_number: string;
  shipper_name: string;
  origin_city: string;
  origin_state: string;
  destination_city: string;
  destination_state: string;
  ship_date: string;
  delivery_date: string;
  weight: number;
  equipment_type: "Dry Van 53'" | "Reefer 53'";
};

export type SanitizeFlag =
  | "WEIGHT_OVER_45K_MANUAL_GATE"
  | "MODE_FRESH_MANUAL_ESCALATION"
  | "MODE_UNKNOWN_DEFAULTED"
  | "WEIGHT_MISSING_OR_UNPARSEABLE"
  | "DATE_FORMAT_UNEXPECTED";

export type SanitizeResult = {
  ok: boolean;
  load_number: string;
  load?: ShvLoad;
  flags: SanitizeFlag[];
  errors: string[];
  /** Human-readable notes for UI / ops transparency */
  notes: string[];
};

export type PushResultItem = {
  load_number: string;
  status: "pushed" | "sanitize_failed" | "rejected" | "error";
  message?: string;
  errors?: string[] | unknown;
  flags?: SanitizeFlag[];
  notes?: string[];
  sent?: ShvLoad | null;
};
