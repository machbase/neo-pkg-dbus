## CCR-116 / CCR-117 — Data Viewer query implementation (approved 2026-12-10)

See DBUS_SDD.md for approval, old/new contract and evidence. STAT uses the validated owner-qualified V$<table>_STAT and fixed NAME metadata column, preserving TO_CHAR(TO_TIMESTAMP(...)) UTC epoch serialization and custom primary/basetime role validation.

For LS ordinary `/db/table/data?page=...&rowsPerTag=N`, N is a positive integer and N*selectedTags<=1,000,000. Each bound Tag branch selects raw primary/basetime/value columns with SCAN_FORWARD (oldest) or SCAN_BACKWARD (latest), time bounds, and LIMIT offset,N+1. No branch ORDER BY is allowed. UNION ALL is wrapped by one basetime direction/primary ASC order and exact time projection. Trim each Tag's lookahead and return existing row fields plus rowsPerTag, effective pageSize=N*selectedTags and boolean hasMore. Shared cursor fields are not accepted for this new ordinal mode. Existing boundedRange requests omit rowsPerTag and keep their full-window behavior.

`includeTotal=true&rowsPerTag=N` groups the same range by primary key to obtain per-Tag counts; safe integer counts are summed for total and the largest is used for lastPage=max(1,ceil(maxCount/N)). Empty result returns total=0,lastPage=1. These counts are not requested by ordinary paging. All Tag values/limits/time bounds remain bound parameters; identifiers come from validated metadata. Existing Job mapping/authentication, UTC-only request policy, resource closing and redacted errors remain enforced. Requests without this explicit LS mode retain their current behavior.

# DBus Collector Backend 설계서

CCR-115 DB time zone amendment (2026-12-10, user-approved request in DBUS_SDD.md): Modal statistics add `timeZoneOffsetMinutes` (integer -1439..1439 or null). On the same SQLCLI connection used for STAT and COUNT, query `SELECT TO_CHAR(FROM_TIMESTAMP(0), 'YYYY-MM-DD HH24:MI:SS') AS DB_EPOCH FROM M$SYS_USERS WHERE NAME = ?`. Format the known epoch instant in the inherited server timezone, and measure its minute offset from the known UTC zero. Machbase 8.5 session timezone format is fixed `±HHMM` as documented in https://docs.machbase.com/dbms-8.5/configuration/timezone/ . The UTC parsing of this known-zero clock is solely offset measurement; it does not reinterpret stored data. Unknown/malformed offsets remain null with a redacted statistics warning. The original nanosecond fields remain UTC epoch values; no browser/host time zone or arbitrary session is used. This extends the statistics contract below without changing policy mutation behavior or inline/default GET reads.

CCR-115 table statistics amendment (2026-12-10, user-approved direction recorded in DBUS_SDD.md): GET `/db/table/retention` optionally accepts `includeStats=true` (boolean true in a direct manager call). For an existing verified TAG table it adds `stats:{rowCount,minTimeNs,maxTimeNs,error}`. Numeric fields are decimal strings or null; error is null or a redacted explanatory string. It obtains count through `SELECT COUNT(*) AS ROW_COUNT FROM <table>` and times through `SELECT TO_CHAR(TO_TIMESTAMP(MIN(MIN_TIME))) AS MN, TO_CHAR(TO_TIMESTAMP(MAX(MAX_TIME))) AS MX FROM V$<table>_STAT`. Target validation and authenticated owner rules are unchanged. The COUNT projection stays bare to retain the engine’s fast whole-table count path. Safe numeric driver counts and exact bigint/text counts are serialized to decimal strings; an unsafe numeric count is reported unavailable instead of rounding it. Empty STAT aggregates are null. Count and time query failures are independent and preserve usable policy metadata; all query resources close in finally. Missing tables omit stats. Default GET and mutation responses omit stats and never execute these aggregates. The two queries are separate reads, with no snapshot consistency or immediate engine STAT refresh guarantee. No time-range COUNT, ORDER BY, background read or automatic policy changes are added.

CCR-115 inline display amendment (2026-12-10, user approval: “일단 바꿔봐 보고 결정하자.”): When a policy is assigned, the green status text beside Retention now displays its periods directly (e.g. `3 Hours @ 1 Hour`) in place of the word Applied. The existing period tooltip may remain as a duplicate; the information is visible without hovering. Flex wrapping and normal text wrapping support narrow layouts. Not applied / Unavailable / Table missing and status-query timing are unchanged. This supersedes the earlier Applied-label/tooltip-only presentation, with no API, policy or collection change.

CCR-115 UI amendment (2026-12-10, user-requested and approved): LS Retention entry controls show the table assignment as Applied / Not applied; Applied includes a period tooltip such as `3 Hours @ 1 Hour`. Unknown/error/missing-table states are distinct from Not applied. This describes policy assignment, including an engine WAITING state, rather than a deletion currently running. Read-only status is fetched on entry, explicit Monitoring refresh, relevant resource changes and Retention-dialog close; it is not added to the 5-second automatic Monitoring loop. This extends the earlier dialog-only read scope using the existing GET endpoint, without new Job/settings fields. Separate minus/plus buttons are removed at the user's request; native number inputs retain min=1, step=1, bounded max and unit selectors. Earlier custom-stepper wording is superseded. No collection or policy-write semantics change.

## CCR-115 — Retention API (approved 2026-12-10)

This implements the new management contract in CCR-115 of DBUS_SDD.md; prior versions had no Retention endpoint. LS-only `/db/table/retention` uses the saved Database Server profile, its current Default Table (or the confirmed effective table if absent) and that profile's authenticated owner. It does not accept connection credentials from the request.

| Method | Request | Success |
| --- | --- | --- |
| GET | `server`, `table` query parameters | 200, current metadata |
| POST | `server`, `table`, `context`, `duration:{value,unit}`, `interval:{value,unit}` | 201, created/applied policy and current metadata |
| DELETE | `server`, `table`, `context`, `policyName`, `durationSeconds`, `intervalSeconds` | 200, detached assignment/current metadata and cleanup warnings |

`data` contains `server`, `owner`, `table`, `exists`, `context`, `policy` and mutation `warnings`. `policy` is null or `{name,durationSeconds,intervalSeconds,state,managed}`. GET's public context identifies the saved server/host/port/owner/table/table ID without credentials and must be returned unchanged for mutation. Missing tables return `exists:false`, `policy:null`, `context:null`; adding never creates them.

Period values are positive whole numbers (digit strings are also accepted), normalized to seconds and bounded at 2,147,483,647 seconds as an application limit. Units: SEC/MIN/HOUR/DAY, plus fixed-30-day MONTH for duration only. SQL identifiers and units use whitelists; bound values are used in metadata queries. M$SYS_USERS/M$SYS_TABLES verify owner, TAG type and table identity; M$RETENTION/V$RETENTION_JOB supply policy state. Reserved INTERVAL is read through SELECT * and explicit public-field copying; driver buffers are never returned.

A separate per-target operation lock serializes package mutations without locking Job operations. Metadata is checked before and after acquiring it. Existing assignments are not overwritten. Failed ADD removes only the new unused policy owned by that request. Detach removes an unused policy object only for `DBUS_RET_[A-Z0-9]{16}` names; shared/external objects remain. Successful detach with failed object cleanup returns success plus a warning. Rows/connections/client/lock are released on error and success. Database failures expose a stable message and optional MACHCLI error code, not credentials or raw driver arguments.

Errors: RETENTION_INVALID=400; RETENTION_TABLE_NOT_FOUND and DB_SERVER_NOT_FOUND=404; RETENTION_BUSY/CHANGED/ALREADY_EXISTS/NOT_SUPPORTED=409; RETENTION_UNAVAILABLE=503; RETENTION_OPERATION_FAILED=500. Unsupported HTTP verbs are405. Separate CREATE/ALTER/DROP operations are not a transaction, and transport timeout does not establish a database outcome; clients reload before retrying. No hard database cancellation or external SQL serialization is promised.

CCR-114 OFF 표시 변경 (2026-12-09 사용자 명시 요청·승인): 보호 설정 enabled=false이면 Monitoring의 디스크 용량 표시 전체를 숨긴다. 기존 OFF의 세 값 dash 표시는 이 규칙으로 대체한다. 보호 ON에서 측정 불가/stale인 경우의 dash와 색상·모달은 유지하며 BE 측정·설정·공개 API는 변경하지 않는다.

CCR-114 화면 간소화 변경 (2026-12-09 사용자 명시 요청·승인): 이전 공통 저장소 전용 카드의 용량/사용률/한도/보호 상태/측정 시각 표시를 대체한다. Monitoring 상단 CALLS CONFIGURED 카드 아래 File System Total/Used/Available 세 값만 작은 글씨로 표시하며 보호 상태와 한도 등은 상시 표시하지 않는다. 실제 측정이 없거나 stale이면 세 값은 dash로 표시한다. Available만 현재 선택 모드의 사용량이 설정 한도90% 이상일 때 warning,100% 이상일 때 error 색을 사용한다(표시 기준이며 보호 한도는 바꾸지 않는다). 보호 중단과 보호로 인한 Start 거부는 기존 Modal로 실제 이유·삭제/Retention·점진 회수·수동 재시작 안내를 표시한다. 동일 중단의 polling 중복 모달은 억제하고 Side 요청의 오류는 Main 모달에 전달한다. 내부 정책·측정·OFF 동작·공개 API 필드는 변경하지 않는다. 상세 진행은 docs/work/tasks/20261209-disk-compact-ui.md를 따른다.

