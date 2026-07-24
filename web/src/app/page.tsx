"use client";

import { useMemo, useState } from "react";
import { CANDIDATE_EMAIL } from "@/lib/config";
import type { PushResultItem, WalmartTender } from "@/lib/types";

const RAW_COLUMNS: (keyof WalmartTender)[] = [
  "load_no",
  "frt_ord_no",
  "shipper_nm",
  "orig_city",
  "orig_st",
  "dest_city",
  "dest_st",
  "shp_dt",
  "del_dt",
  "wgt",
  "mode",
];

export default function HomePage() {
  const [loads, setLoads] = useState<WalmartTender[] | null>(null);
  const [results, setResults] = useState<PushResultItem[] | null>(null);
  const [fetching, setFetching] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canPush = useMemo(
    () => !!loads && loads.length > 0 && !fetching && !pushing,
    [loads, fetching, pushing]
  );

  async function handleFetch() {
    setFetching(true);
    setError(null);
    setResults(null);
    try {
      const res = await fetch("/api/fetch", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `Fetch failed (HTTP ${res.status})`);
      }
      setLoads(Array.isArray(data.loads) ? data.loads : []);
    } catch (e) {
      setLoads(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setFetching(false);
    }
  }

  async function handlePush() {
    setPushing(true);
    setError(null);
    try {
      const res = await fetch("/api/push", { method: "POST", cache: "no-store" });
      const data = await res.json();
      if (!res.ok && !Array.isArray(data.results)) {
        throw new Error(data?.error || `Push failed (HTTP ${res.status})`);
      }
      if (data.error && !data.results) {
        throw new Error(data.error);
      }
      setResults(Array.isArray(data.results) ? data.results : []);
      if (data.error) {
        setError(String(data.error));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPushing(false);
    }
  }

  const pushedOk = results?.filter((r) => r.status === "pushed").length ?? 0;

  return (
    <div className="wrap">
      <header className="header">
        <h1>Walmart → SHV Logistics Load Builder</h1>
        <p className="sub">
          Fetch open Walmart freight tenders, sanitize them with the SHV build
          rules (date flip, weight parse, mode → equipment, trim), and push into
          the TMS. Auth identity:{" "}
          <span className="email">{CANDIDATE_EMAIL}</span>
        </p>
      </header>

      <div className="buttons">
        <button className="primary" onClick={handleFetch} disabled={fetching || pushing}>
          {fetching ? "Fetching…" : "1 · Fetch loads"}
        </button>
        <button className="push" onClick={handlePush} disabled={!canPush}>
          {pushing ? "Pushing…" : "2 · Sanitize & push"}
        </button>
      </div>

      <p className="hint">
        Fetch first to inspect raw tenders. Sanitize &amp; push re-fetches from
        Walmart, applies transforms server-side, then upserts into SHV.
      </p>

      {error && <div className="err-banner">{error}</div>}

      {loads && (
        <section>
          <h2>Raw tenders from Walmart portal ({loads.length})</h2>
          {loads.length === 0 ? (
            <p className="muted">No open tenders returned.</p>
          ) : (
            <div className="tablewrap">
              <table>
                <thead>
                  <tr>
                    {RAW_COLUMNS.map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {loads.map((row, i) => (
                    <tr key={`${row.load_no}-${i}`}>
                      {RAW_COLUMNS.map((c) => (
                        <td key={c}>{String(row[c] ?? "")}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {results && (
        <section>
          <h2>
            Push results ({pushedOk}/{results.length} accepted)
          </h2>
          {results.map((item, i) => (
            <div key={`${item.load_number}-${i}`} className={`card ${item.status}`}>
              <h3>
                <span className={`badge ${item.status}`}>{item.status}</span>
                {item.load_number || "(no load number)"}
              </h3>
              {item.message && item.status !== "pushed" && (
                <div className="errmsg">{item.message}</div>
              )}
              {item.flags && item.flags.length > 0 && (
                <div className="flags">
                  {item.flags.map((f) => (
                    <span key={f} className="flag">
                      {f}
                    </span>
                  ))}
                </div>
              )}
              {item.notes && item.notes.length > 0 && (
                <ul className="notes">
                  {item.notes.map((n, idx) => (
                    <li key={idx}>{n}</li>
                  ))}
                </ul>
              )}
              {item.errors != null && item.status !== "pushed" && (
                <pre>{JSON.stringify(item.errors, null, 2)}</pre>
              )}
              <div className="kv">Sent to TMS:</div>
              <pre>{JSON.stringify(item.sent, null, 2)}</pre>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
