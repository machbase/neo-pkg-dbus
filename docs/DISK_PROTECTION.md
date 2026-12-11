# LS disk usage protection

Configure `ls.diskProtection` in `cgi-bin/conf.d/settings.json`. It applies to all LS Jobs sharing the collector and is disabled by default.

```json
"diskProtection": {
  "enabled": false,
  "mode": "percent",
  "limit": 90,
  "checkIntervalMs": 5000
}
```

- `enabled`: `false` stops measurement itself, including DB path queries, filesystem queries and directory scans.
- `mode`: `percent` or `bytes`; only one threshold applies.
- `limit`: a positive number up to 100 for percent. Byte mode accepts a positive integer or a string such as `"4096"`, `"512M"` or `"2G"`; K/M/G are case-insensitive binary multiples (1K=1,024 bytes, 1M=1,048,576 bytes, 1G=1,073,741,824 bytes). Use whole quantities; fractions and unsupported suffixes are rejected. The resulting byte count must not exceed 9,007,199,254,740,991. The internal file retains the unit notation, while the generated native policy and monitoring use numeric bytes. Equality blocks collection too. Default 90 is an initial setting, not a validated safe threshold for every workload.
- `checkIntervalMs`: 1,000–3,600,000 ms; default 5,000. Apply changes by stopping and starting the **Collector service**, not just a logical Job.

The monitor queries the configured default Database profile using the official SQL:

```sql
SELECT VALUE FROM V$PROPERTY WHERE NAME='DBS_PATH';
```