CCR-114 저장소 기준 변경 (2026-12-09 사용자 명시 승인: “이 기준으로 수정하자.”): 이전 수동 dataPath는 제거한다. 기본 Database 프로필의 공식 `V$PROPERTY`에서 `DBS_PATH`를 조회하여 상위 DB 폴더를 결정한다(dbs/trc/conf는 같은 상위라는 사용자 환경 원칙). %는 그 폴더가 위치한 파일시스템의 `capacity/available`을 OS에서 직접 측정하며, Byte는 DB 폴더의 할당 블록 점유량이다. 패키지 폴더를 별도 계수하거나 보호하지 않는다. 같은 파일시스템의 패키지는 % 사용률에 포함되고 다른 파일시스템은 제외한다. Blackbox 보호는 별도다. OFF에서는 DB 경로 조회·용량 측정이 모두 없다. 조회/경로/측정 실패 시 기존 503 차단·수집 중단·queue drain 계약을 유지한다. 공개 수치·오류 필드와 수동 재시작 원칙은 유지한다. 이유는 수동 경로 오류를 없애고 최종 보호 대상을 DB 저장소로 일치시키기 위함이다. 기본/상대 --data 및 경로·갱신 지연 조사 근거는 docs/work/tasks/20261209-disk-auto-path.md와 관련 조사 문서를 따른다. 실제 LS 실행 지원은 Linux/amd64이며, DB와 collector가 같은 경로를 보는 배치가 필요하다. 구현 및 검증 상태는 작업 문서에서 관리한다.

CCR-114 DELETE 복구 안내 보완(2026-12-09 사용자 요청·승인): SQL DELETE 성공/건수 감소와 실제 디스크 공간 회수는 별개이며, 물리 회수는 점진적일 수 있다. 현재 측정 사용량이 한도 미만일 때 수동 Start한다. 기존 보호 정책·공개 필드는 변경하지 않고 경고·운영 안내를 보강하며 실제 FE·BE/DELETE 흐름으로 검증한다. 시험 중 회수 지연과 고정 DB 파일 기준 용량을 별도로 기록한다.

CCR-114 단위 보완(2026-12-09 사용자 요청): settings.json의 Byte limit은 정수 또는 정수 수량 K/M/G 문자열이다. JSH는 1024 기준으로 유효 범위·overflow를 검증하고 원래 표기는 보존하되 go-collector.json에는 정수 Byte로 정규화한다. C++ 및 공개 API의 limit 단위·형식은 기존 Byte 숫자를 유지한다. %는 문자열을 허용하지 않는다.

CCR-114 보완: LS Job status의 `job.diskStopReason`은 선택한 Job의 마지막 보호 중단 사유이며 새 실행을 시작하면 해제된다. 공통 저장소 수치와 구분한다.

서비스 초기화는 유효한 이전 runtime의 보호 중단 기록을 먼저 보존한 뒤 새 checkpoint를 쓴다. 해당 Job은 active 목록에 남아 있더라도 restore에서 제외하고 active 해제를 재시도한다. 보호 설정 OFF도 기존 보호 중단을 자동 재개하는 명령으로 취급하지 않는다. 수동 Start는 현재 적용 정책으로 판단한다.

중첩 JSH control의 세부 non-zero exit가 1로 합쳐지는 환경을 지원하기 위해 Start/Reload에서 요청별 wx/0600 응답 파일을 만들고 native 응답의 requestId를 확인한 뒤 finally에서 제거한다. C++ CLI의 선택적 --reply-file/--request-id는 해당 root/data의 일치하는 파일만 허용한다. 공통 last-error 파일이나 exit 20/21만으로 오류를 판단하지 않는다. Stop 및 log/skip control은 용량 부족 시에도 응답 파일 생성이 선행 조건이 되지 않도록 기존 경로를 유지한다.

CCR-114 (2026-12-09 승인): LS 내부 `ls.diskProtection`을 `go-collector.json`의 restart-only 정책으로 전달한다. ON일 때만 생성 정책의 diskProtection.server에 settings.defaults.database.server를 전달하며, 이 값은 별도 사용자 설정이 아니다. 인증정보는 기존 0600 secret 파일에 유지한다. C++ daemon은 enabled일 때만 reader와 분리된 공통 측정 worker를 사용하고 Start에서도 새로 확인한다. OFF는 파일시스템 조회·순회가 없다. 한도 이상 또는 측정 불가이면 모든 reader를 먼저 취소하고 기존 queue를 정상 drain·flush하며 desired-active를 해제한다. Start와 보호 중단은 직렬화하고, 공간 회복 뒤에도 수동 Start가 필요하다. Job status의 read-only `diskProtection`은 상태·선택 한도·파일시스템 수치·Byte 모드의 폴더 점유량·측정 시각을 반환하되 실제 경로는 노출하지 않는다. 서비스 정지·오래된 snapshot은 stale로 구분한다. Start 실패는 `DISK_LIMIT_REACHED`(409), `DISK_MEASUREMENT_FAILED`(503)를 JSH와 HTTP에서 보존한다. Settings API는 보호 설정을 노출·수정하지 않는다. 상세 계약과 승인 근거는 DBUS_SDD.md CCR-114, 설정·제한은 ../DISK_PROTECTION.md를 따른다.

2026-11-23 **CCR-113**에 따라 LS shared writer의 `queueCapacity` 허용 범위는
1~2,147,483,647 batch다. 기존 CCR-112의 4,096 상한을 정수 표현 한계로 높인다.
JSH 검증과 C++ policy loader에 같은 상한을 적용한다. **CCR-118**에 따라 기본값은
9,192배치이며 기존 명시 설정, queue-full skip·drain·buffer 소유권은 유지한다. 전체 용량을
미리 할당하지 않지만, 실제 적재된 batch 수와 cycle 행 수에 따라 메모리가 증가한다.

2026-11-18 Podman 조건부 스케줄링은 **CCR-111**을 따른다. LS C++는 Docker 또는
Podman을 식별한 뒤 기존 cgroup cpuset·권한 검증을 적용한다. `off`/`force`,
일반 실행 fallback, 설정·lifecycle·control socket은 유지하며 시작 로그에 `podman`
판정을 추가한다. Go 보관 소스와 generic은 이 변경에 포함하지 않는다.

2026-11-05 C++ 전환은 DBUS_SDD.md의 **CCR-107**을 따른다. LS native Collector를
독립 C++로 구현하며 기존 Go source는 보관한다. 아래의 이전 Go/goroutine
구현 설명에서 데이터 경로의 소유권과 의미는 유지하고 실행 단위만 native
thread로 대체한다. 바이너리 이름/CLI, go-collector*.json, Unix socket 제어,
공개 API와 JSH lifecycle은 유지한다. gomaxprocs는 Go용 내부 호환 값으로
받되 C++에는 적용하지 않는다. 구현·빌드·검증은 collector-cpp/를 참조한다.

2026-10-26 LS scheduler 통합은 `DBUS_SDD.md` CCR-099~101을 따른다. `ls.scheduler`는 서비스 재시작 전용 내부 정책이며, JSH launcher가 시작 시 snapshot을 갱신한다. Docker/cgroup cpuset 확인과 FIFO/nice 적용·읽기 검증은 Go가 담당한다. 두 Timer 모두 동일 Job goroutine에서 대기와 Reader를 실행하고, 누락된 예약 경계 수를 read skip에 합산한다. 실제 wake/start만 표본으로 집계한다. Writer 분리·drain·버퍼 소유권은 유지하며 DOUBLE 경로는 재boxing 없이 동일 값을 C에 전달한다. 상세 범위와 예시는 `collector-go/README.md`를 참조한다.

같은 검증에서 발견한 LS lifecycle 종료 버그는 기존 자식 소유권 보장을 유지하도록 수정했다. native TERM 후 JSH launcher가 `process.exec()` 자식을 수거하고 자연 종료하도록 약 15초 이내에서 기다린 뒤 controller Stop을 호출한다. 시작 준비 중 뒤늦게 생기는 native도 신호를 받으며, 대기 초과는 WARN 후 기존 controller Stop 경로를 사용한다. API/DBus 요청 timeout을 추가하는 변경은 아니다.

## 1. 목적과 변하지 않는 계약

Backend는 Machbase Neo JSH CommonJS 환경에서 설정 파일, CGI API와 lifecycle을 제공한다. 최소 Neo 버전은 `8.5.8`이고 모든 새 설정의 `schemaVersion`은 `1`이다. generic은 기존 Job별 JSH 수집 service를 유지한다. LS만 실제 DBus read/decode/native append를 linux/amd64 Go daemon에 위임하며 JSH는 설정·API·기존 log 조회·service 관리를 계속 소유한다. Go daemon은 같은 Job log 파일 형식으로 lifecycle/error/overrun을 기록한다. 구현 중 확정한 추가 계약은 `DBUS_SDD.md`의 **1.1**과 CCR-060을 따른다. Frontend는 이번 LS data-plane 범위에서 바꾸지 않는다.

`settings.json.defaults.database.server` identifies the default server. The preview APIs use submitted connection values only and never persist or return passwords. Saving a server stores its Default Table mapping without metadata validation or Table creation. A missing Table is created only when a Job is saved, according to `DBUS_SDD.md` CCR-055.

generic build는 `provider:null`이며 기존 Interface/Method/Job CRUD를 모두 유지한다.
모든 target의 제품 이름은 `neo-pkg-dbus`로 같고 버전 기준은
`cgi-bin/package.json.version`이다. Provider Profile은 읽기 전용 build 파일이고
Settings 또는 사용자 데이터가 아니다.

generic과 LS Backend는 하나의 개발 브랜치와 루트 version을 공유한다. 공통 CGI,
Job lifecycle, DBus 호출, Database 저장과 Controller 코드는 기존 `cgi-bin/`에 둔다.
제품 추가 검증·정규화·Tag 재계산만 `products/generic/backend/index.js`와
`products/ls/backend/index.js`에 두며 공통 Backend는 업체 ID를 비교하지 않고 build가
선택한 고정 product module을 호출한다. 범용 plugin loader나 제품 자동 발견은
지원하지 않는다.

