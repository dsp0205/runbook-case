import { NextResponse } from "next/server";
import { CANDIDATE_EMAIL, WMT_LOADS_URL } from "@/lib/config";

/**
 * GET /api/fetch
 * Server-side proxy to Walmart open tenders.
 *
 * Why server-side (not browser → Walmart directly)?
 * - Avoids CORS failures
 * - Keeps auth pattern consistent with push
 * - Matches production integration style
 *
 * Failure modes handled:
 * - Network down / timeout
 * - 401 bad auth
 * - 429 rate limit
 * - Non-JSON body
 * - Missing loads array
 */
export async function GET() {
  try {
    const res = await fetch(WMT_LOADS_URL, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${CANDIDATE_EMAIL}`,
        Accept: "application/json",
      },
      // Always fresh tenders during the case
      cache: "no-store",
    });

    const text = await res.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      return NextResponse.json(
        {
          error: `Walmart returned non-JSON (HTTP ${res.status})`,
          detail: text.slice(0, 500),
        },
        { status: 502 }
      );
    }

    if (res.status === 401) {
      return NextResponse.json(
        {
          error: "Walmart rejected auth (401). Check hardcoded candidate email.",
          body,
        },
        { status: 401 }
      );
    }

    if (res.status === 429) {
      return NextResponse.json(
        {
          error: "Walmart rate limit (429). Wait and retry.",
          retryAfter: res.headers.get("Retry-After"),
          body,
        },
        { status: 429 }
      );
    }

    if (!res.ok) {
      return NextResponse.json(
        {
          error: `Walmart request failed (HTTP ${res.status})`,
          body,
        },
        { status: 502 }
      );
    }

    const envelope = body as { loads?: unknown; count?: number; source?: string };
    if (!envelope || !Array.isArray(envelope.loads)) {
      return NextResponse.json(
        {
          error: "Unexpected Walmart response shape — missing loads array",
          body,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      source: envelope.source ?? "WMT Freight Tender Portal",
      count: envelope.count ?? envelope.loads.length,
      loads: envelope.loads,
      identity: CANDIDATE_EMAIL,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: "Failed to reach Walmart portal",
        detail: err instanceof Error ? err.message : String(err),
      },
      { status: 502 }
    );
  }
}
