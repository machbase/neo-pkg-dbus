import React, { useEffect, useState } from "react";
import { api } from "../api";
import { retentionStatusView } from "../retention-model";
import Icon from "./Icon";

// Read on entry/operator refresh, never on the five-second Job status poll.
export default function RetentionControl({ server, table, jobName, refreshKey = 0, disabled = false, onOpen }) {
  const key = JSON.stringify([server || "", table || "", jobName || "", refreshKey, disabled]);
  const [state, setState] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    const timer = setTimeout(() => controller.abort(), 30000);
    setState({ key, loading: true });
    async function read() {
      try {
        if (disabled) throw new Error("Save a Default Table before configuring Retention.");
        const target = jobName
          ? (await api.jobs.status(jobName, { signal: controller.signal })).job?.config?.database
          : { server, table };
        if (!target?.server || !target.table) throw new Error("Save a Database table before configuring Retention.");
        const info = await api.db.retention.get({ server: target.server, table: target.table }, { signal: controller.signal });
        if (current) setState({ key, info });
      } catch (_) {
        if (current) setState({ key, error: true });
      } finally { clearTimeout(timer); }
    }
    void read();
    return () => { current = false;clearTimeout(timer);controller.abort(); };
  }, [key, server, table, jobName, disabled]);
  const view = retentionStatusView(state?.key === key ? state : { loading: true });
  const title = disabled ? "Save a Default Table before configuring Retention." : view.title;
  return <span className="neo-retention-control">
    <button className="neo-button" type="button" disabled={disabled} title={title} onClick={onOpen}><Icon name="auto_delete" />Retention</button>
    <span className={`neo-retention-status neo-retention-status--${view.tone}`} role="status" aria-label="Retention status" title={title}>{view.label}</span>
  </span>;
}