LS Interface의 `DeviceString` 저장값과 Neo DBus 호출값은 모두 `%`가 포함된
정규형이다. Backend는 `%`로 시작하고 숫자로 끝나며 그 사이에 문자가 하나 이상
있는지를 Interface 입력 validation으로 저장·Test Call·수집 실행 전에 동일하게
검증한다. `%`가 없는 화면 편집값을 정규형으로 만드는 일은 LS Frontend 제품
모듈이 맡으며 Backend는 누락된 `%`를 추측해 보정하지 않는다. 자세한 계약은
`DBUS_SDD.md` CCR-054·CCR-060과 `providers/DBUS_LS_PROFILE.md`를 따른다.
CCR-060의 주소 선택기는 LS Frontend 표시 기능이며 Backend 요청·Job schema·저장값과
호출값은 바뀌지 않는다. Backend는 선택기 구성값을 받거나 추측하지 않는다.

LS Job은 `ls-plc-device/get-device-data` 고정 Method Call을 하나 이상 가질 수 있다. Backend의 `DataCount`와 한 Job cycle의 전체 Tag 행은 DBus `uint16` 범위인 1~65,535까지 허용한다. LS FE만 X/B 4,096, W 2,048, D 1,024, L 512의 설정 상한을 적용한다. 따라서 generic의 `maxGeneratedTagsPerCall` 1,000, `maxBufferedRowsPerCycle` 10,000, 512 KiB Job JSON 제한은 LS Backend에 적용하지 않으며, LS Job JSON은 16 MiB까지, Job create/update/validate request body는 envelope 여유를 포함해 17 MiB까지 허용한다.
제품 validator는 `methodCalls`의 모든 항목에 고정 Interface, Method, Output
Selection, 입력과 Tag 규칙을 적용하며 첫 항목만 검사하지 않는다. Call 배열 순서는
공통 실행 순서이고 마지막 Call 삭제 차단은 FE 표시 규칙과 별개로 Backend의 하나
이상 규칙이 최종 보장한다.

generic은 Job 하나당 `_dbu_<jobName>` service 하나를 사용한다. LS는 `_dbu_collector` daemon service 하나만 사용하며 Job Start/Stop은 Unix socket control command로 daemon에 전달한다. LS package `install`은 Job 유무와 관계없이 daemon service를 등록하고 시작하지 않는다. package `start`는 daemon 하나만 시작하며 활성 Job 목록을 복구한다. package `stop`은 daemon 하나만 정지하고 활성 목록을 보존한다. package `uninstall`은 daemon을 먼저 정지하고 Job 설정을 정리한 뒤 service를 해제한다. 마지막 logical Job 삭제도 service를 해제하지 않는다. LS daemon의 Job별 reader는 dedicated persistent DBus connection 하나를 가지고, 여러 Job은 같은 DBus Destination이어도 동시에 읽을 수 있다. 모든 reader는 shared bounded queue에 batch를 넣고 writer goroutine 하나만 native appender를 열고 append/flush/close한다. ordinary batch의 Flush 완료는 writer가 직접 성공/실패와 drain reference를 정리하며 cycle마다 완료 대기 goroutine을 만들지 않는다. logical Job Start는 설정 검증과 desired-active checkpoint, runtime `starting` 저장까지만 동기 수행하고 Start control에 즉시 성공을 반환한다. 백그라운드 준비 goroutine은 writer에 Appender 연결·table column 확인·batch policy 설정을 요청한 뒤 Table METADATA의 기존 TAG 이름을 한 번 읽고 Job 설정 중 누락된 TAG만 명시적으로 등록한다. TAG 등록은 `(server, table)` 단위로 직렬화하지만 별도 SQL connection에서 실행하여 이미 실행 중인 Job의 단일 Appender writer를 막지 않는다. 준비 완료 뒤에만 runtime을 `running`으로 바꾸고 reader를 시작한다. 준비 실패는 desired-active를 제거하고 `failed`와 실제 사유를 남긴다. `starting` 중 Stop은 준비 context를 취소하고 `stopped`로 전환한다. 첫 정시 read는 writer의 append와 durable flush까지 직렬로 완료한 후 반복 schedule을 열어 first-flush 비용도 queue에 누적되지 않게 한다. 이 구간에는 dummy data나 고정 sleep을 사용하지 않는다. 한 Job Stop은 해당 reader cancel 뒤 in-flight read와 이미 queue에 넣은 batch의 append 완료까지 기다린다.

LS reader는 Queue slot을 먼저 비차단 선점하며 실패하면 DBus read와 row buffer 획득 없이 queue-full skip으로 끝낸다. Job Start에서 Call별 고정 segment layout을 만들고 전체 cycle 크기의 row buffer 4개를 준비한다. Pool은 writer stall에 따라 비차단으로 증가하지만 idle buffer는 최대 32개만 보관하고 초과분은 반환 시 폐기한다. 각 Call은 같은 buffer의 고정 segment를 직접 채우며 TEST source도 이 이후의 변환·Queue·append 경로를 공유한다. writer는 Queue에서 batch를 받으면 slot을 즉시 반환하고 native append가 동기 완료되면 Time/Value를 지운 row buffer를 Pool에 반환한다. Flush pending에는 row count와 완료 metadata만 남긴다. read/parse/enqueue/prepare/append 오류와 cancel/stop 경로의 Queue slot 및 buffer lease는 정확히 한 번 반환한다. Job Stop은 in-flight/queued writer 작업을 drain한 다음 Pool을 닫고 비우며, 폐쇄 뒤 늦게 반환되는 buffer는 다시 보관하지 않는다.

LS interval은 1ms 이상 정수이며 PLC 로컬 Unix epoch의 `00:00:00`에 정렬한다. 예를 들어 10초는 매 분 `:00`, `:10`, `:20`에 예정된다. 완료 시각에 다음 delay를 더하지 않으며 busy reader 또는 full queue의 예정 tick은 항상 skip한다. `overrunCount`와 `lastOverrunAt`은 daemon checkpoint, 첫 발생 로그와 주기 summary, `GET /job/last-run`과 Job 상세 `LATEST RUN`에 제공한다. `overrunCount > 0`인 두 화면 metric은 warning 상태로 표시한다. logical Job Start와 daemon 재시작은 이 runtime 값을 초기화한다. `queueSkipped`은 내부 진단 값으로만 유지한다.

LS Job의 비동기 TAG 준비는 Job별 로그에 시작과 완료를 한 번씩 기록한다. 완료 행은 준비 대상·기존·누락·실제 등록 TAG 수와 metadata 조회, 등록, 전체 경과 시간을 microsecond 단위로 포함한다. 전체 준비가 10초 이상이면 완료 행을 `WARN`으로 기록하고, 실패하면 완료된 등록 수와 실제 오류를 `ERROR`로 남긴다. 이미 준비된 registry를 재사용한 경우에는 `reused=true`로 표시한다. 이 lifecycle 계측은 사용자가 낮은 log level을 선택해도 운영 진단을 위해 남으며 cycle마다 반복하지 않는다.

LS의 canonical Job 설정은 `conf.d/jobs/<name>.json`이고, 저장 완료 표시는 작은 `conf.d/job-index/<name>.json`이다. `conf.d/go-collector.json`은 logging/writer/performance/scheduler 전역 정책만 가지며 Job이나 DB 연결을 복제하지 않는다. DB password와 shared table/column mapping은 `conf.d/go-collector-secrets.json`(0600)에 분리한다. Database Profile의 table/column mapping이 LS의 현재 공용 값이며, 경량 Job status와 Data Viewer도 index나 Job 안의 과거 복사본보다 이 공용 값을 우선한다. logical Job의 started/stopped 의도 상태는 `conf.d/go-collector-active-jobs.json`에 보존하고 Go daemon만 갱신한다. Go는 Start/Reload에서 index와 revision이 일치하는 canonical Job을 직접 읽고 runtime 설정을 검증한다. daemon runtime checkpoint는 `data/go-collector-runtime.json`, control socket은 `data/neo-dbus-collector.sock`이다. `refresh-log <jobName>` control도 canonical Job의 `log`만 다시 읽어 daemon의 mutex 보호 policy map에 교체한다. reader/writer·DBus connection·scheduler·overrun 값은 멈추거나 초기화하지 않는다. password와 원본 DBus body는 API, checkpoint, log에 넣지 않는다.

내부 `ls.performance`는 기본 활성화하며 Job 1,000 cycle마다 Job 이름과 DBus latency
`avg/p99/max`, parse `avg/max`, reader total `min/p99/max`, interval 초과와 error 수를 microsecond 단위로
한 줄 기록한다. CCR-109에 따라 shared writer는 Job 이름이나 scope 필드 없이 `writer summary;`로 표시하고 30초마다 channel 대기 batch 최대값,
append+flush busy ratio, append `avg/p99/max`, flush max, enqueue부터 성공 Flush까지 `p99/max`를 한 줄 기록한다. durable
latency 표본은 최근 4,096개만 유지한다. 이 설정과 통계는 public Settings/API에
노출하지 않으며 기존 rotation 용량 안에서 Job log에 기록한다. 기본값은 1,000회와
30,000ms를 유지하고, 내부 설정의 허용 최소값은 각각 500회와 10,000ms다.

Job 통계 window가 완성되면 reader는 sample 배열의 소유권을 기존 logger로 넘기고
새 window를 사용한다. p99 계산용 배열 복사·정렬, 문자열 생성과 파일 기록은 logger가
수행한다. capacity 64의 lossless queue와 Stop/shutdown barrier는 유지한다. 장시간
로그 정체로 queue가 가득 차면 전달 대기는 발생할 수 있으며 통계를 임의 폐기하지 않는다.
`readerTotalUs`의 기존 계측 경계와 skip 의미는 바꾸지 않는다. buffer 확보·통계 누적·
전달 등 계측 밖 구간은 남으므로 낮은 reader total만으로 timer 지연을 확정하지 않는다.

