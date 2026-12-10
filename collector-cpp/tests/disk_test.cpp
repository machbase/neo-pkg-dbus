#include "disk.hpp"
#include <iostream>
using namespace collector;
int main() {
    const auto root = fs::absolute("dist/disk-test-" + std::to_string(getpid()));
    struct Cleanup { fs::path path; ~Cleanup() { fs::remove_all(path); } } cleanup{root};
    try {
        DiskPolicy disabled;
        bool queried = false;
        DiskProtection off(disabled, [&]() -> fs::path { queried = true; throw std::runtime_error("DB must not be queried when OFF"); });
        bool called = false;
        auto value = off.refresh([&] { called = true; return true; });
        require(!queried && !called && value == Json{{"enabled", false}, {"status", "disabled"}},
                "disabled protection must not measure anything");
        off.require_ready();
        fs::create_directories(root / "data/dbs");
        fs::create_directories(root / "data/trc");
        fs::create_directories(root / "data/conf");
        { std::ofstream file(root / "data/trc/trace"); file << std::string(8192, 't'); }
        { std::ofstream file(root / "data/conf/settings"); file << "settings"; }
        fs::create_directories(root / "outside");
        { std::ofstream file(root / "data/payload"); file << std::string(16384, 'x'); }
        { std::ofstream file(root / "outside/secret"); file << std::string(65536, 'x'); }
        fs::create_hard_link(root / "data/payload", root / "data/hardlink");
        fs::create_directory_symlink(root / "outside", root / "data/link");
        Fd sparse(open((root / "data/sparse").c_str(), O_CREAT | O_RDWR, 0600));
        require(ftruncate(sparse.value, 1LL << 30) == 0, "sparse file setup");
        DiskPolicy p;
        p.enabled = true; p.mode = "bytes"; p.limit = 1e12;
        int queries = 0;
        auto dbs_path = [&]() { ++queries; return root / "data/dbs/"; };
        DiskProtection guard(p, dbs_path);
        value = guard.refresh();
        require(value["status"] == "ok", "data directory measurement failed");
        uint64_t expected = 0;
        for (auto file : {root / "data", root / "data/dbs", root / "data/trc", root / "data/conf",
                          root / "data/trc/trace", root / "data/conf/settings",
                          root / "data/payload", root / "data/sparse", root / "data/link"}) {
            struct stat st {};
            require(lstat(file.c_str(), &st) == 0, "stat fixture");
            expected += uint64_t(st.st_blocks) * 512;
        }
        require(value["dataBytes"] == expected, "allocated bytes/hardlink/symlink accounting");
        require(!value.contains("dataPath"), "physical path leaked in runtime");
        p.limit = double(expected);
        DiskProtection boundary(p, dbs_path);
        require(boundary.refresh()["status"] == "blocked", "equal byte limit must block");
        try { boundary.require_ready(); throw std::runtime_error("limit not rejected"); }
        catch (const DiskError &error) { require(error.exit_code == 20, "wrong limit error code"); }
        fs::remove(root / "data/hardlink"); fs::remove(root / "data/payload");
        require(boundary.refresh()["status"] == "ok", "space recovery not detected");
        boundary.require_ready();
        p.mode = "percent"; p.limit = 100;
        DiskProtection percent(p, dbs_path);
        value = percent.refresh();
        require(value["status"] == "ok" && !value.contains("dataBytes") &&
                    value["totalBytes"].get<uint64_t>() > value["availableBytes"].get<uint64_t>(),
                "filesystem-only percent measurement");
        p.limit = 0.000001;
        DiskProtection percent_full(p, dbs_path);
        require(percent_full.refresh()["status"] == "blocked", "percent limit not enforced");
        DiskProtection invalid(p, [&] { return root / "missing/dbs"; });
        value = invalid.refresh();
        require(value["status"] == "unavailable" && !value.contains("usedBytes"),
                "measurement error must not look like zero usage");
        try { invalid.require_ready(); throw std::runtime_error("missing path accepted"); }
        catch (const DiskError &error) { require(error.exit_code == 21, "wrong unavailable error"); }
        const auto space = fs::space(root / "data");
        require(value["status"] == "unavailable", "missing DBS_PATH accepted");
        require(percent.status()["totalBytes"] == space.capacity, "wrong filesystem capacity");
        for (const auto &path : {fs::path("?/dbs"), fs::path(""), root / "data/payload"}) {
            DiskProtection bad(p, [path] { return path; });
            require(bad.refresh()["status"] == "unavailable", "invalid DBS_PATH accepted");
        }
        DiskProtection lookup_error(p, []() -> fs::path { throw std::runtime_error("sensitive/path/DB-password"); });
        auto failure = lookup_error.refresh();
        require(failure["status"] == "unavailable" && failure.dump().find("sensitive") == std::string::npos,
                "metadata lookup failure not sanitized");
        const auto before = queries;
        require(guard.refresh()["status"] == "ok" && queries == before + 1, "fresh check must rediscover DB path");
        require(guard.refresh([] { return true; })["status"] == "unavailable", "scan cancellation failed");
        std::cout << "official-path parent, fresh discovery, allocated DB scope, OFF/no-I/O, boundaries, recovery, errors and cancellation passed\n";
    } catch (const std::exception &error) {
        std::cerr << error.what() << "\n";
        return 1;
    }
}
