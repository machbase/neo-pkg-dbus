#include "disk.hpp"

namespace collector {
DiskProtection::DiskProtection(DiskPolicy policy, std::function<fs::path()> dbs_path)
    : policy_(std::move(policy)), dbs_path_(std::move(dbs_path)) {
    status_ = {{"enabled", policy_.enabled}, {"status", policy_.enabled ? "checking" : "disabled"}};
    if (policy_.enabled) {
        status_["mode"] = policy_.mode;
        status_["limit"] = policy_.limit;
        status_["checkIntervalMs"] = policy_.interval_ms;
    }
}
Json DiskProtection::status() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return status_;
}
Json DiskProtection::refresh(const std::function<bool()> &cancelled) {
    if (!policy_.enabled)
        return status();
    Json next = {{"enabled", true}, {"mode", policy_.mode}, {"limit", policy_.limit},
                 {"checkIntervalMs", policy_.interval_ms}, {"checkedAt", utc(clock_ns(CLOCK_REALTIME))}};
    const Ns started = clock_ns();
    try {
        auto check_cancelled = [&] {
            require(!cancelled(), "disk measurement cancelled");
            require(clock_ns() - started < 10'000'000'000LL, "disk measurement exceeded 10 seconds");
        };
        check_cancelled();
        // Discover through the official DB property, never process arguments,
        // JSH mounts, executable location or a manually maintained dataPath.
        // dbs/trc/conf share this parent in the supported LS deployment.
        const auto dbs = dbs_path_();
        require(dbs.is_absolute() && dbs.string().find('\0') == std::string::npos,
                "DBS_PATH must be an absolute OS path");
        const auto canonical_dbs = fs::canonical(dbs);
        require(fs::is_directory(canonical_dbs), "DBS_PATH is not a directory");
        const auto root = canonical_dbs.parent_path();
        check_cancelled();
        const auto space = fs::space(root);
        const auto total = space.capacity, available = space.available;
        require(total > 0 && total != uintmax_t(-1) && total <= UINT64_MAX && available <= total,
                "filesystem capacity is invalid");
        const double percent = double((static_cast<long double>(total) - available) * 100 / total);
        next["totalBytes"] = uint64_t(total);
        // Reserved filesystem space is unavailable to collection too.
        next["usedBytes"] = uint64_t(total - available);
        next["availableBytes"] = uint64_t(available);
        next["usedPercent"] = percent;
        double usage = percent;
        if (policy_.mode == "bytes") {
            uint64_t bytes = 0;
            std::set<std::pair<dev_t, ino_t>> seen;
            auto add = [&](const fs::path &file) {
                check_cancelled();
                struct stat st {};
                if (lstat(file.c_str(), &st)) {
                    if (errno == ENOENT) // Retention can remove a file during measurement.
                        return;
                    throw std::runtime_error("cannot measure a data directory entry");
                }
                if (seen.emplace(st.st_dev, st.st_ino).second) {
                    require(st.st_blocks >= 0 && uint64_t(st.st_blocks) <= (UINT64_MAX - bytes) / 512,
                            "disk byte count overflow");
                    bytes += uint64_t(st.st_blocks) * 512;
                }
            };
            add(root);
            // Do not follow directory symlinks, count hardlinks only once and
            // use allocated blocks rather than the apparent size of sparse files.
            for (fs::recursive_directory_iterator it(root), end; it != end;) {
                add(it->path());
                std::error_code error;
                it.increment(error);
                require(!error || error == std::errc::no_such_file_or_directory,
                        "cannot enumerate the data directory");
            }
            next["dataBytes"] = bytes;
            usage = double(bytes);
        }
        check_cancelled();
        const bool blocked = usage >= policy_.limit;
        next["status"] = blocked ? "blocked" : "ok";
        if (blocked) {
            next["code"] = "DISK_LIMIT_REACHED";
            next["reason"] = disk_limit_message();
        }
    } catch (const std::exception &) {
        // Never publish partial numbers or sensitive physical paths as a
        // successful measurement. A failed measurement is not zero usage.
        next = {{"enabled", true}, {"mode", policy_.mode}, {"limit", policy_.limit},
                {"checkIntervalMs", policy_.interval_ms}, {"checkedAt", utc(clock_ns(CLOCK_REALTIME))},
                {"status", "unavailable"}, {"code", "DISK_MEASUREMENT_FAILED"},
                {"reason", disk_unavailable_message()}};
    }
    next["measurementUs"] = (clock_ns() - started) / 1000;
    std::lock_guard<std::mutex> lock(mutex_);
    status_ = next;
    return next;
}
void DiskProtection::require_ready() const {
    const auto value = status();
    const auto state = value.at("status").get<std::string>();
    if (state != "ok" && state != "disabled")
        throw DiskError(state == "blocked");
}
} // namespace collector