CCR-096의 reader 극값은 `readerTotalUs[min=1100(dbus=1000) p99=1365 max=1743(dbus=1200)]`
형식으로 같은 window에 기록한다. min/max 뒤의 DBus는 각 reader 극값이 발생한 동일
회차의 합산 Call 응답시간이며 DBus 분포 자체의 min/max가 아니다. μs 단위 동률은
첫 표본을 유지하고, TEST나 DBus 호출 전 실패처럼 미계측이면 `dbus=n/a`다. 실측
0μs는 숫자 `0`으로 기록한다. ReaderTotal 표본이 없으면 min/p99/max=0이고 대응
DBus=n/a다. 추가 고정 크기 메타데이터는 기존 mutex 안에서만 갱신하고 detached
window에 함께 넘긴다. 별도 표본 배열·goroutine·주기 파일 I/O는 추가하지 않는다.

DBus 호출 timeout은 지원하지 않는다. 호출, decode, validation, DB append 오류는 cycle 실패다. CGI는 응답 후 background 작업을 남기지 않고, collector service만 장기 실행한다.

## 2. 파일과 식별자

### LS Timer와 Overrun 계측 (CCR-097/098, 2026-10-19 승인)

`schedule.useAbsoluteTimer`는 optional Boolean이며 기존 Job/index의 누락값은 false다.
LS validator, canonical Job, 경량 index와 status projection에서 이 값을 보존한다.
Settings는 `ls.timer`의 UI 노출/신규 Job 기본값만 `timerPolicy`로 반환한다.
false는 기존 Go timer이며 true는 Linux/amd64 monotonic 절대시각 timerfd를 사용한다.
취소 pipe와 timer를 epoll로 함께 대기하고 Stop은 즉시 pipe를 깨운다. 종료는 취소
writer goroutine을 join한 뒤 모든 FD를 닫아 FD 재사용과 worker 누수를 방지한다.
초기 wall-clock epoch 경계를 monotonic deadline에 대응시킨 뒤 interval을 유지한다.
실행 중 wall clock이 변경되어도 absolute 모드는 기존 monotonic 위상을 유지하며,
새 wall-clock 경계에 맞추려면 Job을 재시작한다.

CCR-094의 기존 reader 경계 유지 약속은 CCR-098로 대체한다. `readerTotalUs`는
goroutine 진입부터 Queue 전달까지이고 Queue 예약, plan/pool 준비, 필요시 DBus 연결,
decode/transform과 enqueue를 포함한다. 첫 priming batch의 durable 대기는 제외한다.
Queue 예약 실패는 표본 없이 queue-full skip만 기록한다. 통계 누적/전달은 busy 해제
뒤 수행한다. 따라서 logger backpressure가 다음 Reader의 busy 판정을 막지 않는다.

실행 중 Reader 한 건에 skip 수와 마지막 skip wake 정보를 누적하고 완료 시 동일
Reader의 total/DBus/parse를 붙인다. Summary당 가장 최근 완료된 한 건만
`lastOverrun`으로 출력하며 `ls.performance.overrunDetailEnabled:false`는 이 상세만
억제한다. `timerWakeLagUs`/`readerStartLagUs`는 blocked Reader 자신의 예정시각 기준,
`skippedTimerWakeLagUs`는 마지막 skipped tick의 예정시각 기준이다. 시간은 μs,
`skippedAt`은 UTC다. 미계측 DBus/parse는 n/a로 구분한다. 전체 overInterval count는
상세 한 건의 skippedCycles보다 클 수 있으며 queue-full count는 별개로 유지한다.
Stop 취소로 완료하지 못한 Reader는 정상 표본에 추가하지 않는다.

```text
cgi-bin/
├─ neo-collector.js
├─ provider.json                         (선택 읽기 전용 build Profile)
├─ interfaces.d/                         (선택 Provider build 산출물)
├─ conf.d/settings.json
├─ conf.d/jobs/<jobName>.json
├─ conf.d/interfaces/<interfaceId>.json
├─ api/
└─ src/{config,collector,dbus,output,tag,cgi,db,log}/
```

`provider.json`이 없으면 generic build다. Provider build는 읽기 전용 Interface
asset과 이를 참조하는 Profile을 별도로 공급한다. Profile loader는 Interface,
Method, Job 파일을 만들거나 바꾸지 않는다. `interfaces.d`가 없거나 비어 있어도
Backend는 빈 Interface 목록으로 정상 시작한다. 사용자 설정은
`conf.d/interfaces`에 두며, 어떤 build도 `conf.d/interfaces`와 `conf.d/jobs`를
바꾸지 않는다.

공통 build script는 `generic`, `ls` target만 허용하고 선택한 제품 Backend를 생성
`cgi-bin/product/`에 둔다. LS target은 같은 제품 폴더의 `provider.json`과
`interfaces/`도 생성 `cgi-bin/provider.json`, `cgi-bin/interfaces.d/`에 복사한다.
build는 이 생성 영역을 target마다 먼저 비우므로 generic 결과에 LS asset이 남지
않는다. `cgi-bin/src/`와 사용자 설정 `cgi-bin/conf.d/`는 수정하지 않는다. 모든
target의 manifest 이름은 `neo-pkg-dbus`이고 루트의 같은 version과
`minServerVersion`을 사용한다. 현재 Git 완성 산출물은 CCR-061과 2026-10-13 사용자
재확인에 따른 LS 빌드 결과다. generic source는 보관만 하며 별도 요청 전에는 전용
수정·검증을 진행하지 않는다.

| 대상 | 규칙 |
|---|---|
| Job name | 영문 소문자·숫자·`_`·`-`, 경로 구분자 금지 |
| DBus Interface/Method ID | 소문자 kebab-case |
| Method Call ID | Job 안에서 고정되고 유일한 ID |
| service | `_dbu_${jobName}` |

## 3. 설정 모델

`settings.json`은 다음 구조를 사용한다. LS DBus 서비스명과 Interface prefix는
전역 설정이 아니라 각각 Job 문서의 `dbusDestination`, `dbusInterfacePrefix`다.
destination은 유효한 DBus bus name을 허용하며 기본값은 `ls.plc`다. Interface
prefix는 유효한 DBus 이름을 입력하며 기본값은 `ls.plc`다. 누락된 기존 Job은 각 필드에
`ls.plc`를 사용한다. 호출은 선택한 destination과
`<prefix>.device.GetDeviceData`/`<prefix>.program.GetTaskCycleInfo`를 조합한다.
Object path는 유지한다. `GET /job/interval-policy?destination=...&interfacePrefix=...`와
LS 내장 Interface의 `POST /dbus/call`도 두 값을 받는다.

```json
{
  "schemaVersion": 1,
  "limits": {
    "maxGeneratedTagsPerCall": 1000,
    "maxBufferedRowsPerCycle": 10000
  },
  "defaults": {
    "database": { "server": "localhost" }
  },
  "logging": {
    "maxFileBytes": 1048576,
    "maxFiles": 3,
    "summaryIntervalMs": 3600000
  },
  "ls": {
    "interval": { "useTaskCycle": true },
    "writer": { "queueCapacity": 9192, "flushMaxRows": 8192, "flushIntervalMs": 1000 },
    "performance": { "enabled": true, "jobSampleCount": 1000, "writerSummaryIntervalMs": 30000 }
  }
}
```

`logging`은 PLC 저장공간을 위한 전역 정책이다. active log는 최대 `maxFileBytes`이고,
그 뒤에 `maxFiles`개의 회전 `.log` 파일만 유지한다(archive/gzip 파일을 만들지 않는다).
`summaryIntervalMs`마다 cycle 수·성공/실패·저장 행·skip·마지막 오류를 한 줄로 축약한다.
INFO는 lifecycle과 설정 적용만, 첫 실패/skip은 즉시 ERROR/WARN, 반복 발생은 summary로
기록한다. DEBUG는 summary만 추가한다. Job의 `log.maxFiles`는 이전 Job 문서를 읽기 위한
호환 필드이며 PLC rotation에는 전역 `logging.maxFiles`가 우선한다.

`provider.json`은 [DBUS_PROVIDER_PROFILE.md](providers/DBUS_PROVIDER_PROFILE.md)의
schemaVersion 1만 허용한다. 없음은 정상 generic mode다. 있으면 정확한 allow-list,
`jobMode:"fixed"`, Interface/Method ID, 빈 `tags`, 지원 tag generator를 검증한다.
읽기·JSON·schema 오류는 `PROVIDER_PROFILE_INVALID`이고 generic mode로 낮추지
않는다. `SettingsManager.get()`만 저장 Settings에 Profile 또는 `null`을 합쳐
반환한다. `SettingsManager.update()`는 `provider` key를 `SETTINGS_INVALID`으로
거부하고 저장 파일에는 절대 쓰지 않는다. Database 기본값은 Provider와 독립이다.

Provider가 공급한 Built-in DBus Interface와 Method는 읽기 전용이다. 출력 선택과
저장은 `DBUS_OUTPUT_SELECTION_TEMP_CONTRACT.md`를 따른다. Backend는 특정 Provider
Method의 반환 수·JSON field·Tag 수를 공통 규칙으로 미리 추측하거나 생성하지
않는다. `jobMode:"fixed"`도 공통 Backend CRUD API를 제한하지 않는다.