It uses the parent of that existing absolute DB directory as the protected root. For example, `DBS_PATH=/data/dbs` gives `/data`, containing `dbs`, `trc` and `conf`. No manual `dataPath` is required; the retired field is no longer read and can be removed from development configurations. Neo's own resolved property also covers omitted or relative `--data` options. JSH `/work`, the package directory and the executable's location are not used to guess the DB path. A fresh property query and OS measurement run on each check and Start; absent credentials, an unavailable property or an inaccessible path cause measurement failure. The monitor supervises one short-lived metadata helper with a 5-second deadline, cancellation and child reaping. This bounds an unresponsive driver handshake without leaving blocked threads/connections in the daemon; OFF creates no helper. The helper uses a private pipe, receives no password argument, and exits with its parent. The discovery connection also requests 3-second connection/socket timeouts ([official CLI options](https://docs.machbase.com/dbms-8.5/sdk-integration/cli-odbc/)); ordinary Collector connections retain their existing behavior. The DB and Collector must see the same OS filesystem namespace; a remote DB's path is not a local storage mapping.

Byte mode counts allocated blocks under the DB root, including initial DB, append, metadata, index and log files located there. Sparse apparent sizes are not used, hardlinks count once and directory symlinks are not followed. External files are excluded. Check directory scan duration and its effect on your workload.

For example, set `"mode": "bytes"` and `"limit": "2G"` to use a 2GiB data-directory threshold. Unit strings in JSON require quotes. Percent mode continues to require a number such as `90`. Edit `settings.json`; `go-collector.json` is generated with the applied numeric byte count at service startup.

Percent mode does not scan directories. Usage is `(totalBytes - availableBytes) / totalBytes × 100`, so reserved blocks unavailable to collection and other files on the same filesystem are included. Capacity is read directly through C++17 `std::filesystem::space`, not the cached `V$STORAGE_USAGE` figures.

Protection targets DB storage only. A package (including Blackbox video chunks) on the same filesystem affects percent usage automatically. A package on another filesystem is excluded. No package directory is separately counted, controlled or added to Byte usage. Byte mode alone does not detect growth in other directories on the same filesystem; choose percent mode when protection against shared-filesystem exhaustion is required. Blackbox's own protection is a separate feature.

At or above the limit, all readers stop first. Already queued data drains through the normal append/flush path. The warning advises data cleanup and Retention configuration or a shorter retention period. No data is deleted, Retention is not changed, and Jobs do not automatically resume. Free space and start the desired Jobs manually. Start requests perform a fresh check.

The package does not change the engine's `DISK_USED_RATIO_CAP`. The deployment decision is to retain the existing engine default and let Collector disk protection stop collection and notify the user before that engine limit is reached. On the tested PLC with Engine 8.5.14, an omitted or zero engine setting reports `RATIO_CAP=100`. This is distinct from Retention: disk protection stops and explains collection, while Retention deletes data by age to manage storage growth. The Retention button in the stop dialog provides convenient access to that separate policy.

## Recovering after a protection stop

1. Delete unnecessary data using SQL, and configure Retention or shorten its retention period to prevent repeated stops.
2. Wait for the engine's background deletion and file reclamation. A successful DELETE and a lower record count do **not** mean that disk usage has already decreased. Physical space can be reclaimed gradually, and initial or reusable DB files may remain allocated.
3. Check Monitoring's current measured usage. While usage remains at or above the selected limit, Start stays blocked, including after DELETE succeeds. Refresh updates the display; it does not force reclamation.
4. Once measured usage is below the limit, start the desired Jobs manually. Space recovery alone does not restart collection. Leave enough headroom for queued data and background writes.

A Byte limit below the DB's fixed/reusable baseline can remain blocked even after all table data is deleted. Review the measured baseline and the configured limit; do not delete live DB files directly.

Protection stop reasons are recovered from the last valid runtime checkpoint before automatic Job restoration. This also covers a stale desired-active entry after its update failed. State-persistence failures are logged and retried; durable-state guarantees still depend on writable storage and valid saved records.

Failed measurement is **unavailable**, not zero usage: new starts are refused and existing readers stop through the same drain path. Correct the default Database connection and storage access before starting manually. Traversal cancellation and a 10-second limit are checked between entries; an individually blocked OS filesystem call cannot be forcibly interrupted by this limit.

This is sampled protection, **not a hard quota**. Reserve headroom for the measurement interval, queue, in-flight append, engine background writes and other applications. Deleted files still held open can use filesystem space without appearing in a directory scan; data deletion may finish asynchronously.

Job Monitoring shows only File System Total, Used and Available in small text below CALLS CONFIGURED. They describe the filesystem shared by the Jobs, not individual Job sizes. There is no separate protection panel, visible mode/limit/status or measurement timestamp. When protection is disabled, the entire disk usage display is hidden. While protection is enabled, unavailable or stale measurements show dashes instead of old figures.

Only Available changes colour: warning when the selected mode's measured usage reaches 90% of the configured limit, error at the limit. This is a display rule; the collection stop threshold is unchanged. For Byte mode the warning follows the DB-folder threshold even though the displayed three values remain filesystem figures.

When Monitoring observes a protection stop, a modal shows the selected Job and the reason, including data cleanup/Retention, gradual physical reclamation after DELETE and manual restart guidance. The same stop is not reopened by polling after acknowledgement. A new stop or an explicit Start denied by protection shows a modal again. Errors from the separate side document are forwarded to Main. Closing the warning with Escape preserves an underlying editor. Protection-enabled monitoring continues to refresh while logical Jobs are stopped.

Configuration remains file-only. The Settings API hides the path and rejects disk-protection updates. LS Job status adds read-only `diskProtection`. A blocked start returns HTTP 409 `DISK_LIMIT_REACHED`; measurement failure returns HTTP 503 `DISK_MEASUREMENT_FAILED`, with actionable reasons. Native control uses exit codes 20/21. Since nested JSH script execution may flatten non-zero exits, Start/Reload reserve a private reply file, validate the native response's request ID and remove the file on completion or failure. A shared last-error file is not used. Stop and log/skip controls retain their original path and do not depend on creating this artifact.

Generic and Blackbox protection are separate work.

The current LS Collector is supported on Linux/amd64. The filesystem capacity API is portable C++17, but that does not imply native Windows/macOS support for the complete Collector or its allocated-block accounting. Linux containers measure the filesystem visible inside the container.

## Retention setup

Use **Retention** in Job Monitoring, Database settings, or the disk-stop dialog to view, add or disable the current table policy. The Monitoring button remains available when disk protection is OFF. See [Retention management](RETENTION.md). A change applies to every Job using the table; physical disk space can be reclaimed gradually, and collection must be restarted manually.
