import { NextResponse } from "next/server";
import { CANDIDATE_EMAIL, SHV_LOADS_URL, WMT_LOADS_URL } from "@/lib/config";
import { sanitizeAll } from "@/lib/sanitize";
import type { PushResultItem, ShvLoad, WalmartTender } from "@/lib/types";

/**
 * POST /api/push
 * 1) Re-fetch open tenders (source of truth at push time)
 * 2) Sanitize each row per Dave / API rules
 * 3) POST accepted payloads to SHV SOR
 *
 * Why re-fetch on push (not trust client state)?
 * - Client could be stale or tampered
 * - Tenders are account-scoped; server always uses hardcoded email
 *
 * Failure modes:
 * - Sanitize fail per row → report, skip that row
 * - SHV 422 partial reject → surface per-load errors
 * - SHV 429 capacity/rate → surface Retry-After
 * - Batch vs single: API allows up to 50 in { loads: [] }
 */
export async function POST() {
  try {
    // --- 1. Fetch current tenders ---
    const wmtRes = await fetch(WMT_LOADS_URL, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${CANDIDATE_EMAIL}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });

    const wmtText = await wmtRes.text();
    let wmtBody: { loads?: WalmartTender[] };
    try {
      wmtBody = wmtText ? JSON.parse(wmtText) : { loads: [] };
    } catch {
      return NextResponse.json(
        { error: "Walmart returned non-JSON while preparing push", detail: wmtText.slice(0, 400) },
        { status: 502 }
      );
    }

    if (!wmtRes.ok) {
      return NextResponse.json(
        {
          error: `Cannot push — Walmart fetch failed (HTTP ${wmtRes.status})`,
          body: wmtBody,
        },
        { status: 502 }
      );
    }

    const tenders = Array.isArray(wmtBody.loads) ? wmtBody.loads : [];
    if (tenders.length === 0) {
      return NextResponse.json({
        results: [] as PushResultItem[],
        message: "No open tenders to sanitize and push.",
        identity: CANDIDATE_EMAIL,
      });
    }

    // --- 2. Sanitize ---
    const sanitized = sanitizeAll(tenders);
    const results: PushResultItem[] = [];
    const toPush: ShvLoad[] = [];

    for (const row of sanitized) {
      if (!row.ok || !row.load) {
        results.push({
          load_number: row.load_number,
          status: "sanitize_failed",
          message: row.errors.join("; ") || "Sanitize failed",
          errors: row.errors,
          flags: row.flags,
          notes: row.notes,
          sent: null,
        });
        continue;
      }
      toPush.push(row.load);
      // placeholder; updated after SHV response
      results.push({
        load_number: row.load_number,
        status: "pushed",
        flags: row.flags,
        notes: row.notes,
        sent: row.load,
      });
    }

    if (toPush.length === 0) {
      return NextResponse.json({
        results,
        message: "All tenders failed sanitize — nothing sent to SHV.",
        identity: CANDIDATE_EMAIL,
      });
    }

    // --- 3. Push batch to SHV ---
    const shvRes = await fetch(SHV_LOADS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${CANDIDATE_EMAIL}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ loads: toPush }),
      cache: "no-store",
    });

    const shvText = await shvRes.text();
    let shvBody: {
      status?: string;
      message?: string;
      accepted?: string[];
      rejected?: { load_number?: string; errors?: string[] }[];
    };
    try {
      shvBody = shvText ? JSON.parse(shvText) : {};
    } catch {
      return NextResponse.json(
        {
          error: `SHV returned non-JSON (HTTP ${shvRes.status})`,
          detail: shvText.slice(0, 500),
          results,
        },
        { status: 502 }
      );
    }

    if (shvRes.status === 401) {
      return NextResponse.json(
        {
          error: "SHV rejected auth (401). Check hardcoded candidate email.",
          body: shvBody,
          results,
        },
        { status: 401 }
      );
    }

    if (shvRes.status === 429) {
      return NextResponse.json(
        {
          error: "SHV rate limit or capacity (429). Max 50 stored loads / 30 POST rpm.",
          retryAfter: shvRes.headers.get("Retry-After"),
          body: shvBody,
          results,
        },
        { status: 429 }
      );
    }

    if (shvRes.status === 400) {
      return NextResponse.json(
        {
          error: "SHV rejected body as malformed (400)",
          body: shvBody,
          results,
        },
        { status: 400 }
      );
    }

    const accepted = new Set(shvBody.accepted ?? []);
    const rejectedMap = new Map<string, string[]>();
    for (const r of shvBody.rejected ?? []) {
      if (r.load_number) rejectedMap.set(r.load_number, r.errors ?? ["Rejected"]);
    }

    // Merge SHV outcome into results (only for rows we attempted to push)
    const finalResults = results.map((item) => {
      if (item.status === "sanitize_failed") return item;
      if (accepted.has(item.load_number)) {
        return {
          ...item,
          status: "pushed" as const,
          message: "Accepted into SHV system of record",
        };
      }
      if (rejectedMap.has(item.load_number)) {
        return {
          ...item,
          status: "rejected" as const,
          message: "Rejected by SHV SOR",
          errors: rejectedMap.get(item.load_number),
        };
      }
      // Unexpected: not in accepted or rejected
      if (shvRes.ok) {
        return {
          ...item,
          status: "error" as const,
          message: shvBody.message ?? `Unexpected SHV response (HTTP ${shvRes.status})`,
          errors: shvBody,
        };
      }
      return {
        ...item,
        status: "error" as const,
        message: shvBody.message ?? `SHV error HTTP ${shvRes.status}`,
        errors: shvBody,
      };
    });

    const pushedCount = finalResults.filter((r) => r.status === "pushed").length;

    return NextResponse.json({
      results: finalResults,
      message: shvBody.message ?? `${pushedCount}/${finalResults.length} accepted`,
      identity: CANDIDATE_EMAIL,
      shvHttpStatus: shvRes.status,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: "Push pipeline failed",
        detail: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