저장 파일의 Job document는 `schemaVersion`, `name`, `schedule`, `retry`, `execution`, `methodCalls`, `database`, `log`를 가진다. 새 Method Call은 필수 `id`, `name`, `interfaceId`, `methodId`, `inputs`, `outputSelections`를 가진다. `outputSelections`의 세부 구조는 `DBUS_OUTPUT_SELECTION_TEMP_CONTRACT.md`가 정한다. 새로 저장하는 Tag는 `name`, `bias`, `multiplier`만 가진다. `sourceAddress`, `calcOrder`, `outputIndex`는 예전 Job을 읽을 때만 입력으로 허용하고, 다음 저장에서 제거한다. native 기본 DBus 출력의 선택에는 `selector`, `valueType`, `elementType`을 저장하지 않는다. Job에는 `profileId`와 공통 `dbus` 필드가 없다. 새 Job의 기본값은 interval 1000ms, retry 5000/30000ms/multiplier 2, `savePolicy: "perMethod"`, `onMethodError: "stop"`이다. API의 `config` 객체는 이 document에서 `name`을 뺀 설정 본문이며 `name`을 포함할 수 없다. schemaVersion 1에 맞지 않는 설정은 `JOB_INVALID`으로 거부한다.

## 4. DBus Interface, Method, 입력과 출력

CCR-032에 따라 Interface 문서는 사용자 관리 이름 `name`도 가진다. `POST /dbus-interface`는 `name`을 필수로 받고 `id`를 받지 않는다. Backend는 생성 잠금 안에서 Name slug(불가능하면 DBus Interface 이름 slug)와 숫자 suffix로 겹치지 않는 내부 ID를 만든다. Job `interfaceId`와 파일명은 이 내부 ID를 쓴다. PUT은 기존 내부 `id`와 `name`을 함께 받는다.

CCR-033에 따라 Interface 문서는 생성 경로를 나타내는 `origin: "discovered"|"manual"`을 가진다. Discover 결과는 `discovered`이고, Direct input은 `manual`이다. discovered Interface/Method는 `/dbus-method`로 바꾸지 않는다. manual Interface의 manual Method만 Job 참조가 없을 때 바꿀 수 있다. Job이 Interface를 참조하면 PUT은 `name`만 바꿀 수 있고, 연결 정보·Interface·Method 변경과 Discover 갱신·삭제는 `DBUS_INTERFACE_IN_USE`이다. 이전 origin 없는 파일은 discovered-only Method면 discovered, manual-only 또는 혼합 Method면 manual으로 읽되 혼합 레거시는 새 구조로 저장하지 않는다.

DBus Interface 문서는 `schemaVersion`, `id`, `builtIn`, `busType`, `destination`, `objectPath`, `interface`, `methods`를 가진다. Method는 `id`, `source: "discovered"|"manual"`, `member`, `inputs`, `outputs`를 가진다. DBus Type parser·값 검증·Neo 호출 ABI의 기준은 [DBUS_TYPE_SYSTEM.md](DBUS_TYPE_SYSTEM.md)다. `GET /dbus-interface?id=`의 성공 data 전체 구조와 Parameter의 선택 검증 필드, `references[].methodIds`의 필수 규칙은 `DBUS_SDD.md` 4.1 **DBus Interface 상세 응답**을 유일한 기준으로 따른다. Backend 참조 분석은 유효한 Job에서 완전한 Method Call 구조(`id`, `name`, `interfaceId`, `methodId`, `inputs`, `tags`)를 확인한 뒤 이 Interface의 Call ID와 고유 Method ID를 만든다. 읽을 수 없거나 구조가 불완전한 Job은 `calls: []`, `methodIds: []`, `invalidConfig: true`로 반환한다. `POST /dbus-interface/discover`는 Neo DBus module의 검증된 `Connection.introspect()` 결과와 DBus signature parser로 모든 Interface, Method, 입력·출력 파라미터를 반환하지만 저장하지 않는다. Discover는 저장하지 않으며, FE는 새 등록에서 정렬된 첫 결과를 고르거나 기존 사용자의 선택을 유지한다. 참조 Job이 없는 discovered Interface의 Edit는 FE가 자동 Discover 후 저장된 Interface와 같은 결과를 고른다. manual Interface는 자동 Discover 뒤에도 `Direct input` 상태와 기존 수동 값을 유지한다. FE는 선택 결과를 현재 편집 draft에 반영하고 footer의 단일 Create/Update Interface control로 단일 object만 보낸다. 새 Interface는 `POST`, 기존 Interface 재-Discover는 `PUT /dbus-interface?discover=true`을 쓴다. `{interfaces:[...]}` 배열 wrapper와 Save All은 없다.

Introspection을 지원하지 않거나 권한이 없으면 사용자는 Interface, Method, 입력·출력 파라미터를 직접 입력한다. 다시 Discover하면 `discovered` Method만 갱신한다. `manual` Method는 자동 수정·삭제하지 않는다. 참조 Job이 하나라도 있으면 Discover 저장은 `DBUS_INTERFACE_IN_USE`로 거부한다.

Built-in Interface/Method는 수정·삭제할 수 없다. 사용자 Interface를 Job이 하나라도 참조하면 이름 외 수정, Discover, Method 변경, 삭제를 `DBUS_INTERFACE_IN_USE`로 거부한다. 참조가 없을 때 discovered Method는 직접 바꿀 수 없고 `DBUS_METHOD_READ_ONLY`이며, manual Interface의 manual Method만 추가·수정·삭제할 수 있다. `/dbus-method`는 POST body `{interfaceId, method}`, PUT body `{interfaceId, methodId, method}`, DELETE query `interfaceId`, `methodId`만 받는다. PUT의 바깥 `methodId`와 `method.id`는 모두 필수이고 같아야 하며 알 수 없는 wrapper/Method 필드는 `DBUS_METHOD_INVALID`으로 거부한다. Interface 문서·요청의 형식 오류는 HTTP 400 `DBUS_INTERFACE_INVALID`, Method 문서·요청의 형식 오류는 HTTP 400 `DBUS_METHOD_INVALID`을 사용한다. Backend는 읽기/쓰기를 추정하거나 Method 이름으로 막지 않는다.

Backend는 [DBUS_TYPE_SYSTEM.md](DBUS_TYPE_SYSTEM.md)의 전체 DBus Type을 검증한다. 공개 API·저장·화면 데이터에 앱 전용 `type:value` 문자열 힌트는 만들지 않으며, Neo DBus module 호출 직전 어댑터 안에서만 기본 Type을 그 module의 ABI로 바꾼다. 현재 module이 받지 못하는 복합 Type과 `unix-fd`는 `DBUS_ARGUMENT_UNSUPPORTED`으로 거부한다.

decoder는 `raw`와 `json`, shape은 `scalar`, `array`, `object`만 지원한다. path는 `data`, `payload.values`, `items[0].value`처럼 단순 path 문법만 허용한다. 임의 JavaScript decoder와 `eval`은 사용하지 않는다.

## 5. Collector와 저장

시작 흐름은 `service start → neo-collector.js → config/DBus Interface/Method 검증 → DB stream open → DBus connection 생성 → scheduler 시작`이다. Connection은 Job service 안에서 `(busType, destination)`별로 재사용하고 호출·연결 오류 뒤 close한 다음 retry cycle에서 다시 만든다. 각 Call은 자신의 Interface의 Object Path, Interface 이름, Method member를 사용한다.

정상 cycle은 설정 순서대로 Method를 호출하고, 각 Method의 모든 Tag에 같은 requestTime을 사용한다. 숫자 output만 `(Number(value) + bias) * multiplier` Transform을 적용하며 결과가 유한하지 않으면 Method 실패다. 문자열·JSON·object·array 등 숫자가 아닌 output은 Transform하지 않는다. 문자열 output은 그대로, object와 array output은 `JSON.stringify`한 문자열로 선택 `stringValueColumn`에 저장하고 같은 행의 숫자 value column에는 `0`을 저장한다. String Value Column이 비어 있으면 문자열·JSON·object·array 행만 append 대상에서 제외하며 오류로 만들지 않는다. 같은 Method와 cycle의 숫자 행은 계속 저장한다.

- `perMethod`: 검증된 Method 행을 바로 append한다. 뒤 Method가 실패하면 이미 저장된 행은 유지하고 cycle 상태는 `partial`이다.
- `afterAllMethods`: 모든 행을 메모리에 모은 뒤 한 번 append를 시도한다. 하나라도 실패하거나 buffer가 `maxBufferedRowsPerCycle`을 넘으면 append하지 않는다.
- 실패한 cycle은 5초, 10초, 20초, 이후 30초 backoff로 다음 cycle을 예약한다. 성공하면 interval 1000ms 이상 정상 주기로 돌아간다. 실행 시간이 주기를 넘으면 밀린 cycle을 연달아 실행하지 않는다.

generic은 `lastRun`을 service details에 덮어쓴다. LS는 `data/go-collector-runtime.json`에 Job별 state, 시작/실패 설명 `stateDetail`, `lastReadAt`, `lastStoredAt`, `lastError`, `overrunCount`, `queueSkipped`, `lastOverrunAt`, 누적 rows를 보관한다. 원본 body, 추출 값, Tag 값은 저장하지 않는다. LS hot path는 memory만 갱신하고 전용 checkpoint goroutine이 변경을 최대 250ms 단위로 합쳐 원자 저장한다. Start 수락의 `starting`, 준비 완료의 `running`, Stop/Clear는 즉시 checkpoint한다. `starting` 동안 `lastReadAt`과 `lastStoredAt`은 이전 수집 값을 갱신하지 않는다.

Job monitoring과 Data Viewer의 DB 요약은 `GET /job/status?name=`을 사용한다. LS 응답은 index 기반 Job 요약과 service/runtime 기반 `lastRun`을 한 번에 반환하며 full Tag 배열을 읽지 않는다. Edit만 `GET /job`으로 canonical 설정 전체를 읽는다. generic의 마지막 Method별 결과 계약은 기존 `lastRun`을 유지한다.

`lastRun.status`는 모든 Method 성공이면 `success`, 일부 Method 저장 뒤 실패하면 `partial`, 저장된 Method 없이 실패하면 `failed`다. 각 Method 결과는 `id`, `name`, `requestedAt`, `completedAt`, `status`, `storedCount`, 실패 시 짧은 `error`를 가진다. 실행 이력이 없거나 service가 설치되지 않았으면 `/job/last-run`은 `{ "lastRun": null }`을 반환한다.

