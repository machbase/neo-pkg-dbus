# LS table Retention

Retention automatically deletes rows older than a configured period. It applies to a whole TAG table, including all Jobs that write to that table. This feature does not enable any policy by default.

Open **Retention** from any of these locations:

- Database settings: the saved Database Server's **Retention** button.
- Job Monitoring: **Retention** below Calls Configured, near the filesystem figures. This button is available even if disk protection is disabled.
- The disk-protection stop or refused-Start dialog: **Retention**.

Each entry shows the applied periods directly in green, for example **3 Hours @ 1 Hour** (retention duration @ execution interval), or **Not applied** when no policy is assigned. The period text wraps when space is limited. An assigned policy includes an engine WAITING state; the display does not mean deletion is running at that instant. Failed reads are shown as **Unavailable**. Status refreshes on entry, explicit Monitoring refresh, relevant settings changes and closing the Retention dialog; the five-second automatic Job refresh does not requery Retention.

All three buttons open the same dialog and use the current saved Database Server and effective table. Unsaved Database form changes are not applied to this operation. A table must already exist. Retention can be configured while collection is running; editing Database connection or table settings still requires all Jobs to be stopped.

The dialog reads the applied policy, retention period, execution interval and engine state directly from the database. No policy appears when none is applied; connection or metadata failures are shown as errors. Closing and reopening the dialog reloads the current settings. It does not add metadata queries to Monitoring's periodic refresh.

Only the dialog also shows the first and last stored data timestamps in the current database time zone, their elapsed period, total record count and average records per minute. The average is calculated from the count and stored data period; it is not the current ingestion rate. An empty table, unavailable timestamps or a period shorter than one second has no average. Per-Tag STAT aggregates provide the time range, and an unfiltered COUNT(*) provides the total; timestamps and counts are transferred as decimal strings without integer precision loss (a driver count outside the safe numeric range is unavailable unless supplied as exact text/bigint). These separate reads may differ briefly during collection/deletion, and engine statistics may take time to update. Use **Refresh** to update them. Statistics are read on opening, manual Refresh and after policy operations, with no background polling. A statistics read failure does not prevent Retention configuration.

To add Retention, enter **Keep data for** and **Check every** with positive whole numbers and units. The fields start blank. Use the number input’s built-in up/down arrows and unit selector, or type the numbers directly. Seconds, minutes, hours and days are supported; the retention duration also supports months defined as 30 days. Each period has an application limit of 2,147,483,647 seconds (approximately 68 years).

Choose **Add Retention**, review the server, table and periods, then confirm **Apply Retention**. Existing rows older than the selected period are also subject to deletion. Disabling Retention cannot recover deleted data.

To change a policy, use **Delete Retention**, confirm **Disable Retention**, and then add the new policy. Disabling removes only the table's Retention assignment, not its table or stored rows. This package creates policies named `DBUS_RET_` followed by 16 uppercase letters/digits. An unused package-managed policy is removed after detaching it. Policies created elsewhere and policies still used by other tables are preserved. If detaching succeeds but policy-object cleanup fails, the dialog reports that partial outcome.

If another request changes the target table or policy, reload its current settings and confirm again. A timeout or lost connection does not establish whether a database operation completed: reload before retrying. The separate CREATE/ALTER/DROP commands are not a database transaction.

After disk protection stops collection, configure Retention or remove unnecessary data, allow time for physical disk space to be reclaimed, and start collection manually after usage falls below the protection limit. Successful DELETE or Retention execution does not mean filesystem free space increases immediately. This feature does not automatically restart collection or force-delete files.

The timestamp labels show the database offset, for example **First data (UTC+09:00)**. The saved SQLCLI connection inherits the database server time zone. Display conversion uses that same connection’s verified offset, independently of the browser time zone. Duration and average calculations continue to use the original epoch nanoseconds. If the database time zone cannot be read, the dates show dashes with a time-zone-unavailable label; other statistics and policy controls remain usable.
