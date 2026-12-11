#pragma once
#include "model.hpp"

namespace collector {
inline const char *disk_limit_message() {
    return "Disk usage has reached the configured limit. Delete unnecessary data and configure "
           "Retention or shorten its retention period. Disk space may be reclaimed gradually after DELETE. Wait until measured usage falls below the limit, then start collection manually.";
}
inline const char *disk_unavailable_message() {
    return "Disk usage cannot be verified. Check the internal disk protection settings and storage "
           "access before starting collection.";
}
struct DiskError : std::runtime_error {
    int exit_code;
    std::string code;
    explicit DiskError(bool limit)
        : std::runtime_error(limit ? disk_limit_message() : disk_unavailable_message()),
          exit_code(limit ? 20 : 21),
          code(limit ? "DISK_LIMIT_REACHED" : "DISK_MEASUREMENT_FAILED") {}
};

// One monitor per daemon, never per reader. Disabled refresh is a pure no-op:
// it does not canonicalize paths, stat files, query the DB or create a worker.
class DiskProtection {
    DiskPolicy policy_;
    std::function<fs::path()> dbs_path_;
    mutable std::mutex mutex_;
    Json status_;

  public:
    DiskProtection(DiskPolicy policy, std::function<fs::path()> dbs_path);
    Json refresh(const std::function<bool()> &cancelled = [] { return false; });
    Json status() const;
    void require_ready() const;
};
} // namespace collector