## 6. lifecycle과 상태

생성은 `validate → config atomic write → Controller install`을 한 mutation operation 안에서 수행하며 결과는 `installed` / `stopped` Job이다. install 또는 설치 뒤 상태 확인이 실패하면 생성한 config와 service를 정리하고 생성 실패를 반환한다. 외부에서 service만 지워진 기존 Job은 Start가 내부적으로 다시 설치한 뒤 시작한다.

생성과 복구 Start는 다음 service descriptor를 Controller에 전달한다. `enable: false`이므로 Controller 재시작 뒤 Job은 자동 시작하지 않는다.

```json
{
  "name": "_dbu_production-line",
  "enable": false,
  "working_dir": "<package>/cgi-bin",
  "executable": "<package>/cgi-bin/neo-collector.js",
  "args": ["production-line.json"]
}
```

`name`은 항상 `_dbu_<jobName>`, args의 유일한 항목은 항상 `<jobName>.json`이다. start는 실행 전에 Job/DBus Interface/Method/DB 설정을 다시 검증하며 service가 없으면 내부적으로 설치한다.

실행 중에는 일반 Job update와 delete를 하지 않는다. `RUNNING`, `STARTING`, `STOPPING`이면 일반 Job PUT/DELETE는 `JOB_RUNNING`으로 거부한다. LS만 `PUT /job/log?name=`의 `{revision, level}`을 허용하며, 이 요청은 canonical 설정과 index 저장 뒤 `refresh-log` control로 level만 hot-apply한다. Backend는 data-plane 변경을 stop-save-start로 우회하지 않는다. 사용자는 Log Level 외 설정을 바꾸려면 먼저 stop하여 `STOPPED` 또는 `FAILED`가 된 것을 확인한다.

삭제는 정지된 Job에만 허용하며 `uninstall → service details 정리 → config 삭제` 순서다. service가 없는 config-only Job은 config만 삭제한다. 설치 상태, 실행 상태, Controller 상태는 각각 계산해 API에 따로 전달한다.

### 6.1 Job mutation operation lock과 lease

같은 Job의 POST create/start/stop, PUT update, DELETE와 package stop/uninstall은 하나의 mutation operation이다. Backend는 상태 조회부터 Controller side effect와 설정 파일 변경 완료까지 Job별 `operation lock`을 유지한다. Package stop/uninstall은 package lifecycle fence를 먼저 잡고 대상 Job lock을 이름순으로 모두 획득한 뒤, 전체 작업이 끝날 때까지 함께 유지한다. 먼저 처리된 Job과 목록에 없던 새 이름도 그 사이 API가 바꾸거나 만들 수 없다. GET/list/last-run/validate와 DataViewer/Log 조회는 mutation lock을 잡지 않는다.

Package stop은 `statusKnown === true`인 모든 configured Job에 `stopForPackage()`를 호출한다. Package start checkpoint에는 stop 전 `RUNNING`, `STARTING`, `STOPPING`인 Job만 기록한다. 따라서 STOPPED/config-only Job도 잠금 대상이지만 package start 대상이 되지는 않는다. Fence 또는 Job lock 획득이 충돌하면 이미 획득한 모든 lock을 역순으로 풀고 `PACKAGE_LIFECYCLE_FAILED`로 실패하며 `details.errors[]`의 원래 `JOB_CONFLICT`를 유지한다. API mutation은 읽기 전용 availability probe로 fence 상태를 확인하고 Job lock을 잡은 뒤 같은 probe로 다시 확인한다. Probe는 canonical fence가 없거나 lease가 지났고 owner PID가 종료됐으면 available로 판단하며 파일이나 guard를 만들거나 회수하지 않는다. Fresh fence, 살아 있는 owner, PID 판단 오류는 `JOB_CONFLICT`다. 실제 stale 회수는 exclusive acquire만 수행한다. API가 Job lock을 잡은 뒤 replacement fence가 보이면 두 번째 probe가 실패하고, package가 먼저 fence를 잡고 API가 가진 Job lock에 도달하면 package 쪽이 실패하므로 둘이 함께 side effect를 실행할 수 없다. Package session 해제는 성공한 Job handle만 제거하고 실패한 handle과 fence는 보존한다. 모든 Job handle이 해제된 뒤에만 fence를 풀며, 실패한 같은 `session.release()`를 재시도할 수 있다.

canonical lock은 디렉터리가 아니라 `0600` JSON 파일이며 `owner token`, `pid`, `acquiredAt`, `heartbeatAt`을 가진다. `openSync(path, "wx")`의 `O_CREAT | O_EXCL`로 하나의 CGI만 원자 생성한다. Neo JSH 8.5.11은 exclusive collision을 `EEXIST`가 아니라 `ENOENT`로 포장하므로 실패 뒤 실제 path가 있으면 충돌로 판정한다. heartbeat는 임시 파일을 완성한 뒤 canonical **파일**을 원자 교체한다. owner는 CGI 요청이 끝날 때 heartbeat를 중지하고, canonical을 다시 읽어 자기 token일 때만 unlink한다. 이전 owner는 새 owner 파일을 갱신하거나 삭제할 수 없다.

사용자 DBus Interface/Method의 POST/PUT/DELETE는 `DBUS_SDD.md` 3.1절 표의 순서, 즉 Interface mutation fence → Interface reader 확인 → 참조 Job 이름순 lock → 참조 재조회 → 검증·저장/삭제를 모두 따른다. 참조가 남은 PUT/DELETE는 각각 `DBUS_INTERFACE_IN_USE` 또는 `DBUS_METHOD_IN_USE`로 거부한다. Job create/update/start는 package lifecycle probe 뒤 Job lock을 먼저 잡고, 최신 Job config의 Interface reader lock을 잡은 뒤 Interface와 Method를 다시 검증한다. Job mutation의 lock 순서는 package lifecycle probe → Job lock → Interface reader다.

Interface ID와 Job name은 각각 ASCII 영문 소문자·숫자·`-`(Job은 `_`도 허용)만 사용하고 최대 100자다. Interface reader lock은 raw ID 대신 고정 64자의 SHA-256 Interface key를 쓴다.

owner schema는 비어 있지 않은 `token`, 0보다 큰 safe integer `pid`, 유한한 `acquiredAt`/`heartbeatAt`, `heartbeatAt >= acquiredAt`을 요구한다. schema가 잘못됐거나 JSON이 완성되지 않은 canonical 파일은 incomplete로 취급한다. fresh incomplete는 `JOB_CONFLICT`로 보호하고 파일 mtime 기준 lease가 지난 뒤에만 PID 검사 없이 orphan으로 회수한다. 유효 owner는 lease가 지나고 PID 종료가 `false` 또는 `ESRCH`로 확정된 경우에만 회수한다. `EPERM`, 검사 예외, 기타 불명 상태는 계속 보호한다.

acquire와 stale 회수 사이의 교체 경쟁은 짧게 존재하는 `<canonical>.reclaim` directory로 직렬화한다. Neo JSH의 `mkdirSync`는 기존 directory에도 성공할 수 있으므로 directory 생성 자체를 lock으로 사용하지 않는다. 모든 contender가 고정 `owner.json`을 `wx`로 생성하며 정확히 하나만 guard를 얻는다. stale takeover는 `owner.json` **파일**만 token별 claim 파일로 rename하여 다른 contender를 계속 차단하고, 해제는 자신이 소유한 파일을 unlink한 뒤 `rmdir`한다. directory rename은 사용하지 않는다. canonical 획득 뒤 guard 정리 실패는 획득한 canonical을 무효화하지 않고 best-effort로 끝낸다. 남은 guard는 다른 mutation을 잠시 막을 수 있지만 lease가 지나면 같은 회수 규칙으로 제거된다. fresh/live/ambiguous guard는 `JOB_CONFLICT`이고 stale dead 또는 stale incomplete guard만 같은 token/entry를 재확인해 정리한다. guard는 정상적으로는 canonical 생성 또는 stale 전환 직후 제거되며 실제 Controller/config mutation 동안 유지되지 않는다.

이전 배포판의 directory canonical lock도 호환해서 읽는다. fresh/live directory owner는 그대로 보호하고, lease 만료와 dead PID가 확인되면 guard 안에서 기존 entry를 정리하고 같은 경로에 file lock을 생성한다. 정상 file lock 획득·release와 legacy 회수에는 directory rename이 없다. 이 구조는 PLC Docker `/work` directory rename `ENOENT`와 무관하게 동작한다.

Neo ZIP installer의 Docker directory rename 수정은 완료됐지만 아직 정식 release 전이다. 영향 Neo 버전에서는 ZIP을 수동 해제한 뒤 lifecycle을 실행하고, 수정본이 포함된 release부터 정상 ZIP 설치를 사용한다. 상세한 실장비 특성과 진단 경로는 `docs/DEVELOPMENT.md`의 **PLC Docker `/work` operation-lock compatibility**를 따른다.

| 먼저 실행된 요청 | 뒤 요청 | 결과 |
|---|---|---|
| PUT | PUT | 실제로 lock이 겹치면 뒤 요청 `JOB_CONFLICT`; 앞 요청 종료 뒤 stale client revision은 server 최신 revision 기준으로 저장 |
| PUT | Start/Delete | 뒤 요청 `JOB_CONFLICT` |
| Start/Stop | PUT | 뒤 요청 `JOB_CONFLICT` |
| Delete | PUT/Create | 뒤 요청 `JOB_CONFLICT`; 삭제된 설정을 다시 만들지 않음 |
| API Start | package stop/uninstall | package lifecycle 실패; aggregate에 `JOB_CONFLICT` 보존 |
| package stop | API Start | API Start `JOB_CONFLICT`; Controller start 금지 |
| package uninstall Delete | API Create/Update | 뒤 API `JOB_CONFLICT`; 성공 뒤 설정 재생성 금지 |
| package stop/uninstall | 새 이름 Create | 뒤 API `JOB_CONFLICT`; 대상 목록 밖의 설정 생성 금지 |
| lease 회수 | 이전 owner 재개 | 이전 owner `JOB_CONFLICT`; side effect 금지 |

