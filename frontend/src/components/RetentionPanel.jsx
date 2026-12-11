import React, { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { MAX_RETENTION_SECONDS, RETENTION_UNITS, retentionPeriodText, retentionSeconds, retentionTableStatsView } from "../retention-model";

const emptyPeriod = () => ({ value: "", unit: "" });
function message(failure) {
  const reason = failure?.name === "AbortError"
    ? "The request timed out. Its database outcome is unknown. Reload the current settings before retrying."
    : failure?.message || String(failure);
  const warnings = Array.isArray(failure?.details?.warnings) ? failure.details.warnings.filter(value => typeof value === "string") : [];
  return [reason, ...warnings].join(" ");
}

function PeriodInput({ label, value, onChange, interval, disabled }) {
  const units = interval ? RETENTION_UNITS.filter(unit => unit.value !== "MONTH") : RETENTION_UNITS;
  const factor = units.find(unit => unit.value === value.unit)?.seconds || 1;
  const maximum = Math.floor(MAX_RETENTION_SECONDS / factor);
  const invalid = Boolean(value.unit && value.value !== "" && retentionSeconds(value, interval) === null);
  return <div className="neo-field"><span>{label}</span><div className="neo-retention-period">
    <input aria-label={label} inputMode="numeric" type="number" min="1" step="1" max={maximum} aria-invalid={invalid || undefined} value={value.value} disabled={disabled} onChange={event => onChange({ ...value, value: event.target.value })} />
    <select aria-label={`${label} unit`} value={value.unit} disabled={disabled} onChange={event => onChange({ ...value, unit: event.target.value })}><option value="" disabled>Unit…</option>{units.map(unit => <option key={unit.value} value={unit.value}>{unit.label}</option>)}</select>
  </div>{invalid ? <small role="alert">Enter a whole number from 1 to {maximum.toLocaleString()}.</small> : null}</div>;
}

export default function RetentionPanel({ target, onClose, onChanged = () => {} }) {
  const [info, setInfo] = useState(null), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [duration, setDuration] = useState(emptyPeriod), [interval, setInterval] = useState(emptyPeriod);
  const [confirm, setConfirm] = useState(null);
  const alive = useRef(true), sequence = useRef(0), pending = useRef(false), focus = useRef(null);
  async function request(operation) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try { return await operation({ signal: controller.signal }); }
    finally { clearTimeout(timer); }
  }
  async function readTarget() {
    const selected = target.jobName
      ? (await request(options => api.jobs.status(target.jobName, options))).job.config.database : target;
    return request(options => api.db.retention.get({ server: selected.server, table: selected.table, includeStats: true }, options));
  }
  async function load() {
    const id = ++sequence.current;
    setLoading(true);setError("");setNotice("");setInfo(null);setConfirm(null);
    try {
      const value = await readTarget();
      if (alive.current && id === sequence.current) setInfo(value);
    } catch (failure) { if (alive.current && id === sequence.current) setError(message(failure)); }
    finally { if (alive.current && id === sequence.current) setLoading(false); }
  }
  useEffect(() => {
    alive.current = true;void load();focus.current?.focus();
    return () => { alive.current = false;sequence.current++; };
  }, []);
  async function apply() {
    if (!confirm || pending.current || !info?.exists) return;
    pending.current = true;setBusy(true);setError("");setNotice("");
    const selected = { server: info.server, table: info.table, context: info.context };
    const captured = confirm;
    try {
      const result = await request(options => captured === "add"
        ? api.db.retention.add({ ...selected, duration: { ...duration }, interval: { ...interval } }, options)
        : api.db.retention.remove({ ...selected, policyName: info.policy.name, durationSeconds: info.policy.durationSeconds, intervalSeconds: info.policy.intervalSeconds }, options));
      // Keep a submitted mutation alive when the dialog/route closes. Database
      // work is not rolled back by a React unmount; the next opening reads DB.
      onChanged();
      if (alive.current) {
        setInfo(result);setConfirm(null);setDuration(emptyPeriod());setInterval(emptyPeriod());
        setNotice(result.warnings?.length ? result.warnings.join(" ") : captured === "add" ? "Retention was applied." : "Retention was disabled for this table.");
        // A statistics-refresh failure must not turn an acknowledged policy
        // mutation into a reported failure. The next opening also rereads DB.
        try { const actual = await readTarget();if (alive.current) setInfo(actual); }
        catch (_) { if (alive.current) setInfo({ ...result, stats: { error: "Table statistics could not be refreshed. Refresh to retry." } }); }
      }
    } catch (failure) {
      if (alive.current) {
        setError(message(failure));setConfirm(null);setInfo(null);
        // Preserve the original failure while recovering the authoritative DB
        // state, including a successful mutation whose response was lost.
        try { const actual = await readTarget();if (alive.current) setInfo(actual); } catch (_) {}
      }
    } finally { pending.current = false;if (alive.current) setBusy(false); }
  }
  const canAdd = info?.exists && !info.policy && retentionSeconds(duration) !== null && retentionSeconds(interval, true) !== null;
  const stats = retentionTableStatsView(info?.stats);
  return <div className="neo-retention-panel" ref={focus} tabIndex={-1}>
    {loading ? <p className="neo-message" aria-live="polite">Loading Retention…</p> : null}
    {error ? <p className="neo-message neo-message--error" role="alert">{error}</p> : null}
    {notice ? <p className="neo-message" role="status">{notice}</p> : null}
    {info ? <>
      <dl className="neo-retention-details"><dt>Database Server</dt><dd>{info.server}</dd><dt>Table</dt><dd>{info.owner}.{info.table}</dd></dl>
      {!info.exists ? <p className="neo-message" role="status">This table does not exist. Create it before configuring Retention.</p> : <>
        <dl className="neo-retention-details" aria-label="Stored data statistics">
          <dt>{`First data (${stats.timeZone})`}</dt><dd>{stats.minTime}</dd><dt>{`Last data (${stats.timeZone})`}</dt><dd>{stats.maxTime}</dd>
          <dt>Data period</dt><dd>{stats.duration}</dd><dt>Total records</dt><dd>{stats.rowCount}</dd>
          <dt>Average records / min</dt><dd>{stats.averagePerMinute}</dd>
        </dl>
        {info.stats?.error ? <p className="neo-message" role="status">{info.stats.error}</p> : null}
        <p>The average is based on stored records and their data period (at least 1 second), not the current input rate. Statistics may take time to reflect new or deleted data. Refresh to update.</p>
        <p>This setting applies to the entire table, including data from other Jobs using it.</p>
        {info.policy ? <dl className="neo-retention-details"><dt>Policy</dt><dd>{info.policy.name}</dd><dt>Keep data for</dt><dd>{retentionPeriodText(info.policy.durationSeconds)}</dd><dt>Check every</dt><dd>{retentionPeriodText(info.policy.intervalSeconds)}</dd><dt>State</dt><dd>{info.policy.state}</dd></dl> : <p role="status">No Retention policy is applied.</p>}
        {confirm ? <div className="neo-retention-confirm">
          <strong>{confirm === "add" ? "Apply Retention?" : "Disable Retention?"}</strong>
          {confirm === "add" ? <>
            <p>Keep data for <strong>{retentionPeriodText(retentionSeconds(duration))}</strong>. Check every <strong>{retentionPeriodText(retentionSeconds(interval, true))}</strong>.</p>
            <p>Existing data older than this period will also be deleted. Deleted data cannot be recovered by removing the policy.</p>
          </> : <p>This stops automatic deletion for this table. It does not delete the table or stored data. Unused package-managed policy objects are removed; external and shared policy objects are preserved.</p>}
          <p>Physical disk space may be reclaimed gradually. After a disk protection stop, wait for available space and start collection manually.</p>
          <div className="neo-actions"><button className="neo-button" type="button" disabled={busy} onClick={() => setConfirm(null)}>Back</button><button className={`neo-button ${confirm === "add" ? "neo-button--primary" : "neo-button--danger"}`} type="button" disabled={busy} onClick={() => { void apply(); }}>{busy ? "Applying…" : confirm === "add" ? "Apply Retention" : "Disable Retention"}</button></div>
        </div> : <>
          {!info.policy ? <><p>Use positive whole numbers. Select a unit for each period.</p><div className="neo-form-grid"><PeriodInput label="Keep data for" value={duration} onChange={setDuration} disabled={busy} /><PeriodInput label="Check every" value={interval} onChange={setInterval} interval disabled={busy} /></div></> : null}
          <div className="neo-actions">{info.policy ? <button className="neo-button neo-button--danger" type="button" disabled={busy} onClick={() => setConfirm("remove")}>Delete Retention</button> : <button className="neo-button neo-button--primary" type="button" disabled={busy || !canAdd} onClick={() => setConfirm("add")}>Add Retention</button>}</div>
        </>}
      </>}
    </> : null}
    <footer className="neo-modal__footer"><button className="neo-button" type="button" disabled={busy || loading} onClick={() => { void load(); }}>{error ? "Reload Settings" : "Refresh"}</button><button className="neo-button" type="button" onClick={onClose}>Close</button></footer>
  </div>;
}