## 7. CGI API 공통 계약

Job PUT의 client `revision`은 호환을 위한 정보성 필드이며 생략·stale을 허용한다. Backend는 Job lock 안에서 읽은 server revision으로 repository CAS를 수행하고 실제 변경에만 다음 revision을 발급한다. 검증 후 config가 같은 재요청은 쓰기 없이 현재 상세를 반환한다. Repository CAS와 Job/package/interface mutation lock의 실제 경쟁 보호는 유지한다.

GET query string은 최대 128KiB다. 이는 비ASCII 문자를 포함해 최대 100자인 Tag name 100개와 bounded cursor를 함께 보내는 정상 DataViewer 요청을 허용하며, 128KiB를 넘으면 HTTP 413 `REQUEST_TOO_LARGE`로 거부한다.

DataViewer는 원본 OPC UA Raw Grid와 같은 `page`/`pageSize`, `boundedRange`, `cursorSide`, `cursorTime`, `cursorName`, `cursorOffset`을 사용한다. 평상시 page는 1부터 시작하고, 바로 다음·이전 page는 basetime과 Tag 이름 keyset 경계를 사용한다. `_RID`는 조회·정렬·API 응답에 쓰지 않는다. 같은 basetime·같은 Tag 이름 행의 상대 순서와 페이지 경계 안정성은 보장하지 않는다. Grid pagination은 snapshot이 아니므로 조회 사이 새 행이 append되면 다음·이전 페이지의 행 구성이 달라질 수 있다. `includeTotal=true`은 같은 범위의 total과 lastPage만 반환하며, 고정 분석에는 `to` 시간을 지정한다.

base path는 `/cgi-bin/api`다. 성공은 항상 `{ "ok": true, "data": ... }`, 실패는 항상 `{ "ok": false, "code": "...", "reason": "...", "details": { ... } }`다.

| API | 목적 |
|---|---|
| `GET/PUT /settings` | 저장 Settings 조회·수정과 읽기 전용 Provider Profile 조회 |
| `GET /dbus-interface/list`, `GET /dbus-interface?id=` | DBus Interface 목록·상세 조회 |
| `POST /dbus-interface/discover` | 저장 없는 Introspection 조회 |
| `POST/PUT/DELETE /dbus-interface` | 사용자 DBus Interface CRUD. FE POST는 단일 Interface body만 사용 |
| `POST/PUT/DELETE /dbus-method` | 부모 `interfaceId` 안의 사용자 Method CRUD |
| `GET /job/list`, `GET/POST/PUT/DELETE /job` | Job 조회·CRUD |
| `POST /job/validate` | 저장 없는 draft 검증 |
| `POST /job/start`, `POST /job/stop` | lifecycle |
| `GET /job/status` | monitoring용 Job 요약과 latest runtime |
| `GET /job/last-run` | 마지막 cycle 한 건 |
| `POST /dbus/call` | 저장 전 Test Call |
| `POST/GET/PUT/DELETE /db/server` | 등록 DB Server 생성·상세·수정·삭제 |
| `GET /db/server/list` | Job form과 관리 화면의 DB Server 목록 |
| `GET /db/connect?server=...` | 등록 DB Server 연결 확인 |
| `POST /db/table/create` | 선택 server에 TAG Table 생성 |
| `GET /db/table/list` | server의 table 목록 |
| `GET /db/table/columns` | table column과 TAG metadata |
| `GET /db/table/tags` | Job mapping으로 검증한 전체 Tag와 Asset hierarchy |
| `GET /db/table/data` | Raw Grid page/keyset/total UTC 데이터 |
| `GET /db/table/stat` | Tag 시간 범위의 min/max |
| `GET /db/table/chart` | Neo Web Chart용 검증 SQL query |

| `GET /log/all` | 모든 Job 로그 요약 |
| `GET /log/list?name=...` | Job 로그 파일 목록 |
| `GET /log/content?name=...&file=...&page=...&lines=...` | 선택 로그의 페이지 내용 |
| `GET /log/content/all?name=...&file=...` | 선택 로그 전체 내용 |
| `GET /log/tail?name=...&file=...&lines=...` | 선택 로그 마지막 부분 |

DataViewer의 저장값과 CGI API timestamp·`from`/`to` 범위는 UTC ISO-8601(`Z`)를 정규 표현으로 사용한다. 화면은 `neo-pkg-opcua-client` DataViewer와 같게 UTC/LOCAL/IANA timezone과 시간 표시 형식을 선택해 표시만 바꾼다. CGI가 별도 timezone query를 받을 필요는 없다. `GET /db/table/tags`는 Asset hierarchy를 함께 반환하고, `GET /db/table/data`는 Raw Grid page/keyset/total, `GET /db/table/stat`은 Tag 시간 경계, `GET /db/table/chart`는 Neo Web이 실행할 검증된 SQL query를 반환한다. 이 네 요청은 Job의 DB server/table/column mapping 일치만 검증하며 같은 table의 다른 Job Tag도 요청할 수 있다. 이전 Job Tag 제한과 단순 series Chart 계약의 변경 근거·승인은 `DBUS_SDD.md` CCR-052를 따른다.

LS `GET /job/list`는 `job-index` 디렉터리와 daemon overview를 각각 한 번 읽고 각 항목의 `name`, `interfaceIds`, `methodCallCount`, `tagCount`, `configState`, `executionState`, `controllerState`, `controllerDetail`, `statusKnown`, `lastStoredAt`를 반환한다. Controller 상태를 알 수 없으면 `configState`와 `executionState`는 `null`, `statusKnown`은 `false`다. `GET /job/status`는 같은 index config 요약을 `job`에, 마지막 runtime projection을 `lastRun`에 반환한다. GET/POST/PUT Job 상세 성공 data는 `name`, `config`, `revision`, `configState`, `executionState`, `statusKnown`, `controllerState`, `controllerDetail`을 항상 반환하며, `config`에는 name이 없다. Job POST와 정지된 Job PUT은 Job mutation lock 안에서 database Table 존재 여부를 항상 확인한다. 없는 Table은 최종 Output Mapping에 문자열 계열 저장이 있으면 `VALUE`와 `STR_VALUE`, 없으면 `VALUE`만 포함한 TAG Table로 만들고 config도 같은 값으로 정규화한다. 생성 실패 시 config·service는 바꾸지 않는다. `/job/validate`와 runtime Start는 Table을 만들지 않는다. LS Job POST는 canonical full JSON을 원자 저장하고 index를 마지막에 저장한 뒤 shared daemon 설치 상태를 확인한다. 별도 install API는 없다.

`POST /dbus/call`은 `interfaceId`, `methodId`, raw inputs를 받아 해당 Interface의 Bus Type, Destination, Object Path, Interface와 Method member로 호출한다. 응답은 `requestedAt`, `durationMs`, `success`, `valueCount`, `values`, 진단용 `body`를 반환한다. `outputSelections`, selector·자료형·Tag 미리보기는 이 API의 입력·응답에 없다. body는 응답에만 있고 파일·details에는 저장하지 않는다.

DB Server API는 연결 정보를 등록 DB Server 저장소에만 보관한다. DB Server 생성·수정의 `name`, `host`, `port`, `user`, `password`는 모두 필수이며 password 누락·빈 값은 `DB_SERVER_INVALID`이다. 기본 `localhost`는 `defaultTable: "DEFAULT_DBUS"`, `valueColumn: "VALUE"`, 빈 `stringValueColumn`으로 초기화하되 실제 Table은 만들지 않는다. table 이름만 저장해도 Value Column은 `VALUE`로 보완한다. DB Server Create·Update는 Default Table이나 Column metadata를 검증하지 않고 Table을 만들지 않는다. Job은 `database.server`에 등록 이름만 저장하고 `database.table`은 항상 대문자 SQL 식별자로 정규화해 저장한다. Job POST/정지된 PUT의 database adapter는 Table 존재 여부를 항상 조회한다. 없는 Table은 최종 Output Mapping을 분석해 `{server, table, valueColumn: "VALUE", stringValueColumn: "STR_VALUE"}` 또는 `{server, table, valueColumn: "VALUE", stringValueColumn: null}`로 만든다. 저장 config의 String Value Column은 각각 `STR_VALUE` 또는 빈 문자열이다. Table 생성이 성공했고 생성 이름이 등록 서버의 `defaultTable`과 같으면 DB Server 저장소의 기본 Column도 같은 `VALUE`/선택 `STR_VALUE`로 원자 저장하며 기존 연결 정보와 비밀번호를 보존한다. 다른 Table과 기존 Table은 서버 기본값을 바꾸지 않는다. 기존 Table과 `TABLE_ALREADY_EXISTS` 경쟁 결과는 primary/basetime 및 설정 value/string column의 존재·자료형을 최종 검증한다. `/db/table/create`는 독립 관리 API로 `{server, table, valueColumn, stringValueColumn}`을 받고 `stringValueColumn`은 선택이며 `null`을 허용한다. Backend가 primary key·basetime 열과 자료형을 정해 TAG table을 만든다. 성공 data는 `{server, table, primaryKeyColumn, basetimeColumn, valueColumn, stringValueColumn}`이며 기존 table은 `TABLE_ALREADY_EXISTS`, 잘못된 table 또는 column 설정은 `TABLE_INVALID`이다. `/db/table/columns`는 화면 선택용 metadata를 반환한다. DataViewer의 tags/data/stat/chart은 `job`, server/table/names를 받고 Job의 Database mapping만 일치하면 같은 Table의 모든 실제 Tag를 허용한다. tags는 Asset hierarchy 메타를, data는 page/keyset/total Raw 행을, stat은 시간 경계를, chart는 Neo Web 전용 검증 SQL query를 반환한다. 이전 Job Tag 제한과 series Chart는 CCR-052로 폐기됐다.

Log API는 Job name으로 로그를 찾는다. 로그 파일은 전역 `settings.logging`의 크기 기반 rotation을 사용하며 archive/gzip은 만들지 않는다. API 응답에는 DB 비밀번호·raw config·원본 DBus body를 넣지 않는다. Live Logs를 위해 새 endpoint를 추가하지 않는다. 기존 `GET /log/list`의 필수 `name`으로 `active:true` 파일을 찾는다. 페이지 로그 `GET /log/content?name=...&file=...&page=...&lines=...`는 필수 `name`, `file`과 선택 `page`, `lines`을 받고 `{name,file,page,linesPerPage,totalLines,lines,nextPage,previousPage}`를 반환한다. 전체 본문 `GET /log/content/all?name=...&file=...`는 필수 `name`, `file`을 받고 `{name,file,size,content}`를 반환한다. Live Logs의 `GET /log/tail?name=...&file=...&lines=...`는 필수 `name`, `file`과 선택 `lines`을 받고 `{name,file,lines,totalLines}`를 반환한다. `lines`는 로그 줄 배열, `totalLines`는 해당 파일의 전체 줄 수다. SSE와 WebSocket 로그 전송은 제공하지 않는다.

LS `PUT /db/server`는 저장 전에 `go-collector-active-jobs.json`의 desired-active 이름과 `go-collector-runtime.json`의 `starting`/`running`/`stopping` 상태를 합쳐 확인한다. 하나라도 있으면 저장·`syncConfig`를 실행하지 않고 HTTP 409 `LS_DATABASE_JOBS_NOT_STOPPED`와 `{jobs:[...]}` details를 반환한다. `restartRunningJobs` 우회와 순차 Job reload는 제공하지 않는다. 모든 logical Job이 정지되고 등록 Job이 하나 이상이면 새 연결정보로 Default Table을 먼저 조회한다. 없으면 `NAME`/`TIME`/`VALUE DOUBLE SUMMARIZED` 숫자 전용 TAG Table을 만들고, 있으면 primary/basetime/숫자 VALUE mapping을 검증한다. 성공한 뒤에만 LS profile을 저장하고 `stringValueColumn`은 빈 문자열로 정규화한다. 등록 Job이 없으면 최초 Job Create까지 생성을 미룬다. Start는 Table을 만들지 않는다. shared collector service는 계속 실행할 수 있다.

### API별 입력·검증 규칙

- `GET /settings`는 저장 Settings와 `provider`를 반환한다. generic build는 정확히
  `provider:null`이고 Provider build는 검증된 Profile 객체다. `PUT /settings`는
  limits/defaults만 저장하며 `provider` key는 HTTP 400 `SETTINGS_INVALID`이다.
  저장 JSON에는 `provider`가 없다. Profile 파일이 잘못되면 GET은 HTTP 400
  `PROVIDER_PROFILE_INVALID`이다. `defaultProfileId`는 없다.
- `GET /dbus-interface/list`는 내부 `id`, 사용자 `name`, Bus Type, Destination, Object Path, Interface 이름, Built-in 여부, Method 수를 반환한다. `GET /dbus-interface?id=`는 `DBUS_SDD.md` 4.1의 완전한 상세 구조를 반환한다.
- `POST /dbus-interface/discover`는 Bus Type, Destination, Object Path를 받고 저장하지 않은 Interface·Method 목록을 반환한다. Backend는 XML 크기와 Interface·Method·파라미터 수를 제한한다.
- `POST /dbus-interface`는 새 Interface object 하나를 저장하고 `PUT /dbus-interface`는 기존 Interface object 하나를 저장한다. 다시 Discover한 discovered Method 목록은 `PUT /dbus-interface?discover=true`으로 보낸다. Backend는 manual Method를 보존하고, 참조 Job이 하나라도 있으면 Discover 저장을 `DBUS_INTERFACE_IN_USE`로 거부한다. `{interfaces:[...]}` 배열 wrapper와 Save All은 없다. `/dbus-method` 요청에는 부모 `interfaceId`를 포함하고, 수정·삭제에는 `methodId`를 포함한다. Built-in 수정·삭제는 `DBUS_INTERFACE_READ_ONLY`다. 참조 Interface의 이름 외 변경·삭제와 Method 변경은 `DBUS_INTERFACE_IN_USE`다.
- `POST /job` 요청은 정확히 `{ "name": "<jobName>", "config": { ... } }`다. `config.name`은 `JOB_INVALID`으로 거부한다. Backend는 검증된 바깥 `name`만 저장 document의 top-level name, `<jobName>.json` 파일명, `_dbu_<jobName>` service 이름에 주입한다.
- `GET /job?name=<jobName>`과 Job create/update 응답은 현재 정수 `revision`을 포함한다. `PUT /job?name=<jobName>` 본문은 name 없는 부분 config patch이고 호환용 `revision`은 선택이다. 본문에 name이 있으면 HTTP 409 `JOB_NAME_IMMUTABLE`로 거부하지만 revision 생략·stale은 허용한다. `PUT /job/log?name=<jobName>`은 LS 전용이며 `level`과 선택 `revision`만 허용한다. 두 요청 모두 **6.1 Job mutation operation lock과 lease**의 `operation lock`을 상태 조회부터 설정 파일 변경 완료까지 유지한다. 저장은 lock 안에서 읽은 server revision으로 repository CAS를 수행하고, config가 실제로 바뀐 경우에만 revision을 1 증가시킨다. 일반 Job PUT은 `defaults → existing config → request patch` 순서로 깊이 병합하고 배열은 patch가 보낸 배열 전체로 교체한다. log PUT은 현재 config의 `log.level`만 교체해 전체 config를 검증·저장한다.
- 저장 파일 `<jobName>.json`의 top-level `name`은 반드시 파일명과 같아야 한다. LS는 canonical full과 `job-index/<jobName>.json` 쌍으로 등록을 표현한다. 이전 형식 자동 migration은 하지 않으며 처음부터 index가 없는 full-only Job은 list에서 숨기고 직접 조회하면 `JOB_INVALID_CONFIG`으로 다시 생성하라고 안내한다. 같은 이름 Create는 lock 안에서 orphan을 삭제하고 새로 만든다. Create/Update는 full→index, Delete는 full 삭제→index 삭제 순서다. Update와 Log Level Update는 새 index 저장 전에 기존 index를 삭제하지 않는다. 따라서 index write가 실패해도 이전 등록 marker가 남고 canonical 상세는 계속 조회할 수 있다. 동일 config 재시도는 revision을 올리지 않으면서 canonical과 다른 stale/invalid index를 다시 쓴다. 이 중단·복구 규칙은 `DBUS_SDD.md` CCR-086을 따른다.
- `POST /job/validate`는 파일과 service를 바꾸지 않는다. 유효한 draft는 HTTP 200 `{ "ok": true, "data": { "valid": true, "warnings": [{ "code": "...", "reason": "...", "path": "...", "details": {} }] } }`를 반환한다. `path`는 draft 안의 문제 위치를 가리키는 JSON Pointer다. 다른 Job과 같은 DB/table/tag name은 `TAG_NAME_USED_BY_ANOTHER_JOB` warning으로 반환하고 저장 차단 조건으로 만들지 않는다. 유효하지 않은 draft는 `JOB_INVALID` 실패 envelope를 반환한다.
- generic `POST /job/start`은 Interface/Method/DB 설정을 JSH에서 재검증한다. LS Start/Stop JSH는 index로 등록 여부만 확인하고 shared daemon 상태 확인 뒤 Job name control만 Unix socket으로 전달한다. Go가 Start/Reload에서 canonical full JSON, index revision, DB secret/profile mapping과 Call runtime 구조를 검증한다. 같은 Job control은 Go mutex 하나로 직렬화하고 다른 Job control은 병렬로 처리한다.

공개 오류 코드는 `DBUS_SDD.md` 4.1의 완전 목록을 따른다. 특히
`SETTINGS_INVALID`, `PROVIDER_PROFILE_INVALID`, `DBUS_INTERFACE_INVALID`,
`DBUS_METHOD_INVALID`, `TIMEZONE_UNSUPPORTED`, `REQUEST_TOO_LARGE`,
`PACKAGE_LIFECYCLE_FAILED`도 공개 오류 코드다.

## 8. 검증과 안전

Backend는 FE 검증과 무관하게 다음을 다시 검사한다.

- Interface ID와 Method ID 유일성, Bus Type/Destination/object path 형식, interface/member name, input/output ID·type, Introspection XML 크기와 항목 수, Built-in 보호
- Interface/Method 존재, 하나 이상의 Method Call, Call ID/Name 유일성, 필수 input/range/pattern
- Tag의 count/expected count, 빈 이름, 최대 100자인 Tag name, Job 내부 중복, global/interface 상한, 유한 `bias`/`multiplier`, `bias`와 `multiplier`를 각각 한 번씩 담은 `transformOrder`, 숫자 출력의 순서형 Transform
- DB server/table/value column/string value column 호환성, save policy와 retry 범위, 실행 중 변경 금지
- DBus success condition, decoder/path 결과, shape, 반환 count/array length/Tag count, 숫자 Transform 결과

Interface ID, Job name, table/column은 경로·SQL에 연결하기 전에 검증한다. DB password는 Job config에 저장하지 않고 등록 DB server 이름만 저장한다. 로그와 오류에 비밀번호나 민감한 raw config를 넣지 않는다. Interface/Job JSON은 크기와 배열 개수 제한을 적용한다.
