## CCR-118 — LS Writer 큐 기본값 (2026-12-28 승인)

LS 공유 Writer 큐의 기본값을 512에서 9,192배치로 변경한다. 이전 장기 시험에서 최대 깊이는 10ms / 4,096태그에서 1,329배치, 5ms / 4,096태그에서 3,123배치였다. 같은 입력량을 여러 소형 Job으로 나누면 주기마다 더 많은 큐 슬롯을 사용하므로 일시적인 Writer 정지에 대비할 여유를 둔다.

설치용 설정과 JSH·C++ 기본값에 적용한다. 기존 내부 설정에 명시된 값은 우선하며, CCR-113의 허용 범위와 서비스 재시작 적용 방식은 유지한다. 4,096행 배치로 새 기본 큐가 모두 차면 Linux/amd64에서 행 버퍼는 약 1.68GiB를 사용한다. 실제 소비량은 적체 깊이와 배치당 행 수에 따라 달라진다. 사용자 승인 문구는 “그럼 9192를 기본값으로 하자.”이다.

## CCR-116 — Data Viewer STAT time bounds (approved 2026-12-10)

- Previous contract: selected-Tag first/last times came from MIN/MAX over retained data.
- Approved contract: validate the current Job/Database mapping and column roles, then query MIN(MIN_TIME), MAX(MAX_TIME) from the authenticated table owner's V$<table>_STAT, filtered by its fixed NAME column. Preserve exact epoch-nanosecond SQL serialization and UTC API dates; empty bounds are null. STAT reflects engine metadata and is not a transactional data snapshot.
- Reason/evidence: the user's instruction “통계 Query는 V$*_STAT 테이블 사용하면 된다.”; on the PLC, original MIN/MAX took 442–444ms versus 0–1ms from STAT with identical nanosecond bounds across three repetitions. Read-only results are stored outside Git under `_etc-docs/data-viewer-query-comparison-20261210`.
- Approval: explicit user direction, implementation authorized. Completion and actual-runtime checks are tracked in the work task; authorization alone does not imply deployment.

## CCR-117 — LS Data Viewer pages per Tag (approved 2026-12-10)

- Previous contract: one globally TIME/NAME-sorted result, shared cursor boundary, and lastPage=ceil(total/pageSize).
- Approved contract: LS ordinary paged requests include rowsPerTag=N. Every selected Tag uses the same ordinal page: offset=(page-1)*N. NAME equals one bound Tag, time bounds and scan direction are applied to each branch, without an inner ORDER BY. UNION ALL combines the limited branches; one outer ORDER BY sorts only the page rows by basetime then primary key. One extra row per Tag determines hasMore and is removed before returning at most N rows per Tag. Fewer rows from one Tag do not consume another Tag's allowance.
- Last-page requests count each selected Tag within the same requested time bounds. lastPage=max(1,ceil(max(Tag counts)/N)); total remains the sum of those counts. COUNT runs only on explicit end-page navigation, not ordinary page reads. Empty Tags do not enlarge the last page; all empty means page 1.
- LS FE uses ordinal page requests for forward/back/direct/end navigation, chart page shifts and selection changes; it does not reuse a global cursor for this mode. Add/remove Tag preserves the page number. Rows-per-Tag/direction/global range controls retain their existing reset behavior. Split/zoom bounded-range reads keep their existing full-range contract; unmodified callers without rowsPerTag retain their prior contract.
- Reason/evidence: the user's approved SQL design is “SELECT ... NAME = ... LIMIT 0,500 (ORDER BY 없음) 이 Query들을 UNION 하고 그 결과를 Order by로 처리 ... 말 그대로 각 Tag 별 조회 합친것”. The user further confirmed “마지막 페이지 계산은 각 Tag 별 Count 중 제일 값이 큰것을 기준으로 잡으면 되지 않을까?”. The PLC accepted the SQL on pages 1/2, matching all 2,500 rows against a per-Tag sorted reference in 112–113ms versus 718–722ms for the earlier combined query. Sparse-Tag and API/FE tests remain separate verification requirements.
- Risks/limits: live append/retention means offset pages and a later count are not a snapshot; same-Tag/same-time duplicates have no stable tie order. No arbitrary query, new disk scan loop, collector change, version change or release is included.
- Schedule decision: user explicitly retains the 18:00 overnight test. Its previously validated source snapshot and deployed runtime remain frozen; these changes are tested independently and are not silently included in that run.

# DBus Collector 통합 SDD

CCR-115 DB time zone amendment (2026-12-10, explicit user approval: “시간범위에 적용되는 Time Zone을 현재 DB에 적용중인 Time Zone으로 해줘. TimeZone 표시도 지금처럼 해주고.”): This supersedes the UTC-fixed presentation below. First/last stored data now display in the effective DB session time zone, with labels such as `First data (UTC+09:00)`. The SQLCLI connection has no client TIMEZONE override, so it inherits the server's default per the official DBMS 8.5 timezone contract. The modal-only statistics response adds nullable integer `timeZoneOffsetMinutes`, measured through SQL formatting of the known epoch-zero instant on the same connection. There is no host/browser time zone inference or reliance on another session's metadata. Actual data remains exact epoch-nanosecond text; elapsed period and average calculations are unchanged. If the DB offset cannot be verified, dates show dashes and the label says time zone unavailable; UTC is not silently substituted. Read timing, retention policy behavior and disk protection are unchanged.

CCR-115 table statistics amendment (2026-12-10, user direction/approval: “데이터 기간은 SELECT min(MIN_TIME) as mn, max(MAX_TIME) as MX FROM V$테이블명_STAT; Query 사용하면 빨리 구할 수 있을거야. 이 정보는 retention 설정 모달에서만 제공하면 충분할 것 같다.”): Previously the dialog showed policy metadata only. It now also shows the stored data's first/last timestamps (UTC), elapsed period, total record count and estimated average records per minute to help choose a retention period. GET accepts opt-in `includeStats=true` only from the modal; inline Retention status and automatic Monitoring do not request these aggregates. Times come from the user's STAT-view MIN/MIN_TIME and MAX/MAX_TIME aggregate, serialized through TO_TIMESTAMP/TO_CHAR as exact epoch-nanosecond text. Total count is an unfiltered COUNT(*) returned as text. A partial statistics failure does not block policy operations. The rate describes currently stored data over its period, not the current reader rate; empty/missing/invalid or less-than-one-second spans have no rate. Reads occur on opening, explicit modal Refresh and after policy operations; separate queries are not an atomic snapshot and engine statistics may update asynchronously. This extends API/UI read information only; collection, deletion, input defaults and disk protection are unchanged. Actual validation is recorded in the table-statistics work task.

CCR-115 inline display amendment (2026-12-10, user approval: “일단 바꿔봐 보고 결정하자.”): When a policy is assigned, the green status text beside Retention now displays its periods directly (e.g. `3 Hours @ 1 Hour`) in place of the word Applied. The existing period tooltip may remain as a duplicate; the information is visible without hovering. Flex wrapping and normal text wrapping support narrow layouts. Not applied / Unavailable / Table missing and status-query timing are unchanged. This supersedes the earlier Applied-label/tooltip-only presentation, with no API, policy or collection change.

CCR-115 UI amendment (2026-12-10, user-requested and approved): LS Retention entry controls show the table assignment as Applied / Not applied; Applied includes a period tooltip such as `3 Hours @ 1 Hour`. Unknown/error/missing-table states are distinct from Not applied. This describes policy assignment, including an engine WAITING state, rather than a deletion currently running. Read-only status is fetched on entry, explicit Monitoring refresh, relevant resource changes and Retention-dialog close; it is not added to the 5-second automatic Monitoring loop. This extends the earlier dialog-only read scope using the existing GET endpoint, without new Job/settings fields. Separate minus/plus buttons are removed at the user's request; native number inputs retain min=1, step=1, bounded max and unit selectors. Earlier custom-stepper wording is superseded. No collection or policy-write semantics change.

## CCR-115 — LS table Retention management (approved 2026-12-10)

- Before: this package did not provide table Retention management. After: one shared dialog in Database settings, Monitoring and disk-stop alerts reads, adds or disables the current table policy. The user approved this workflow separately from disk protection.
- The database is authoritative. A saved profile and existing TAG table are required. There is no automatic policy or input default. Retention changes are allowed while collecting; the existing all-Jobs-stopped restriction on Database connection/table editing remains.
- Add creates a unique `DBUS_RET_[A-Z0-9]{16}` policy and attaches it. Delete detaches it and removes its object only when the name follows that convention and no table uses it. External and shared policy objects are preserved. Modification is delete then add.
- The shared GET/POST/DELETE `/db/table/retention` API checks table identity and expected assignment, serializes package mutations per target, returns freshly read state and reports partial cleanup. Separate DDL statements are not a transaction; external SQL changes and lost responses require reloading.
- UI entry points, blank period inputs, mouse controls, confirmation and recovery guidance are defined in CCR-115 of FE_DESIGN.md; API fields, errors and SQL handling are in CCR-115 of BE_DESIGN.md. See [Retention management](../RETENTION.md) for operation.
- This adds management only: it does not change the Collector read/write/Timer/Queue implementation, add Retention metadata to periodic Monitoring queries, force-delete files or automatically restart collection. Actual 8.5.14 JSH preflight confirmed policy ADD/DROP/re-ADD with an open Appender. Runtime validation and bounded test observations are recorded separately from the contract.

CCR-114 OFF 표시 변경 (2026-12-09 사용자 명시 요청·승인): 보호 설정 enabled=false이면 Monitoring의 디스크 용량 표시 전체를 숨긴다. 기존 OFF의 세 값 dash 표시는 이 규칙으로 대체한다. 보호 ON에서 측정 불가/stale인 경우의 dash와 색상·모달은 유지하며 BE 측정·설정·공개 API는 변경하지 않는다.

CCR-114 화면 간소화 변경 (2026-12-09 사용자 명시 요청·승인): 이전 공통 저장소 전용 카드의 용량/사용률/한도/보호 상태/측정 시각 표시를 대체한다. Monitoring 상단 CALLS CONFIGURED 카드 아래 File System Total/Used/Available 세 값만 작은 글씨로 표시하며 보호 상태와 한도 등은 상시 표시하지 않는다. 실제 측정이 없거나 stale이면 세 값은 dash로 표시한다. Available만 현재 선택 모드의 사용량이 설정 한도90% 이상일 때 warning,100% 이상일 때 error 색을 사용한다(표시 기준이며 보호 한도는 바꾸지 않는다). 보호 중단과 보호로 인한 Start 거부는 기존 Modal로 실제 이유·삭제/Retention·점진 회수·수동 재시작 안내를 표시한다. 동일 중단의 polling 중복 모달은 억제하고 Side 요청의 오류는 Main 모달에 전달한다. 내부 정책·측정·OFF 동작·공개 API 필드는 변경하지 않는다. 상세 진행은 docs/work/tasks/20261209-disk-compact-ui.md를 따른다.

CCR-114 저장소 기준 변경 (2026-12-09 사용자 명시 승인: “이 기준으로 수정하자.”): 이전 수동 dataPath는 제거한다. 기본 Database 프로필의 공식 `V$PROPERTY`에서 `DBS_PATH`를 조회하여 상위 DB 폴더를 결정한다(dbs/trc/conf는 같은 상위라는 사용자 환경 원칙). %는 그 폴더가 위치한 파일시스템의 `capacity/available`을 OS에서 직접 측정하며, Byte는 DB 폴더의 할당 블록 점유량이다. 패키지 폴더를 별도 계수하거나 보호하지 않는다. 같은 파일시스템의 패키지는 % 사용률에 포함되고 다른 파일시스템은 제외한다. Blackbox 보호는 별도다. OFF에서는 DB 경로 조회·용량 측정이 모두 없다. 조회/경로/측정 실패 시 기존 503 차단·수집 중단·queue drain 계약을 유지한다. 공개 수치·오류 필드와 수동 재시작 원칙은 유지한다. 이유는 수동 경로 오류를 없애고 최종 보호 대상을 DB 저장소로 일치시키기 위함이다. 기본/상대 --data 및 경로·갱신 지연 조사 근거는 docs/work/tasks/20261209-disk-auto-path.md와 관련 조사 문서를 따른다. 실제 LS 실행 지원은 Linux/amd64이며, DB와 collector가 같은 경로를 보는 배치가 필요하다. 구현 및 검증 상태는 작업 문서에서 관리한다.

CCR-114 DELETE 복구 안내 보완(2026-12-09 사용자 요청·승인): SQL DELETE 성공/건수 감소와 실제 디스크 공간 회수는 별개이며, 물리 회수는 점진적일 수 있다. 현재 측정 사용량이 한도 미만일 때 수동 Start한다. 기존 보호 정책·공개 필드는 변경하지 않고 경고·운영 안내를 보강하며 실제 FE·BE/DELETE 흐름으로 검증한다. 시험 중 회수 지연과 고정 DB 파일 기준 용량을 별도로 기록한다.

## CCR-114 — LS 디스크 용량 보호 (2026-12-09 승인)

2026-12-09 사용자 추가 요청: Byte 한도는 기존 양의 정수 외에 `"512M"`, `"2G"`처럼 K/M/G 단위 문자열도 허용한다. K/M/G는 1024의 1/2/3승이며 대소문자를 구분하지 않는다. 수량은 정수로 제한하고 변환 후 기존 safe integer 상한을 유지한다. 내부 settings 파일 표기는 보존하며 native 정책·공개 Monitoring에는 정수 Byte를 전달한다. %는 기존 숫자만 허용한다. 변경 이유는 내부 설정 파일의 가독성과 편의이며 측정·중단 정책 및 공개 API 수치 단위는 바뀌지 않는다.

복구 보완: 유효한 이전 runtime checkpoint의 보호 중단 사유를 초기 checkpoint 교체 전에 읽어 보존하며, active-state 저장 실패로 남은 항목도 자동 restore에서 제외한다. 상태 저장 실패는 로그와 재시도로 처리하며, 기록이 손상되거나 모든 저장이 실패한 상황까지 지속성을 보장하는 것은 아니다.

JSH 검증 보완: OS 명령의 exit 20은 보존되지만 중첩 JSH 제어 스크립트 경유 시 1로 반환되는 호출 경계를 확인했다. Start/Reload에는 wx로 확보한 요청별 0600 응답 파일과 requestId 검증을 사용한다. 정상·실패 모두 finally에서 제거하고 누락·다른 요청의 응답을 성공으로 처리하지 않는다. native 20/21 exit는 유지하지만 JSH는 typed 응답으로 오류를 전달한다. Stop 및 log/skip control은 응답 파일 생성 없이 기존 경로를 유지한다. 공개 성공·실패 의미는 같다. Job status의 `job.diskStopReason`은 마지막 보호 중단 이유다.

- 이전: 저장소 용량 측정, 한도에 따른 Start 거부·수집 중단 및 Monitoring 표시가 없었다.
- 변경: 내부 `ls.diskProtection`의 enabled/mode/limit/checkIntervalMs를 서비스 재시작 시 적용한다. 기본 OFF이며 OFF에서는 측정 자체가 없다. bytes/percent 중 하나를 사용하고 실제 DB 폴더는 위 승인대로 공식 DBS_PATH에서 결정한다. 주기는 기본 5초, 허용 1초~1시간이다. Byte는 폴더 할당 블록, %는 파일시스템의 가용 공간을 제외한 사용률이다. 한도 이상 또는 측정 불가이면 모든 reader를 중단하고 기존 queue를 drain·flush한다. 자동 재개하지 않으며 Start도 새로 확인한다. 강제 삭제·Retention 변경은 하지 않는다.
- 공개 영향: LS Job status에 공통 `diskProtection`을 추가한다. 한도 초과는 HTTP 409 `DISK_LIMIT_REACHED`, 측정 실패는 HTTP 503 `DISK_MEASUREMENT_FAILED`로 이유를 전달한다. Monitoring은 읽기 전용이고 OFF·정지·오래된 측정을 구분한다. Settings API에 설정·실제 경로를 노출하거나 설정 편집을 추가하지 않는다. native control exit 20/21은 JSH 내부 오류 전달용이다.
- 이유·근거·위험: 이슈 #35와 사용자 합의에 따라 디스크 full로 인한 Neo 중단을 예방한다. 샘플링·잔여 쓰기·비동기 삭제 때문에 하드 쿼터나 full 완전 방지는 보장하지 않는다. Byte 순회 비용, 경로·권한·파일 삭제 경합, 복수 Job 중단·복구를 검증하고 작업 문서에 결과를 구분해 기록한다.
- 승인: 사용자가 내부 설정, OFF 시 측정 중단, 수집 정지·수동 재개, Monitoring 표시, 강제 삭제 제외를 확정했다. 기본 OFF·명시적 경로·측정 실패 차단을 포함한 계획 제시 뒤 "그럼 실제 수정 작업 시작하자."로 착수를 승인했다. generic·Blackbox는 제외한다. 운영 기준은 `docs/DISK_PROTECTION.md`를 따른다. 승인 기록은 구현·시험 완료 선언이 아니다.

2026-11-05 승인 전환 **CCR-107**: LS의 실제 수집·저장 daemon을 Go/CGO에서
독립 C++로 전환한다. 사용자 승인: “C++로 결정하자”, 기존 기능 검증 및 메모리
누수 장기시험 요청. 이전 계약의 언어·goroutine 설명은 C++ native thread로
대체하되 공개 API, Job/설정 schema, Unix socket 명령, 상태/오류/UTC 시간,
Start/Stop·복구·drain·로그·두 Timer·FIFO/nice 정책은 유지한다. JSH와 FE의
소유권은 변하지 않는다. go-collector*.json의 파일명과 실행파일 CLI는 기존
설치와의 호환을 위해 유지한다. gomaxprocs는 보관한 Go backend에만 적용되는
기존 내부 값이며 C++는 이를 받아도 사용하지 않고 시작 로그에 해당 사실을
표시한다. C++ 소스/빌드는 collector-cpp/에 두고 이전 Go 소스는 보존한다.
LS 완료 산출물은 기존 cgi-bin/bin/neo-dbus-collector 위치에 준비한다.
Generic은 이번 전환 범위에서 제외한다. 성능 probe 결과를 전체 기능 검증
완료로 취급하지 않으며 제품 통합 후 회귀 및 최소24시간 메모리 관찰을 수행한다.

2026-11-18 승인 보완 **CCR-111**: LS C++ Collector의 `conditional` 적용 환경을
Docker에서 Docker 또는 Podman으로 확장한다. 제한된 cgroup cpuset 확인과
FIFO/nice 적용·읽기 검증, 권한 실패 시 일반 실행, 서비스 재시작 정책은 유지한다.
세부 근거와 승인 기록은 1.1의 CCR-111을 따른다.

## 1. 결정 요약과 우선순위

이 문서는 `neo-pkg-dbus` 구현의 단일 기능 기준이다. 기능이 `FE_DESIGN.md` 또는 `BE_DESIGN.md`와 다르게 읽히면 이 문서의 결정이 우선한다. 시각 규칙은 저장소 루트 `DESIGN.md`가 우선하며 이 문서는 화면의 기능과 상태만 정한다.

Database default track (approved 2026-08-11): `settings.json` stores one default Database Server. Each server can store a default Table, Value Column, and optional String Value Column. A new Job copies only those Database values; it does not receive a default DBus Interface, Method, output parser, or tag rule.

1. Side/Main jobs 패키지만 구현한다.
2. 최소 Neo는 `8.5.8`, 모든 새 JSON schemaVersion은 `1`이다. 단일 개발 브랜치에서 `generic` 또는 `ls` target을 선택해 같은 이름의 `neo-pkg-dbus` 완성 package를 루트에 만든다. 두 target은 하나의 version과 설치 위치를 공유하며 동시에 설치하지 않는다. 인자 없는 `npm run build`는 항상 generic이다. generic build는 `provider:null`이고 기존 DBus Interface/Method/Job 관리 기능을 모두 제공한다. Provider build는 검증된 읽기 전용 Provider Profile이 명시한 화면 표시와 새 Job 초기값만 바꾼다.
3. generic은 Job별 `_dbu_<jobName>` service를 유지한다. LS는 package 단위 Go daemon service `_dbu_collector` 하나를 사용하고, Job Start/Stop은 daemon의 논리 Job control로 처리한다.
4. 실행 중 Job은 Edit, Delete, Backend update를 할 수 없다. stop-save-start 갱신은 금지다.
5. DBus와 브라우저 API 요청에 요청 timeout을 만들지 않는다.
6. installed, running, Controller 원본 상태는 서로 다른 값으로 전송한다. `config-only`는 외부 service 삭제를 진단하는 복구 상태로만 남긴다.
7. API envelope는 성공 `{ok,data}`, 실패 `{ok:false,code,reason,details}`다.
8. 여러 관리자의 장기 화면 잠금은 제공하지 않는다. 대신 같은 Job의 POST create/start/stop, PUT update, DELETE와 package stop/uninstall을 하나의 mutation operation으로 직렬화한다. Backend는 상태 조회부터 Controller side effect와 설정 파일 변경 완료까지 Job별 `operation lock`을 유지하고, 다른 mutation이 lock을 보유하면 HTTP 409 `JOB_CONFLICT`를 반환한다. GET/list/status/last-run/validate와 DataViewer/Log 조회는 mutation lock을 잡지 않는다. Job GET 응답의 정수 `revision`은 호환을 위한 정보이며, Backend는 lock 안에서 다시 읽은 server revision을 기준으로 저장한다.
### 1.1 구현 중 확정한 계약 보완 기록

아래 항목은 구현·검토 중 발견해 **현재 계약으로 확정한 변경**이다. 각 항목은 이전 약속, 새 약속, 바꾼 이유와 확인 근거를 함께 남긴다. 앞으로 계약을 바꿀 때도 이 형식으로 승인 상태와 근거를 기록한다.

| ID | 이전 계약 | 확정한 새 계약 | 이유와 확인 근거 | 승인 상태 |
|---|---|---|---|---|
| CCR-001 | 장기 화면 잠금이 없다는 원칙만 있었고, 같은 Job의 Start·수정·삭제 요청이 겹칠 때의 순서가 충분히 정해지지 않았다. | 장기 화면 잠금은 계속 제공하지 않는다. 대신 짧은 서버 `operation lock`과 `revision`으로 같은 Job의 mutation을 직렬화하고, 충돌은 `409 JOB_CONFLICT`로 돌려준다. | 요청이 겹치면 Controller side effect와 설정 저장의 순서가 뒤섞일 수 있었다. 사용자는 최신 설정을 다시 읽어 다시 수정한다. 자세한 순서는 3.1이다. | 기존 확정 |
| CCR-040 | Job 생성은 config-only를 만들고 사용자가 별도 Install을 눌러야 했다. Start/Stop 뒤 Side와 Main 상세는 서로 다른 최신 상태를 보일 수 있었고, 목록이 있는 Refresh도 Loading jobs 문구를 보였다. | POST /job은 config 저장과 Controller install을 한 operation으로 수행해 `installed` / `stopped`를 반환한다. `POST /job/install`과 화면 Install control은 제거한다. 외부 service 삭제로 config-only가 되면 Start가 자동 설치 후 시작한다. Start/Stop은 현재 Job 행을 즉시 응답으로 갱신하고 반대 화면은 BroadcastChannel 신호 뒤 상세를 다시 읽는다. 목록이 있으면 Refresh 중 Loading jobs 문구를 보이지 않는다. | 사용자는 Job을 만들고 곧바로 Start/Stop만 하면 된다. Controller 등록은 내부 준비 단계이므로 별도 화면 행동이 될 이유가 없다. | 승인됨 — 사용자 “그래 그 방식이 맞지.” |
| CCR-060 | 모든 target에서 Job마다 JSH collector service를 실행하고, cycle 완료 뒤 interval을 더해 다음 작업을 예약했다. | LS는 linux/amd64 Go daemon `_dbu_collector` 하나만 service로 실행한다. Job마다 reader goroutine을 두고, PLC 로컬 Unix epoch의 `00:00:00` 기준 fixed-rate tick으로 실행한다. interval은 LS에서 1ms 이상 정수이며 겹친 tick과 queue-full batch는 항상 skip한다. reader들은 하나의 bounded queue에 넣고 native appender를 소유한 writer goroutine 하나만 저장한다. Generic은 이번 범위에서 기존 JSH service와 1000ms 최솟값을 유지한다. | Go PLC 실증에서 정상 Go read/parse/append 경로가 약 4ms였고 JSH보다 충분히 빨랐다. 동시에 `dbus.SystemBus()` shared connection을 cycle마다 닫으면 다중 Job socket이 끊기는 결함을 발견해 Job별 persistent dedicated connection으로 수정·재검증했다. | 승인됨 — 2026-08-31 사용자: LS 우선 Go reader/writer, single writer/shared queue, always skip, 00:00:00 기준, Generic은 LS 후 별도 branch |
| CCR-061 | 통합 build 정책은 Git에 generic 완성 산출물만 commit한다고 정했다. | 현재 LS 납품 branch/release는 GitHub clone 또는 ZIP으로 즉시 설치할 수 있도록 `npm run build -- --target=ls` 결과, provider asset과 `cgi-bin/bin/neo-dbus-collector`를 commit한다. Go의 `collector-go/dist/`는 build 중간 산출물로 제외한다. Generic은 LS merge 뒤 별도 branch에서 만들고 검증한다. | PLC에는 Go compiler를 전제할 수 없으며, 다운로드 후 즉시 설치하려면 LS binary가 repository delivery artifact에 있어야 한다. ZIP의 실행 bit 손실은 install/runtime의 `chmod 0755` 보정으로 막는다. | 승인됨 — 2026-09-01 사용자: “LS배포용으로 빌드 결과가 commit되도록… clone 받으면 바로 사용가능” |
| CCR-062 | package lifecycle이 generic의 Job별 service 방식에 맞춰 기존 실행 Job을 각각 start/stop했고, LS daemon 재시작 뒤 logical Job의 started/stopped 상태를 복구할 저장 경계가 없었다. | LS package `install`은 `_dbu_collector` 하나를 자동 등록한다. package `start`/`stop`/`uninstall`은 각각 daemon 하나의 start/stop/unregister만 수행한다. logical Job Start/Stop은 `go-collector-active-jobs.json`의 active set과 Unix socket control을 함께 갱신하고, daemon 시작은 이 set을 복구한다. Job 삭제는 active set에서만 제거하며 마지막 Job이어도 daemon service는 유지한다. | package script는 package lifecycle이고 CGI Job action은 logical Job lifecycle이다. daemon 단위 service와 Job 단위 실행 의도를 분리해야 package restart와 service crash 뒤 stopped Job을 되살리지 않는다. | 승인됨 — 2026-09-01 사용자: package script/service와 Job lifecycle 분리, daemon install 자동 등록, started/stopped Job 구분 요구 |
| CCR-002 | 실행 중 참조만 막는 규칙이어서, Interface/Method 저장과 Job의 Interface 검증이 동시에 일어날 때의 경계가 분명하지 않았다. | Interface mutation fence, Job의 Interface reader, 정렬된 Job lock 순서로 참조를 다시 확인한다. | Job이 오래된 Interface/Method를 보고 시작하거나, 참조 중인 Method가 바뀌는 경합을 막기 위해서다. 자세한 순서는 3.1이다. | CCR-009로 용어·대상 갱신 |
| CCR-003 | DataViewer가 `NAME`, `TIME`이라는 열 이름을 기본으로 가정할 수 있었다. | TAG metadata FLAG의 유일한 primary key와 basetime 열을 찾아 쓴다. 역할 열이 없거나 둘 이상이면 실패한다. | 정상 TAG table도 실제 열 이름이 다를 수 있다. 잘못된 열을 조용히 읽는 것보다 안전하게 오류를 내는 편이 맞다. | 기존 확정 |
| CCR-004 | 페이지를 넘겨도 행이 중복·누락되지 않는다고만 읽힐 수 있었다. | 당시에는 한 응답 안에서 basetime과 내부 `_RID` 정렬로 중복·누락을 막고, pagination은 snapshot이 아니라고 정했다. 이 `_RID` 규칙은 **CCR-021로 대체**됐다. | 계속 수집되는 table에서는 offset 기준 행이 밀리는 것이 정상이다. 사용자가 이를 알맞은 동작으로 승인했으며, 고정 분석은 `to` 시간으로 범위를 고정한다. | 기존 확정 — `_RID` 부분은 CCR-021로 대체 |
| CCR-005 | Job/Interface ID 길이와 lock 파일 키의 상한이 충분히 정해지지 않았다. | Job name과 Interface ID는 최대 100자이며, Interface reader lock에는 raw ID 대신 고정 64자 SHA-256 key를 쓴다. | 검증 전의 긴 입력도 경로 이탈이나 파일 이름 길이 초과를 만들지 않게 한다. | CCR-009로 용어·대상 갱신 |
| CCR-006 | DataViewer의 기본 시간대와 IANA 지역 시간대 지원 범위가 확정되지 않았다. | DB 저장값과 CGI API 범위는 UTC(`Z`)를 유지한다. 화면은 UTC·LOCAL·IANA timezone 선택으로 **표시만** 바꾼다. CGI timezone query는 받지 않는다. | 수집 데이터의 기준은 UTC로 고정하면서도, 원본 OPC UA DataViewer처럼 사용자가 읽는 시간대는 고를 수 있어야 한다. 이 변경은 CCR-052의 원본 전체 이식 승인에 따른다. | CCR-052로 대체됨 |
| CCR-007 | Side의 New Profile/New DB Server는 `{type:"navigate",path}`로 Main route를 바꾸고 생성 화면을 열었다. | Side는 `{type:"open-create-modal",target:"dbus-interface"|"db-server"}`를 BroadcastChannel로 보낸다. `db-server`는 `Database Servers` 목록 모달을 열고, 목록 안의 `Add Server`와 Edit가 각각 입력 모달을 연다. Main과 통합 화면은 현재 route를 유지한다. 기존 `select-job`, `new-job`, `navigate`, `refresh` 메시지는 그대로 유지한다. | 이 패키지는 Single Page App이며 Side의 생성 동작이 현재 상세 화면을 바꾸면 안 된다. DBus Interface와 Database Server 관리를 참고 패키지와 같은 목록→입력 모달 흐름으로 통일한다. CCR-009로 New Profile의 대상은 DBus Interface로 바뀌었다. | 승인됨 — 사용자 요청과 CCR-009 |
| CCR-008 | Main의 `/` 경로는 Job이 하나라도 있으면 첫 Job 상세로 자동 이동했고, Job 생성·수정 화면에는 텍스트 Cancel만 있었다. 생성 모달의 배경은 불투명해서 뒤 화면을 볼 수 없었다. | Main의 `/` 경로는 자동 선택하지 않고 제목·상단 메뉴·카드 없이 중앙 안내만 보인다. Job이 없으면 `inbox`, `No jobs yet`, `Click "New" to get started`를, Job이 있으면 `inbox`, `Select a job from the sidebar`를 보인다. Job 생성·수정 화면에는 이전 화면으로 돌아가는 32px Back 화살표를 둔다. 생성 모달 배경은 검정 50% overlay로 뒤 화면을 보이게 하면서도 어둡게 구분한다. | 참고 화면의 빈 상태와 모달 overlay 구조, Side에서 Job을 고르는 흐름을 명확히 맞추고, 처음 열거나 새 Job 화면에서 안전하게 돌아갈 길을 제공하며, 모달을 열어도 현재 화면의 맥락을 보존하기 위해서다. 사용자가 직접 요청했다. API·Backend에는 영향이 없다. | 승인됨 — 사용자 “현재 모달이 나올때, 뒷배경이 가려지고 있어… Select a job from the sidebar…”, “메인 첫 진입시 위에 쓸데 없는 메뉴, 타이틀 다 지워.”, “주소 다시 참고해서 메인 화면 제대로 변경해”, “스타일 정확히 따라해” |
| CCR-009 | Profile이 Bus Type, Destination, Object Path, Interface와 Method를 한데 묶었다. Job도 Profile 하나와 공통 DBus 주소만 고를 수 있었다. | Profile 계약을 삭제하고 DBus Interface → DBus Method → Job Method Call로 나눈다. Job의 각 Call이 `interfaceId`와 `methodId`를 가리키므로 서로 다른 Interface의 Method를 한 Job에서 순서대로 호출할 수 있다. | Profile은 사용자가 왜 만들어야 하는지 알기 어려웠고, DBus의 실제 책임 경계인 Interface와 맞지 않았다. Introspection으로 Interface·Method·파라미터를 읽고, 실패 시 직접 입력할 수 있게 하려는 목적이다. 이 기능은 신규 개발이므로 Profile API·파일·Job 필드는 변환하거나 호환하지 않는다. 상세 설계 기록은 `docs/superpowers/specs/2026-08-05-dbus-interface-method-design.md`를 따른다. | 승인됨 — 사용자 “프로필도 사용자가 추가는 할 수 있게… 다시 설계”, “1번으로 상세 설계”, “신규 개발이라 변환 안해도돼” |
| CCR-010 | LS PLC 기본 Interface는 모든 빌드에 고정 포함되는 것으로 읽혔다. | `frontend`에서 `npm run build:root`는 기본 Interface 없이 빌드하고, `npm run build:root -- --with-ls-interface`만 `cgi-bin/interfaces.d/ls-plc-device.json`을 포함한다. | LS 장비가 없는 사용자는 불필요한 기본 자산 없이 빈 목록에서 Discover 또는 직접 입력으로 시작해야 한다. 이 선택은 빌드 산출물만 바꾸며 사용자 Interface·Method·Job은 바꾸지 않는다. | 승인됨 — 사용자 “빌드 명령이 맞는거 같다”, “맞아” |
| CCR-011 | DataViewer 정렬 설명의 `TIME` 표현이 실제 열 이름을 고정하는 것처럼 읽힐 수 있었다. | 모든 DataViewer 정렬·조회 설명은 metadata FLAG로 찾은 **basetime 열**을 뜻한다. `TIME`과 `NAME`은 기본 열 이름이 아니다. | DB 계약은 실제 primary key와 basetime 열 이름을 metadata에서 찾도록 이미 정한다. 고정 이름 표현은 이 약속과 충돌한다. | 승인됨 — 사용자 “리뷰대로 계약 문서 수정” |
| CCR-012 | `/db/server`, `/db/table/*`, `/log/*`의 표는 목적만 설명했고 요청·응답의 필수 공통 필드를 정하지 않았다. | 이 API들은 각 endpoint의 필수 식별 query/body, 선택 query, 성공 data의 최상위 구조를 **4.1 API 세부 형식**으로 공개한다. | FE와 Backend가 서로 다른 query 이름 또는 pagination 응답을 추측하지 않게 한다. | 승인됨 — 사용자 “리뷰대로 계약 문서 수정” |
| CCR-013 | package stop/uninstall의 fence와 `PACKAGE_LIFECYCLE_FAILED`는 정했지만, CGI API인지 package lifecycle script인지 구분하지 않았다. | package stop/uninstall은 CGI API가 아니라 package lifecycle script의 동작이다. 실패하면 script는 `PACKAGE_LIFECYCLE_FAILED`와 `details.errors[]`를 표준 오류 envelope로 stdout에 쓰고 non-zero로 끝난다. | 호출 주체와 오류를 받는 방법을 분명히 해 CGI API 표와 혼동하지 않게 한다. | 승인됨 — 사용자 “리뷰대로 계약 문서 수정” |
| CCR-014 | Frontend 문서에 Backend lock 파일·stale 회수·회귀 테스트 상세가 중복돼 기준이 나뉠 수 있었다. | lock 알고리즘과 회귀 테스트의 유일한 기준은 이 SDD와 `BE_DESIGN.md`다. `FE_DESIGN.md`에는 사용자가 보는 `JOB_CONFLICT` 처리만 둔다. 또한 공개 오류 코드 목록은 이 문서에 적힌 코드를 모두 포함한다. | FE는 서버 lock을 직접 구현하지 않으므로 중복을 줄이고, 외부 호출자가 오류 처리를 추측하지 않게 한다. | 승인됨 — 사용자 “리뷰대로 계약 문서 수정” |
| CCR-015 | DataViewer가 현재 Job의 Tag만 허용하지만 요청에 Job 식별자가 없었다. | `/db/table/tags`, `/db/table/data`, `/db/table/stat`, `/db/table/chart`는 `job` query를 필수로 받는다. Backend는 Job의 DB server/table/column mapping만 대조하고, 같은 Table의 실제 Tag는 현재 Job이 만들지 않았어도 허용한다. | Job은 데이터 원본과 접근 권한을 고르는 기준이다. 전체 Table 탐색은 원본 OPC UA DataViewer의 동작이며 CCR-052 승인으로 기존 Tag 제한을 바꾼다. | CCR-052로 대체됨 |
| CCR-016 | DBus Interface/Method 변경의 POST·PUT·DELETE lock 순서가 SDD와 BE에서 다르게 읽혔다. | 세 요청 모두 Interface mutation fence → Interface reader 확인 → 참조 Job 이름순 lock → 참조 재조회 → 검증·저장/삭제 순서를 사용한다. 참조가 남으면 PUT/DELETE는 `DBUS_INTERFACE_IN_USE` 또는 `DBUS_METHOD_IN_USE`로 거부한다. | Job create/update/start와 Interface 변경이 겹쳐도 side effect 순서가 갈리지 않게 한다. | 승인됨 — 사용자 “SDD에 POST·PUT·DELETE별 lock 순서를 표로 확정하고 BE가 그대로 따르게” |
| CCR-017 | FE 앞부분이 LS Interface를 기본 제공한다고 단정해 선택 빌드 조건과 충돌했다. | FE도 `--with-ls-interface` 빌드에서만 LS PLC Interface와 Method를 기본 제공한다고 명시한다. | SDD·BE와 같은 지원 범위를 보여 준다. | 승인됨 — 사용자 “SDD/BE의 --with-ls-interface처럼 fe 수정” |
| CCR-018 | Job 상세 성공 응답의 상태 필수가 예시와 상태 모델에 나뉘어 있었다. | GET/POST/PUT Job 상세 성공 data는 `name`, `config`, `revision`, `configState`, `executionState`, `statusKnown`, `controllerState`, `controllerDetail`을 항상 포함한다. nullable 값은 명시된 `null`만 허용한다. | FE가 UNKNOWN 상태를 추측 없이 처리할 수 있게 한다. | 승인됨 — 사용자 “상세 응답의 완전한 구조를 SDD 한 곳에 정의” |
| CCR-019 | `POST /job/validate`의 warning 구조와 성공 응답 관계가 없었다. | 유효한 draft는 HTTP 200 `{ "ok": true, "data": { "valid": true, "warnings": [{ "code": "...", "reason": "...", "path": "...", "details": {} }] } }`를 반환한다. `path`는 draft 안의 문제 위치를 가리키는 JSON Pointer다. warning은 저장 차단 오류가 아니며 `TAG_NAME_USED_BY_ANOTHER_JOB`는 공개 warning code다. | FE와 외부 호출자가 경고 위치와 이유를 안정적으로 표시하게 한다. | 승인됨 — 사용자 “warnings[] 구조 생성” |
| CCR-020 | DB Server 수정 때 비밀번호 누락 의미와 TAG table 생성 입력이 모호했다. | DB Server 생성·수정은 모두 `name`, `host`, `port`, `user`, `password`를 필수로 받는다. TAG table 생성은 server/table/valueColumn/선택 stringValueColumn만 받고, `stringValueColumn`은 생략하거나 `null`로 보낼 수 있으며 Backend가 key·time 열과 자료형을 정한다. | 비밀번호 유지·삭제를 추측하지 않고, 사용자가 DB 형식 세부를 고르지 않아도 되게 한다. | 승인됨 — 사용자 “비밀번호는 서버쪽 수정할때마다 항상 입력을 받아야하는 필수인 값이야”, “1” |
| CCR-021 | DataViewer Grid는 basetime 뒤에 내부 `_RID`를 정렬하고, 같은 basetime 행도 페이지에서 빠지거나 겹치지 않는다고 약속했다. | Grid는 metadata FLAG로 찾은 basetime 열만 정렬한다. `_RID`를 조회·정렬·응답에 쓰지 않는다. 같은 basetime 행의 상대 순서와 페이지 경계 안정성은 보장하지 않는다. | 실제 Neo `v8.5.7-snapshot` TAG 가상 테이블에서 `SELECT _RID`와 `SELECT ID`가 모두 `Column name ... not found`로 실패했다. 공식 문서는 `_RID`의 존재를 보이지만 TAG 데이터 조회 지원 문법을 확정하지 않는다. | 승인됨 — 사용자 “그러면 빼자” |
| CCR-052 | DataViewer는 현재 Job 설정 안의 Tag만 트리·조회 대상으로 삼고, UTC 고정 Grid/간단 Chart만 제공했다. | `neo-pkg-opcua-client` DataViewer의 태그 탐색, 다중 선택, Raw Grid, 시간 범위·페이지·통계, Chart·분할 Chart·줌, 시간 형식·timezone 표시, Asset hierarchy, Derived Tag 표시와 Neo Web Tag Analyzer 연결을 공통 기능으로 이식한다. Job은 DB source를 고르는 기준으로만 쓰며, 같은 server/table의 실제 Tag는 모두 선택할 수 있다. 이 항목은 CCR-006의 화면 UTC 고정과 CCR-015의 현재 Job Tag 제한을 대체한다. | DBus 수집 계약은 DB source와 접근 검증을 지키되, DataViewer의 디자인·기능이 OPC UA 패키지에 비해 부족했다. 사용자가 원본 전체 이식과 계약 변경을 명시 승인했다. | 승인됨 — 사용자 “진짜 그냥 다 그대로 가져와 계약도 변경하고” |
| CCR-022 | `GET /dbus-interface?id=`의 `references[]`에는 참조 Job 이름과 Call ID만 있어, FE가 어느 Method가 실제로 참조됐는지 알 수 없었다. | Interface 상세 응답의 각 `references[]` 항목에 필수 `methodIds: string[]`를 둔다. 이는 해당 Interface에서 그 Job이 실제 참조하는 고유 Method ID 목록이다. 상세 응답의 전체 구조는 4.1에 단일 기준으로 정의한다. | 참조된 Method만 수정·삭제를 막고, 같은 Interface의 다른 Method는 관리할 수 있어야 한다. Backend의 참조 분석과 FE의 Method 버튼 차단이 같은 목록을 사용함을 단위 테스트로 확인했다. | 승인됨 — 사용자 “승인” |
| CCR-023 | Built-in DBus Interface의 Edit는 비활성이라 상세 내용을 열어 볼 수 없었다. 목록 행 선택도 상세 API를 요청하지 않았다. | Built-in의 Edit는 활성화하고 `GET /dbus-interface?id=`로 읽기 전용 상세를 연다. 제목은 `View DBus Interface`이며 Interface 입력, Discover, Save Interface, Method 추가·수정·삭제와 그 입력은 모두 비활성이다. Built-in Delete는 계속 비활성이다. 목록 행 선택은 계속 네트워크 요청을 하지 않는다. 공개 API 형식은 바꾸지 않는다. | 기본 제공 LS PLC Interface와 Method의 값을 확인할 수 있어야 하지만, 변경 요청은 절대 보내면 안 된다. 상세 GET은 이미 공개된 API를 사용하므로 API 계약을 넓히지 않는다. | 승인됨 — 사용자 Task 2 작업 지시 |
| CCR-024 | 목록에서 참조 상태를 보여 주고, 참조가 있으면 목록 단계에서 Edit/Delete를 막는 것으로 읽힐 수 있었다. Interface/Method 입력 오류는 공개 오류 코드 목록에 없었다. | 목록은 참조 상태를 표시하거나 목록 단계에서 참조 여부를 추측하지 않는다. 행 선택은 상세 요청을 보내지 않고, 사용자가 Edit 또는 Delete를 누를 때만 `GET /dbus-interface?id=`를 먼저 호출한다. 그 상세의 `references[]`로 안전하게 차단한다. Built-in View 상세는 모든 Method의 입력·출력과 참조 정보를 읽기 전용으로 표시한다. 유효한 다른 Method만 참조 중이면 새 Method 추가와 미참조 Method 변경은 허용하고, 참조된 Method만 막는다. `invalidConfig: true` 또는 review-required 상태 저장소를 읽거나 해석할 수 없는 경우는 안전하게 모든 Method 변경을 막는다. `DBUS_INTERFACE_INVALID`, `DBUS_METHOD_INVALID`을 공개 오류 코드로 추가한다. | 목록 API에는 참조 정보가 없고, 미리 요청하면 불필요한 상세 조회가 생긴다. 상세 조회 뒤의 최신 참조 정보만으로 막아야 한다. Method 단위 보호를 지키면서 다른 Method 관리를 가능하게 하고, 상태 파일 오류를 `false`로 숨기지 않기 위해서다. | 승인됨 — 사용자 “1~3 구현 보완 및 4는 목록에서는 참조 상태를 표시하지 않고, Edit/Delete를 누른 뒤 상세 조회에서만 차단, 5는 오류 목록에 추가. Minor도 수정” |
| CCR-025 | 상세 응답은 Method별 `reviewRequired: boolean`만 반환했다. 따라서 검토가 실제로 필요한 상태와 검토 상태 파일을 읽을 수 없는 상태를 화면이 구별할 수 없었다. | `GET /dbus-interface?id=`의 성공 `data` 최상위에 필수 `reviewRequiredState: "available"\|"unavailable"`을 둔다. 상태 파일이 없거나 정상적으로 읽히면 `available`, 읽기 또는 JSON 해석 오류면 `unavailable`이다. `unavailable`일 때에도 읽기 전용 상세는 반환하되 모든 Method의 `reviewRequired`는 `true`이며, FE는 새 Method·수정·삭제를 모두 막는다. | `reviewRequired: true`만으로는 실제 검토 대상과 상태 저장소 장애를 구분할 수 없어, 안전 차단의 이유를 사용자에게 정확히 알릴 수 없었다. Backend가 오류 시에도 읽기 전용 상세를 반환하는 구현과, 상태가 `unavailable`이면 모든 변경을 막는 화면 동작을 단위 테스트로 확인한다. 영향 범위는 상세 API 응답, Backend 상태 계산, FE의 Method 변경 차단이다. | 승인됨 — 사용자 “승인” |
| CCR-026 | `reviewRequiredState: "unavailable"`일 때 Interface 삭제와 Interface 속성 수정의 범위, 그리고 `/dbus-method` POST·PUT·DELETE 요청 wrapper 구조가 문서에 완전히 적혀 있지 않았다. | `unavailable`이면 Interface 삭제와 Method 추가·수정·삭제를 막는다. 다만 저장된 Method 배열과 요청 Method 배열이 완전히 같으면 Destination·Object Path 등 Interface 속성 수정은 허용한다. `/dbus-method`는 POST body `{interfaceId, method}`, PUT body `{interfaceId, methodId, method}`, DELETE query `interfaceId`, `methodId`만 허용한다. PUT은 바깥 `methodId`와 `method.id`가 모두 필수이고 같아야 하며, 모든 wrapper의 알 수 없는 필드는 `DBUS_METHOD_INVALID`으로 거부한다. | 상태 파일 오류에서 Method 정의를 잃거나 바꾸지 않으면서도 연결 정보는 바로 고칠 수 있어야 한다. 요청 형식을 명확히 해 FE·Backend가 ID 출처를 다르게 해석하거나 알 수 없는 값을 조용히 버리지 않게 한다. | 승인됨 — 사용자 “검토 상태가 unavailable일 때 … /dbus-method 요청 형식 … 문서 보완” |
| CCR-027 | Discover 뒤 `Save All` 한 번으로 발견한 모든 Interface와 Method를 일괄 저장했다. | Discover는 저장하지 않는다. 결과는 선택 목록으로 보이며 사용자가 한 Interface를 고르면 그 Method 목록을 현재 편집 폼에 반영한다. 저장은 footer의 단일 `Save Interface`만 쓴다. 새 Interface는 `POST`, 기존 Interface 재-Discover는 `PUT ?discover=true`으로 한 Interface만 저장한다. `{interfaces:[...]}` 배열 wrapper와 Save All·카드별 저장은 제공하지 않는다. | 원하지 않는 표준 Interface까지 함께 등록되는 일을 막고 저장 동작을 하나로 만든다. 영향 범위는 Discover 화면, Interface API, Backend 병합 규칙, 테스트다. | 승인됨 — 2026-08-06 사용자: “애초에 save all은 존재하지 않아야하는 기능”, “연결 정보 입력 → Discover → Interface select → 선택 Method 자동 반영 → 단일 Save Interface” |
| CCR-028 | Parameter `type`은 일부 앱 전용 별칭만 허용했고, Introspection XML을 자체 정규식으로 읽었다. 표준 복합 signature가 있으면 Discover 전체가 실패할 수 있었다. | DBus Type의 유일한 기준은 [DBUS_TYPE_SYSTEM.md](DBUS_TYPE_SYSTEM.md)다. Discover는 Neo DBus module의 검증된 `Connection.introspect()` 구조화 결과를 사용하고, signature는 DBus 규격 parser로 읽는다. 기본·복합 Type을 전체 지원하고 Discover·저장·화면·Job·Test Call이 같은 Type 표현을 사용한다. | 원격 `ls.plc`의 정상 Introspection 응답에는 `v`, `a{sv}`가 포함된다. 기존 구현은 이를 읽지 못해 `INTROSPECTION_UNSUPPORTED`로 전체 결과를 버렸다. | 승인됨 — 2026-08-06 사용자: “원본 타입을 그대로 쓸수 있도록 해야해”, “전부 지원해야지”, “dbus 표준 관련 계약들 별도 문서로 작성” |
| CCR-029 | Neo DBus module은 기본 Type만 문자열 ABI로 변환하며 복합 Type 호출을 받지 못한다. | 공개 API·저장·화면은 표준 Type과 원시 JSON 값만 사용한다. Neo 호출 바로 전 어댑터만 기본 Type을 문자열 ABI로 바꾸며, `array`, `dict-entry`, `struct`, `variant`, `unix-fd` 호출은 HTTP 409 `DBUS_ARGUMENT_UNSUPPORTED`으로 거부한다. | 원시 숫자만으로는 `q`와 일반 숫자를 구별할 수 없고, 지원하지 않는 복합 Type을 다른 값으로 바꾸면 DBus 계약이 깨진다. | 승인됨 — 2026-08-06 사용자: “패키지만 수정… Neo가 안받는게 정상으로 취급”, “새 오류 추가” |
| CCR-030 | Add DBus Interface 모달에 Interface 이름 입력이 항상 보여 Discover 선택 흐름과 직접 입력 흐름이 섞였다. | Discover 선택 목록에는 실제 발견 Interface 뒤 마지막 항목으로 `Direct input`을 둔다. 이 항목을 고를 때만 새 Interface의 Interface 이름 입력을 보인다. 실제 발견 Interface를 고르면 해당 Interface와 Method를 draft에 자동 반영한다. | 일반 사용자는 Object Path → Discover → Interface 선택만 하면 되고, Introspection을 쓸 수 없는 경우에도 같은 목록의 마지막 항목에서 수동 입력을 시작할 수 있다. | 승인됨 — 2026-08-06 사용자: “Discovered Interface 목록에 직접 입력을 추가해”, “직접 입력은 마지막 항목으로” |
| CCR-031 | Discover 선택 뒤에는 저장 반영 안내 문구만 보여 Method 내용을 확인할 수 없었고, 새 Interface의 사용자가 입력한 ID를 발견한 ID가 덮어썼다. | 안내 문구 대신 선택한 Interface의 Method와 입력·출력을 읽기 전용으로 표시한다. 새 Interface의 ID는 사용자가 이미 입력했다면 유지하고, 비어 있을 때만 발견한 Interface ID를 제안한다. 기존 Interface의 ID는 저장·Job 참조 키이므로 계속 읽기 전용이다. | 선택 전에 호출 구조를 검토할 수 있어야 하며, 사용자가 정한 저장 ID가 Discover 선택 때문에 바뀌면 안 된다. | 승인됨 — 2026-08-06 사용자: “선택한 인터페이스의 메소드 목록을 볼 수 있게”, “ID가 … 자동으로 변경되는 거 같은데” |
| CCR-032 | 새 Interface 생성 화면이 사용자가 내부 `id`를 입력하게 했고, 발견 결과가 그 값을 제안·변경할 수 있었다. | Interface 문서는 내부 `id`와 사용자가 입력하는 `name`을 함께 가진다. `POST /dbus-interface` body는 `name`을 필수로 받고 `id`를 받지 않는다. 서버는 생성 잠금 안에서 `name`의 slug(불가능하면 DBus Interface 이름의 slug)로 겹치지 않는 `id`를 만든다. PUT·GET·DELETE와 Job의 `interfaceId`는 이 내부 ID를 계속 쓴다. | 사용자가 보는 이름과 저장·Job 참조 키는 역할이 다르다. 이름 변경이 Job 연결을 끊지 않으며, 동시에 생성해도 파일 키가 겹치지 않는다. | 승인됨 — 2026-08-06 사용자: “id는 애초에 내부적으로 자동 생성하고 name을 사용자에게 입력 받도록” |
| CCR-033 | Discover 선택 상자가 미리 보이고 목록 아래에 Method 편집기가 남아 있어, 발견·직접 입력·Method 관리 흐름이 섞였다. | Discover 성공 뒤에만 Interface 선택 상자를 보인다. `Direct input`을 고를 때만 그 바로 아래에 Interface 입력을 보인다. Method는 별도 내부 스크롤 모달에서 관리한다. 자동 발견 Interface는 `origin: "discovered"`과 discovered Method만 가지며 Method를 직접 바꿀 수 없다. Direct input Interface는 `origin: "manual"`이고 manual Method만 추가·수정·삭제할 수 있다. Job이 참조하면 Interface의 `name`만 바꿀 수 있고 연결 정보·Discover·Method·삭제는 막는다. | 장비에서 읽은 호출 구조를 임의로 바꾸지 않고, Job이 사용하는 호출 기준을 보존한다. 많은 Method도 모달 안에서 확인한다. | 승인됨 — 2026-08-06 사용자: “메소드는 별도 모달로 관리”, “자동으로 가져오는 메소드는 수정 삭제를 하면 안되는거지”, “잡이 쓰는 인터페이스 자체는 수정 못하는게 맞을거 같아” |
| CCR-034 | Edit 화면이 `reviewRequiredState` 같은 상세 계산 필드를 PUT body에 포함했고, 생성·수정 모두 `Save Interface`라는 모호한 문구를 썼다. 자동 발견 Interface도 참조가 없어도 연결 정보와 Discover가 잠겨 있었다. | FE는 저장 요청에서 계산 필드를 제거한다. 새 Interface 버튼은 `Create Interface`, 기존 Interface 버튼은 `Update Interface`다. 참조 Job이 없으면 자동 발견 Interface도 연결 정보 수정과 Discover를 허용하되, discovered Method는 계속 읽기 전용이다. | API allow-list 오류를 없애고, 사용자가 생성과 수정을 구분할 수 있게 한다. 자동 발견은 Method 출처이지 Interface 연결 정보의 영구 잠금이 아니다. | 승인됨 — 2026-08-06 사용자: “우리 아무 잡에서 사용하지 않으면 수정할 수 있어야”, “save interface가 아닌 update? 이런 느낌이 맞아” |
| CCR-035 | Discover 결과의 변경 후보를 `reviewRequired` 상태 파일과 상세 응답으로 따로 관리했다. Job 참조가 있으면 Interface 변경 자체를 막는 현재 규칙과 겹쳤다. | `reviewRequired`, `reviewRequiredState`, `interface-review-required.json`, `DBUS_METHOD_REVIEW_REQUIRED`를 제거한다. Job이 하나라도 Interface를 참조하면 이름 외 Interface 변경, Discover, Method 변경, 삭제를 `DBUS_INTERFACE_IN_USE`로 거부한다. | 별도 검토 단계는 실제 변경 경로가 아니며, 참조 Job 보호가 더 단순하고 확실하다. 기존 상태 파일은 읽거나 쓰지 않는다. | 승인됨 — 2026-08-06 사용자: “우리의 계약은 잡이 사용하고 있으면 업데이트가 안된다고 고정했잖아”, “제거” |
| CCR-036 | Discover 뒤 선택 목록이 항상 비어 있고, Edit는 사용자가 다시 Discover를 눌러야 기존 Interface를 찾을 수 있었다. | Discover가 성공하면 FE는 정렬된 첫 Interface를 기본 선택한다. 사용자가 이미 선택한 Interface가 새 결과에도 있으면 그 선택을 유지한다. 참조 Job이 없는 discovered Interface의 Edit는 모달을 열 때 Discover를 자동 호출하고 저장된 `interface`와 같은 결과를 선택한다. manual Interface는 자동 Discover 뒤에도 `Direct input`과 기존 수동 값을 유지한다. 자동 Discover는 저장 요청을 만들지 않는다. | 새 등록의 다음 행동을 줄이고, 수정 시 현재 장비 구조를 바로 비교할 수 있게 한다. 수동으로 만든 Interface의 출처와 입력값은 바뀌지 않는다. | 승인됨 — 2026-08-06 사용자: “discover를 누르면 기본적으로 처음거를 선택”, “edit 들어오면 discover가 자동으로 호출되어서 … 기존 인터페이스가 선택” |
| CCR-037 | Job 생성·수정 화면에 Backend가 Job Name으로 계산하는 읽기 전용 `Service Name` 필드를 표시했다. | FE는 `Service Name`을 Job 생성·수정·상세·설치 결과 화면에 표시하지 않는다. Backend의 `_dbu_<jobName>` service 생성 규칙과 API·저장 형식은 바꾸지 않는다. | 사용자가 입력하거나 선택할 수 없는 내부 구현 이름은 화면 정보로 필요하지 않다. | 승인됨 — 2026-08-06 사용자: “상세 화면이나 설치 결과에도 안보여줘도 될 거 같아 필드 제거” |
| CCR-038 | DBus `string` 출력 안에 JSON 모양의 내용이 있으면, DBus Type 자체가 object/array인 것처럼 취급할 수 있었다. | 출력 선택의 기본 해석은 Introspection DBus Type 그대로다. `string` 출력만 사용자가 `parse as JSON`을 선택할 수 있으며, 그 뒤 JSON tree와 JSON Pointer로 내부 값을 고른다. array/dictionary는 해석 방식이 아니라 native 또는 JSON 해석 뒤 값의 형태다. | 실제 LS `GetDeviceData`는 `Return:string` 하나를 선언하고 body에 JSON 문자열 하나를 돌려준다. 바깥 body 배열은 반환 인자 목록이므로, 문자열 안의 JSON을 해석하려면 명시적 선택이 필요하다. 임시 상세는 `DBUS_OUTPUT_SELECTION_TEMP_CONTRACT.md`를 따른다. | 승인됨 — 2026-08-06 사용자: “그러면 임시 출력 선택 계약 변경” |
| CCR-039 | JSON 내부 값을 고르려면 Test Call 결과에서 만든 드롭다운을 반드시 사용했고, `Store`가 저장 방식과 자료형을 섞어 표현했다. | 출력 선택은 사용자 입력 RFC 6901 `selector`, `valueType` (`numeric`/`string`/`json`/`array`), array의 `elementType`으로 정한다. 단, native 기본 DBus 출력은 Type이 저장 자료형을 결정하므로 세 필드를 저장하지 않는다. Test Call은 작성 필수 단계가 아니며 원본 body만 돌려주는 호출 결과·진단 기능이다. selector·자료형·Tag 미리보기를 만들지 않는다. Backend는 선택 결과의 자료형과 Tag 수를 실행 시 검증한다. | 사용자는 실제 응답 샘플이 없어도 선택 규칙을 먼저 정의할 수 있어야 하며, 선택값을 숫자·문자열·JSON·배열 중 어떤 방식으로 저장할지 분명히 정해야 한다. 영향 범위는 임시 출력 선택 문서, Job validator/decoder, Job 폼이다. | 승인됨 — 2026-08-06 사용자: “사용자가 설렉터로 이렇게 파싱할거다를 표시”, “뉴메릭인지 문자열인지 배열인지 json인지”, “네이티브 스트링인데 왜 벨류타입이 들어가냐” |
| CCR-040 | Tag에 배열 순서와 같은 `outputIndex`를 중복 저장·검사했고, 문자열 행은 숫자 `VALUE`에 null을 넣었다. | Tag의 `outputIndex`를 저장·API·검증에서 제거한다. Tag 배열 순서가 값 연결 순서다. 문자열·JSON·복합 출력 행은 `VALUE`에 `0`, `STR_VALUE`에 원본 문자열 또는 JSON 문자열을 저장한다. | 중복 내부 번호가 정상 Tag 목록을 잘못 막는 오류를 만들었다. Neo TAG append는 필수 숫자 value column에 값을 요구할 수 있다. 문자열 행이 숫자 차트에서 0으로 보일 수 있다. | 승인됨 — 2026-08-06 사용자: “승인 및 str value만 넣을 때… value가 0으로 입력” |
| CCR-041 | Tag가 실제 저장값 연결과 무관한 `sourceAddress`, `calcOrder`, `outputIndex`까지 저장했고, 두 가지 계산 순서를 제공했다. | 새로 저장하는 Tag는 `name`, `bias`, `multiplier`만 가진다. 예전 세 필드는 읽기 입력으로만 허용하고 다음 저장에서 제거한다. 숫자 Transform은 `(value + bias) * multiplier` 하나만 적용하며 숫자가 아닌 출력은 Transform하지 않는다. Tag 생성은 `Generate Tags` 모달에서 Prefix·Count로 진행한다. | 저장 형식과 실행 규칙을 하나로 단순화하고, 주소·순서는 출력 선택과 Tag 배열 순서가 맡게 한다. | 승인됨 — 2026-08-06 사용자 승인 |

| CCR-042 | Transform의 `bias`와 `multiplier` 묶음은 고정 순서여서 화면에서 두 항의 적용 순서를 바꿀 수 없었다. Method Call drag는 아이콘에서 시작해도 브라우저에 드래그 대상을 전달하지 않아 이동이 실패할 수 있었다. | 새 Tag는 `transformOrder: ["bias", "multiplier"]`를 저장한다. 두 항은 각각 한 번만 있고 왼쪽부터 적용한다. Transform 묶음은 드래그로 순서를 바꾸며, `["multiplier", "bias"]`는 `(value * multiplier) + bias`를 뜻한다. 기존 Tag에 이 필드가 없으면 기존 식 `(value + bias) * multiplier`를 쓴다. Method Call은 좌측 상단 drag 아이콘에서만 drag data를 시작하고, 대상 Call은 그 data로 순서를 바꾼다. | 사용자가 수식의 두 연산 순서를 직접 정하고, 드래그가 실제 브라우저에서도 안정적으로 동작해야 한다. 영향 범위는 Job Tag 저장·검증·수집 계산, Job Form, 임시 출력 선택 계약과 FE/BE 설계 문서다. 기본 순서와 기존 Job 호환은 유지한다. | 승인됨 — 2026-08-06 사용자 “승인” |
| CCR-043 | 새 Job의 Database Mapping은 `TAG`/`VALUE`/`STR_VALUE`를 기본값으로 넣고, Table과 Column을 목록에서만 고르게 했다. | 새 Job의 `database.table`, `valueColumn`, `stringValueColumn`은 빈 값으로 시작한다. Table과 두 Column은 직접 입력하거나 서버에서 발견한 후보를 고르는 콤보박스다. Column 입력은 Table 값이 있을 때만 활성화한다. | DB마다 Table·Column 이름이 다르므로 FE가 특정 TAG 이름을 가정하면 잘못된 Job 설정을 만들 수 있다. Backend 검증과 저장 형식은 바꾸지 않는다. | 승인됨 — 2026-08-07 사용자 “기본값을 없애고 입력 가능 + 설렉트 박스 형태” |
| CCR-043 | `string` 출력에서 `parse as JSON`을 새로 선택하면 Value type 기본값이 `json`이었다. | JSON 해석 전환의 새 기본 Value type은 `numeric`이다. 사용자는 계속 string/json/array로 직접 바꿀 수 있고, 이미 저장된 Job의 값은 바꾸지 않는다. | JSON에서 선택하는 값은 기본적으로 숫자 Tag에 저장하는 목적이므로 Numeric이 더 알맞다. 영향 범위는 Job 출력 선택 화면과 임시 출력 선택·FE/BE 설계 문서다. | 승인됨 — 2026-08-06 사용자 “변경” |
| CCR-044 | Method Call 카드 안에 Output Mapping의 모든 입력과 Tag 편집기를 계속 펼쳐 여러 Call·여러 Output Job에서 화면이 길고 복잡해졌다. | 카드는 Tag가 아닌 Output 단위 행 목록을 표시한다. `Add Output`은 새 Output 하나를 설정하는 모달을 열고, 목록 행의 Output 이름 또는 Edit는 해당 Output 하나를 수정하는 모달을 연다. 삭제는 목록에서 한다. `outputSelections`의 API·저장 형식·검증·실행 규칙은 바꾸지 않는다. | Node Mapping의 목록 중심 흐름처럼 Call의 실행 순서와 Output 구성을 먼저 비교하고, 복잡한 설정은 한 Output씩 필요할 때만 열 수 있게 한다. 영향 범위는 Job Form 화면뿐이다. | 승인됨 — 2026-08-07 사용자 “add를 누르면 모달… 아웃풋 단위로 리스트에 표시 후 수정 가능하게” |
| CCR-045 | 단일값도 `Generate Tags` 버튼을 보여 Tag 하나를 다시 만드는 모달을 열었고, array 생성 기능의 의미가 약했다. | `Generate from Array`는 array 출력의 Tag 목록 헤더 오른쪽에만 보인다. 단일값은 Tag 이름 하나만 직접 수정한다. 생성 모달의 Prefix·Count 규칙과 Tag 저장 형식은 바꾸지 않는다. | 여러 array 원소에 맞춰 Tag를 만드는 기능임을 버튼 위치와 이름으로 분명히 한다. 영향 범위는 Output Mapping 모달과 관련 화면 문서다. | 승인됨 — 2026-08-07 사용자 “array일때만… 버튼 위치도…”, “진행” |
| CCR-046 | Job form은 등록 DB Server를 고르는 것과 DB Server 관리 화면이 분리되어 있었고, 없는 Table은 먼저 별도 API로 만들어야 했다. | `Registered Server` 옆 `+`는 기존 Database Servers 관리 모달을 연다. Table은 직접 입력 또는 발견 목록 선택 콤보 박스이며, 목록에 없는 이름은 `Table not found. It will be created automatically when the job is saved.`를 표시한다. Job POST와 정지된 Job PUT은 Job mutation lock 안에서 없는 TAG Table을 `valueColumn`과 선택 `stringValueColumn`으로 만들고 metadata를 다시 검증한 뒤 저장한다. Table 생성 실패 시 Job config와 service는 바꾸지 않는다. `/job/validate`와 runtime Start는 Table을 만들지 않는다. | 서버와 테이블을 따로 관리하되, 새 수집 Job을 만들기 위해 화면을 오갈 필요를 없앤다. 생성 중 실패해도 반쯤 저장된 Job이 남지 않는다. | 승인됨 — 2026-08-07 사용자 “그리고 설계 승인” |
| CCR-047 | 직접 입력한 새 Table도 사용자가 임의의 `valueColumn`과 `stringValueColumn`을 골라 생성할 수 있었고, 기존 Table의 column 선택과 새 Table의 고정 생성 규칙이 섞여 있었다. | DB Server를 고르기 전에는 Table과 두 Column control을 비활성화한다. 기존 Table을 고르면 `GET /db/table/columns` 결과의 호환 Column만 선택한다. 목록에 없는 Table 이름은 새 TAG Table로 보고 두 Column control을 비활성화하며, Job POST/정지된 PUT은 요청값과 무관하게 `VALUE`(numeric), `STR_VALUE`(string) 고정 Column으로 생성·저장한다. | 새 Table의 schema를 하나로 고정해 수집 worker와 저장 config가 다른 Column을 가리키는 일을 막고, 기존 Table에서만 실제 metadata에 맞춘 선택을 허용한다. Backend 단위 테스트로 임의 Column 요청도 고정 Column으로 바뀌는 것을 확인했다. | 승인됨 — 2026-08-07 사용자 “새 테이블은 고정 기본 컬럼으로 자동 생성하고 저장하는게 맞아” |
| CCR-048 | 직접 입력한 `qqq`는 Neo에서 `QQQ`로 생성되지만 Job config에는 소문자가 남아, 생성 직후 metadata 검증이 다른 이름을 조회했다. | Job의 `database.table`은 항상 대문자 SQL 식별자로 정규화한다. FE는 입력·목록 선택 즉시 대문자로 바꾸고, Backend는 POST·PUT 및 직접 API 요청에서도 저장 전 다시 대문자로 바꾼다. | 화면, 자동 생성, metadata 검증, 저장 document가 같은 Table 이름을 사용하게 한다. | 승인됨 — 2026-08-07 사용자 “통일” |
| CCR-049 | 공통 문서가 `--with-ls-interface` 빌드 옵션과 특정 LS Interface/Method를 공통 배포 방식으로 정했다. Settings와 build 고정값의 저장 경계도 분명하지 않았다. | generic build는 `provider:null`이다. Provider build는 `cgi-bin/provider.json`의 검증된 읽기 전용 Profile을 `GET /settings.data.provider`로 제공한다. Profile은 Settings에 저장하지 않으며 `jobMode:"fixed"`는 표시와 새 Job 초기값만 바꾼다. 별도로 승인된 제한이 없으면 공통 CRUD API는 그대로 유지한다. | 공통 제품과 Provider 배포판을 같은 코드에서 분리하고, 사용자 Settings에 build 정체성·비밀·Job/Tag 이름이 섞이지 않게 한다. 세부 schema는 `providers/DBUS_PROVIDER_PROFILE.md`와 Backend/CGI 테스트로 확인한다. | 승인됨 — 2026-08-11 공통/Provider branch topology 작업 지시 |
| CCR-053 | generic과 LS를 별도 브랜치·이름·version의 package로 관리하거나, 한 저장소에서도 `dist` 아래에 서로 다른 package로 동시에 만드는 방식을 검토했다. | 하나의 개발 브랜치, package 이름 `neo-pkg-dbus`, 루트 version과 설치 위치를 사용한다. 실제 차이만 `products/generic`, `products/ls`의 고정 모듈과 LS asset으로 분리한다. `npm run build`와 `--target=generic`은 같은 generic 완성 package를 루트에 만들고, `--target=ls`는 같은 루트를 LS 완성 package로 바꾼다. build는 생성 HTML과 `cgi-bin/product`, Provider asset만 교체하고 원본 source와 사용자 설정은 건드리지 않는다. Git에 커밋하는 완성 산출물은 항상 인자 없는 기본 generic build 결과여야 하며 업체 전용 build 산출물은 금지한다. `product.json`, 제품별 build script, `build:all`, 자동 플러그인 검색은 만들지 않는다. 이 항목은 CCR-010·CCR-017의 옛 build 명령과 CCR-049의 브랜치 topology 부분을 대체하되 Provider Profile의 저장 경계는 유지한다. | 실제 배포는 generic과 LS를 동시에 설치하지 않고 같은 package 중 하나를 선택한다. 공통 수정을 한 번만 관리하면서도 배포 전 완성 build를 제공하고, 업체 산출물이 실수로 기본 Git package에 섞이는 일을 막는다. 상세 구조는 `docs/superpowers/specs/2026-08-12-unified-product-modules-design.md`를 따른다. | 승인됨 — 2026-08-12 사용자 “오버엔지니어링을 금지”, “승인”, “사실상 같은 이름으로 빌드”, “기본 빌드는 generic”, “다른 회사 버전이 올라가면 안돼” |
| CCR-054 | LS Job의 `DeviceString` 입력과 Tag 생성이 모두 사용자가 `%MB3`처럼 `%`까지 직접 입력한다고 가정했다. Interface 검증은 `%3`도 허용해 실제 Tag 생성 규칙과 달랐다. | LS 새 Job 화면은 수정할 수 없는 `%` 접두사와 주소 본문 입력을 나눠 표시한다. 사용자는 `MB3`만 입력하지만 Job 저장값, Test Call과 수집 DBus 호출값은 `%MB3`이다. 실제 Interface 입력은 `%`로 시작하고 숫자로 끝나며 그 사이에 문자가 하나 이상 있어야 한다. 주소 본문에 `%`를 다시 넣지 않는다. `%MB3`, `%AREA.X09`는 허용하고 `%3`, `MB3`, `%MB`, `%%MB3`는 거부한다. Tag 이름에서는 정규형의 첫 `%`만 제외하며 기존 자동 재계산·수동 이름 보존 규칙은 유지한다. generic 동작은 바꾸지 않는다. | 사용자가 DBus 전송 문법의 `%`를 반복 입력하지 않게 하면서 저장값과 실제 호출값은 장비가 요구하는 완성 문법 하나로 유지한다. Interface 검증과 Tag 생성기가 같은 주소를 유효하다고 판단하게 한다. | 승인됨 — 2026-08-12 사용자 “실제 인터페이스 호출할땐… %와 숫자 사이에 문자가”, “%를 사용자가 입력 안하고 기본적으로 %가 존재”, “승인” |
| CCR-055 | Database Server 저장이 없는 Default Table을 즉시 만들었고, Job 저장은 없는 Table을 출력 형식과 관계없이 항상 `VALUE`와 `STR_VALUE`로 만들었다. 기존 Table은 Job 저장 때 Column metadata를 다시 검증했으며 String Value Column 없이 문자열 계열 출력을 실행하면 `DB_APPEND_FAILED`였다. | 기본 `localhost`의 Default Table 이름은 `DEFAULT_DBUS`이고 실제 Table은 만들지 않으며 두 기본 Column은 빈 값이다. Database Server Create·Update는 Default Table을 생성하거나 metadata를 검증하지 않는다. 기존 Table에서만 발견된 Column을 선택할 수 있고 없는 Table에서는 두 Column control을 비활성화한다. Job POST와 정지된 PUT은 Table 존재 여부를 항상 조회한다. 기존 Table은 선택 mapping의 SQL 식별자 형식만 검증해 그대로 저장하고 metadata·자료형을 재검증하거나 schema를 변경하지 않는다. 없는 Table은 최종 Output Mapping의 실제 저장 자료형을 사용한다. native DBus 숫자형, `valueType:numeric`, `elementType:numeric`만 숫자이며 나머지 string/json 계열 저장이 있으면 `VALUE`와 `STR_VALUE`, 없으면 `VALUE`만 포함한 TAG Table로 만들고 config를 같은 이름으로 정규화한다. String Value Column이 없는 runtime은 문자열 계열 행만 버리고 숫자 행은 계속 저장하며 실패로 보지 않는다. 이 결정은 CCR-046·CCR-047의 Table 생성·재검증 부분과 기존 Default Database 저장 시 생성 규칙을 대체한다. | 실제 schema가 필요한 시점은 Job 저장이며, 그때만 Output Mapping으로 String Column 필요 여부를 알 수 있다. 서버 설정 저장의 부수 효과를 없애고 숫자 전용 Table을 단순하게 유지한다. 기존 Table은 사용자 소유 schema이므로 자동 검증·변경하지 않으며, 선택 String Column이 없다는 것은 문자열 값을 저장하지 않겠다는 뜻으로 처리한다. 상세 설계는 `docs/superpowers/specs/2026-08-12-job-time-default-table-creation-design.md`를 따른다. | 승인됨 — 2026-08-12 사용자 “1번 방식으로 진행”, “string value column이 없을때만” |
| CCR-056 | 새 Job 화면의 Job Name은 빈 값이었고 Job Configuration 여섯 필드가 항상 펼쳐져 Method Call보다 먼저 긴 영역을 차지했다. | FE는 현재 화면이 이미 읽은 Job 목록에서 정확히 `job-N`인 이름의 가장 큰 양의 정수 `N`을 찾아 새 Job 이름을 `job-(N+1)`로 한 번 제안한다. 대상이 없으면 `job-1`이며 별도 API나 last counter는 저장하지 않는다. New/Edit의 Job Configuration은 기본 접힘이다. 접힌 summary는 현재 Job Name, Run Interval, Save Policy를 읽기 전용 텍스트로 표시하고, 펼치면 기존 입력을 그대로 수정할 수 있다. Edit Job Name은 계속 변경 불가이고 접힘 상태는 API·저장 형식을 바꾸지 않는다. | 추가 저장소나 중복 목록 요청 없이 새 Job 작성 단계를 줄이고, 자주 바꾸지 않는 실행 설정이 Method Call 화면을 밀어내지 않게 한다. 동시 생성 충돌은 기존 `JOB_ALREADY_EXISTS`가 최종 차단한다. 상세 설계는 `docs/superpowers/specs/2026-08-12-job-name-and-collapsible-configuration-design.md`를 따른다. | 승인됨 — 2026-08-12 사용자 “job-1로 가자”, “오케이 그렇게 진행”, “Job configuration 자체는 database처럼 접힌게 기본” |
| CCR-057 | New/Edit Job의 Database 섹션은 기본 접힘이지만 접힌 상태에는 제목만 보여 현재 Database Server와 Table을 확인할 수 없었다. | 접힌 제목 행에 현재 `Database Server / Table` 값을 레이블 없는 읽기 전용 텍스트로 표시한다. 비어 있는 값은 `—`로 표시하고, 펼치면 기존 Server, Table, Value Column, String Value Column control을 그대로 제공한다. 펼친 상태에서 Server 또는 Table을 바꾸면 다시 접었을 때 현재 draft가 즉시 반영된다. 접힘 상태와 요약은 API·Job schema·저장 payload를 바꾸지 않는다. | 자주 확인하는 저장 대상을 섹션을 펼치지 않고 볼 수 있게 하면서 기존 Database 편집과 저장 계약을 유지한다. 상세 설계는 `docs/superpowers/specs/2026-08-12-database-collapsed-summary-design.md`를 따른다. | 승인됨 — 2026-08-12 사용자 “database server와 table이 read only로 볼 수 있도록”, “값만 표시”, “진행” |
| CCR-058 | CCR-056·057은 Job Configuration과 Database를 화면 안에서 접고 펼쳐 같은 카드가 요약과 편집 폼을 번갈아 표시했다. 펼치면 요약 정보가 사라지고 Method Call의 위치도 아래로 밀렸다. | New/Edit Job에서 두 영역은 항상 레이블이 있는 읽기 전용 요약 카드로 표시한다. Job Configuration은 Job Name·Run Interval·Save Policy를, Database는 Database Server·Table을 보여 주며 연필 버튼으로 각각의 편집 모달을 연다. 모달은 기존 control을 그대로 제공하고 별도 draft를 사용한다. `Apply`만 상위 Job draft에 반영하고 `Cancel`, 닫기, 바깥 영역 클릭, Esc는 변경을 버린다. Edit Job Name 변경 금지, Database 후보 조회·자동 생성 안내, API·Job schema·저장 payload는 바꾸지 않는다. | 자주 확인하는 값을 항상 같은 위치에서 읽고, 긴 설정 폼이 Method Call의 위치를 바꾸지 않게 하며, 적용 전 변경을 안전하게 취소할 수 있게 한다. 상세 설계는 기존 두 설계 문서의 2026-08-13 대체 기록을 따른다. | 승인됨 — 2026-08-13 사용자가 Product Design 3번 시안(요약 카드 + 편집 모달)을 선택하고 “3번 디자인이 제일 알맞다”라고 확정 |
| CCR-059 | LS 새 Job은 고정 `GetDeviceData` Method Call 하나만 만들고 Method Call 추가·삭제를 숨겼다. 여러 PLC 주소를 한 Job에서 수집할 수 없었다. | LS Job은 같은 고정 `ls-plc-device/get-device-data` Call을 하나 이상 가진다. `Add Call`은 고정 기본 Call을 깊은 복사해 배열 끝에 추가하고, 배열 순서대로 실행한다. 각 Call은 독립적인 `DeviceString`, `DataCount`, 자동·수동 Tag와 Transform을 가진다. 화면은 목록과 선택 상세를 나눈 master-detail 구조이며 Method 식별자를 표시한다. 선택 상세의 두 입력은 같은 너비이고 접힌 Tags 영역은 입력 행과 같은 좌우 경계를 가진다. Interface, Method, Output 해석은 계속 고정이며 마지막 Call은 삭제할 수 없다. generic 제품은 바꾸지 않는다. | LS 고정 규칙을 유지하면서도 여러 주소를 한 Job에 구성하고, Call과 Tag가 많아져도 긴 카드 반복 없이 현재 편집 대상을 분명히 보여 주기 위함이다. 상세 설계는 `docs/superpowers/specs/2026-08-13-ls-multiple-method-calls-design.md`를 따른다. | 승인됨 — 2026-08-13 사용자가 Product Design master-detail 시안과 margin 수정안을 확인하고 “확정” |
| CCR-060 | LS `DeviceString`은 고정 `%` 접두사 뒤 주소 본문을 키보드로만 입력했다. | 새 LS Call의 DeviceString 기본값은 `%MB0`이다. 바깥 DeviceString은 현재 주소를 읽기 전용으로 표시하며, 읽기 전용 입력 본문이나 오른쪽 화살표를 누르면 LS 전용 주소 선택기를 연다. Memory Area 후보는 `A/F/I/Q/M/K/R/W`, Data Type 후보는 `X/B/W/D/L`로 고정한다. Address는 기본값 `0`, DataCount는 최소값 `1`이며 둘 다 브라우저 기본 spinner 대신 공통 위·아래 아이콘 control을 사용한다. 아래 완성 주소 입력에서는 `%MW10` 같은 정규형을 직접 입력하고 Apply 때 반영한다. Memory Area와 Data Type은 남은 너비를 같은 비율로 차지하고 Address는 고정 너비다. 두 후보 목록은 동시에 열리지 않는다. 팝오버 너비는 DeviceString 입력과 같고 절대 배치되어 Method Calls와 Tags 높이를 바꾸지 않는다. DeviceString과 DataCount는 기존의 같은 너비를 유지한다. Method Call 목록 hover는 전체 행에 적용하고 Add Call·Test Call은 공통 button을 사용한다. 저장·Test Call·수집 값은 계속 `%`를 포함하며 generic 제품에는 선택기를 제공하지 않는다. | 표시와 편집 위치를 분리해 현재 적용값을 실수로 바꾸지 않으면서, 유효한 LS 주소 후보와 숫자 범위를 일관된 control로 입력하게 한다. API와 Backend 저장 형식은 바뀌지 않는다. | 승인됨 — 2026-08-13 사용자가 검색 가능한 단일 팝오버 시안과 정확한 너비·배치 조건을 확정한 뒤 “오케이 그럼 구현에서 고정해”, 이어 바깥 읽기 전용·아래 직접 입력·Address 숫자 화살표와 LS 후보·공통 button·전체 행 hover를 지정하고, 초기 `MB0` 표시와 입력 본문 클릭 열기를 추가 지정함 |

| CCR-061 | LS Method Call을 추가할수록 왼쪽 Call 목록과 전체 카드 높이가 계속 늘어났고, Tag Transform의 Bias·Multiplier는 Address·DataCount와 다른 브라우저 기본 숫자 화살표를 사용했다. | Call 목록은 행 8개 높이를 최대로 사용하고 9번째부터 목록 내부에서 세로 스크롤한다. 새 Call을 추가하거나 Call을 선택하면 선택 행이 목록의 보이는 범위로 이동한다. 오른쪽 상세 높이는 Call 개수 때문에 늘어나지 않는다. Bias·Multiplier는 Address·DataCount와 같은 공통 위·아래 화살표 control을 사용하며 Bias의 음수와 기존 Transform 계산 범위는 유지한다. | 많은 Call에서도 편집 카드의 위치와 크기를 안정적으로 유지하고, 모든 숫자 입력의 조작 방식과 모양을 통일하기 위함이다. | 승인됨 — 2026-08-13 사용자 “메소드콜이 여러개 추가되면… 높이 제한”, “트랜스폼의 화살표도 동일하게 변경”, “콜 목록은 최대 8개로하고 승인” |
| CCR-062 | LS Test Call 결과가 Method Calls와 떨어진 Job form 맨 아래의 독립 카드에 표시되어 어떤 Call의 결과인지 화면 위치로 알기 어려웠고 사용자가 결과를 지울 수 없었다. | LS 제품은 가장 최근 Test Call 결과 하나에 실행한 Call ID를 함께 보관한다. 선택된 Call ID가 결과의 Call ID와 같을 때만 해당 Call 상세의 Tags 아래에 결과를 표시한다. 다른 Call을 선택하면 숨기고 원래 Call로 돌아오면 다시 표시하며, 다른 Call을 실행하면 직전 결과를 교체한다. `Clear`는 화면의 Test Call 결과만 지우고 Job draft와 저장값은 바꾸지 않는다. 성공과 실패 모두 Call ID를 가진다. generic 제품의 기존 결과 위치와 Backend API·응답·저장 형식은 바꾸지 않는다. | 결과의 소유 Call을 분명히 하고 오래된 진단 결과를 사용자가 즉시 정리할 수 있게 하면서 제품 공통 계약과 저장 형식에는 영향을 주지 않기 위함이다. | 승인됨 — 2026-08-13 사용자 “테스트콜을 메소드콜 내부로 이동 및 클리어 기능 추가”, 이어 제안된 선택 Call 표시·교체·Clear 동작에 “진행” |
| CCR-063 | CCR-061은 왼쪽 LS Call 목록 높이를 8행으로 고정했다. Test Call 결과처럼 오른쪽 선택 Call 상세가 더 길어져도 실제 목록은 8행까지만 사용해 두 영역의 사용 가능한 높이가 달랐다. | 데스크톱 master-detail에서 왼쪽 목록 외곽과 내부 스크롤 영역은 오른쪽 선택 Call 상세의 실제 높이를 그대로 따른다. Call 행 전체가 이 높이를 넘을 때만 왼쪽 내부 세로 스크롤을 사용한다. Test Call 실행·Clear 등으로 오른쪽 높이가 바뀌면 별도 저장 상태나 JavaScript 높이 계산 없이 함께 바뀐다. 이 규칙은 CCR-061의 고정 8행 제한을 대체하며 Call 순서·선택 자동 이동·API·저장 형식은 바꾸지 않는다. | 같은 카드의 좌우 영역이 같은 세로 공간을 사용하게 하고, 오른쪽에 여유가 있는데 왼쪽 목록만 일찍 잘리는 문제를 없애기 위함이다. | 승인됨 — 2026-08-13 사용자 “좌측 리스트의 최대 길이는 우측 내용으로 고정하자 최대 8개 높이인게 아니라”, 제안된 우측 상세 높이 기준·초과 시 내부 스크롤 설계에 “진행” |
| CCR-064 | Test Call 화면은 `Call result`와 접힌 `Raw body (diagnostic only)`를 함께 표시했다. 현재 Test Call 응답은 `values`와 `body`에 같은 반환 인자 목록을 넣어 두 영역이 같은 내용을 반복했다. | LS와 generic Test Call 화면에서 `Raw body` 진단 영역을 제거하고 성공 여부, 소요 시간, 값 개수와 `Call result`만 표시한다. Backend 응답의 `body` 필드와 호출·저장 동작은 호환성을 위해 바꾸지 않는다. | 사용자에게 같은 JSON을 두 번 보여 주는 중복을 없애기 위함이다. 확인 근거는 `cgi-bin/src/dbus/test-call.js`가 성공 응답의 `values`와 `body`에 모두 `response.body`를 넣는 현재 구현이다. | 승인됨 — 2026-08-13 사용자 “둘 다 동일해보이는데” 확인 후 “제거” |
| CCR-065 | CCR-060 주소 선택기는 Memory Area와 Data Type만 남는 너비를 나눠 쓰고 Address는 72px 고정 너비였다. 또한 앞의 두 선택기는 입력과 화살표가 테두리를 나눠 가져 입력에 포커스하면 active border가 화살표까지 이어지지 않았다. | Memory Area, Data Type, Address를 같은 너비의 3열로 배치한다. Memory Area와 Data Type은 입력과 화살표를 하나의 바깥 control로 묶고, 어느 자식에 포커스가 있어도 control 전체에 하나의 active border를 표시한다. 후보·주소값·API·저장 형식은 바꾸지 않는다. 이 너비 규칙은 CCR-060의 Address 고정 너비 규칙을 대체한다. | 세 입력의 시각적 비중을 맞추고 선택 control이 하나의 조작 영역으로 보이게 하기 위함이다. | 승인됨 — 2026-08-13 사용자가 브라우저에서 “memory area, data type, address 입력폼들 같은 너비로”, “active border가 화살표쪽까지 같이 되지 않음”을 지정함 |
| CCR-066 | LS DeviceString 주소 선택기의 `Apply`가 링크 모양이라 주소를 최종 반영하는 주요 동작으로 보이지 않았다. | `Apply`는 공통 Primary 버튼 스타일을 사용한다. 오른쪽 정렬, 유효하지 않은 주소에서의 비활성화, 주소 반영 동작은 유지한다. | 제품의 다른 적용·저장 동작과 같은 시각 규칙을 사용해 최종 반영 동작을 분명하게 하기 위함이다. | 승인됨 — 2026-08-13 사용자 “apply 버튼 기존 디자인 시스템 버튼 사용하도록 변경” |
| CCR-067 | Database Server의 Default Table이 아직 없을 때 Job 저장이 고정 `VALUE`/선택 `STR_VALUE` Column으로 Table을 만들었지만, 서버의 기본 Column 설정은 계속 빈 값이라 다음 새 Job이 같은 Default Table의 Column을 이어받지 못했다. | Job POST 또는 정지된 PUT이 없는 Table을 실제로 만들었고 그 이름이 해당 서버의 `defaultTable`과 같으면, Table 생성 성공 직후 서버 기본 `valueColumn`을 `VALUE`로 저장한다. 문자열 계열 출력이 있어 `STR_VALUE`도 만든 경우 기본 `stringValueColumn`도 `STR_VALUE`로 저장하고, 없으면 빈 문자열로 저장한다. 연결 정보와 비밀번호는 그대로 보존한다. Job이 서버의 Default Table이 아닌 다른 Table을 만들거나, 기존 Table을 사용하거나, 생성 경쟁에서 `TABLE_ALREADY_EXISTS`를 받은 경우 서버 기본값은 바꾸지 않는다. | 자동 생성된 Default Table의 실제 고정 schema와 다음 새 Job의 기본 Database mapping을 일치시키기 위함이다. | 승인됨 — 2026-08-13 사용자 “없는 테이블이면 생성… 생성되는 경우 default value column도 제대로 지정” |
| CCR-068 | LS Method Call의 Tag 이름과 Transform은 화면에서 한 행씩만 수정할 수 있었다. | 선택된 LS Method Call의 Tags 헤더에 `Import CSV`를 제공한다. CSV 헤더는 정확히 `name,bias,multiplier,order`이며 `name`은 필수다. 빈 `bias`, `multiplier`, `order`는 각각 `0`, `1`, `0`으로 해석한다. `order=0`은 `(value + bias) * multiplier`, `order=1`은 `(value * multiplier) + bias`다. 파일 선택 즉시 첫 데이터 행부터 현재 Tag 첫 행에 치환하며 미리보기는 없다. CSV 행이 Tag/DataCount보다 적으면 뒤 Tag는 유지하고, 많으면 DataCount까지만 적용하고 초과 행은 검증하지 않고 무시한다. 적용 대상의 빈 이름, 유한하지 않은 숫자, `0|1`이 아닌 order 또는 CSV 구조 오류가 하나라도 있으면 전체 import를 취소하고 오류를 표시한다. 적용된 이름은 수동 이름으로 표시해 이후 DeviceString/DataCount 변경 때 같은 위치에서 보존한다. Import는 Tag 수와 DataCount를 바꾸지 않는다. Generic 제품, Backend API와 Job 저장 형식은 바꾸지 않는다. | DataCount로 이미 정해진 Tag 배열을 외부 설정표에서 빠르게 덮어쓰되, 부분 실패로 어느 행까지 바뀌었는지 불분명해지거나 CSV가 Tag 수를 몰래 늘리는 일을 막기 위함이다. | 승인됨 — 2026-08-14 사용자가 CSV 열·기본값·order 의미, 초과 행 무시, 부족 행 유지, 미리보기 없는 즉시 반영과 오류 시 전체 취소를 순서대로 확정한 뒤 “승인” |
| CCR-069 | Job 상세는 Config·Execution·Controller·Interval·Method Calls·Database를 같은 크기의 6개 지표로 따로 표시했고, 마지막 cycle의 시작·종료 시각만 보여 주었다. 실행 중에도 상세를 다시 읽지 않아 화면의 마지막 결과가 오래된 값으로 남았으며 `Stored`가 누적인지 이번 실행의 행 수인지 불분명했다. | 상단은 `JOB`, `METHOD CALLS`, `DATABASE` 세 의미 카드로 합친다. `CONFIG` 표시는 제거하고 Job 카드에는 실행/Controller 상태, Interval, Save Policy를 표시한다. Method Calls 카드는 Call 수를 강조하고 Database 카드는 Server·Table·Value Column·String Column을 표시한다. 실행 결과는 `LATEST RUN`으로 표시하며 `Latest Status`, `Last Successful`, `Last Stored`와 Method별 `Rows saved`, 오류를 보여 준다. `Rows saved`는 마지막 cycle의 해당 Method가 실제 append한 행 수다. 실행 중 Job 상세는 5초마다 다시 읽고 화면을 벗어나거나 정지하면 polling을 끝낸다. Backend lastRun 저장·API 구조는 바꾸지 않는다. | 설정 설치 여부보다 운영자가 필요한 현재 실행 상태·수집 규모·저장 위치·마지막 성공/저장 시각을 한눈에 확인하고, 오래된 실행 결과를 최신 정보로 오해하지 않게 하기 위함이다. | 승인됨 — 2026-08-14 사용자 “config도 제외”, “합칠 수 있는 정보들은 합쳐서 하나의 카드”, 제공한 3카드 참고 이미지 |
| CCR-070 | Job 상세 상단에는 저장 로그를 여는 `Logs` 버튼만 있었고, 현재 log level·file limit을 확인하거나 상세 화면 안에서 최근 로그를 멈춰 읽을 수 없었다. `/log/tail`의 응답도 `{name,file,content}`로 문서화되어 저장 로그 본문과 혼동될 수 있었다. | 상단 `Logs`는 `Live Logs`로 대체하고 저장 로그는 `LATEST RUN` 아래 `Logging Controls`의 `View Logs`에서 연다. 버튼 순서는 `Live Logs`, `Data Viewer`, `Edit`, `Delete`다. Logging Controls는 현재 level, 실제 기록 level과 rotation 정책을 표시한다. Live Logs는 active 파일을 `GET /log/list`로 찾고, 기존 JSON `GET /log/tail`을 1초 polling하여 최대 100줄만 보여 준다. `Pause/Resume`, `Clear`, `Close`, drag, resize, viewport clamp와 오류 뒤 자동 복구를 제공하며 SSE를 추가하지 않는다. `/log/tail` 공개 응답은 `{name,file,lines,totalLines}`이다. 페이지형 `/log/content`는 `{name,file,page,linesPerPage,totalLines,lines,nextPage,previousPage}`이고, 전체 본문 `/log/content/all`만 `{name,file,size,content}`를 사용한다. | 새 장기 연결 API 없이 Neo CGI에서 검증된 list/tail 요청·응답을 재사용하면서, 운영자가 상세 화면을 떠나지 않고 로그 설정과 최근 로그를 확인하게 하기 위함이다. 승인 설계 `docs/superpowers/specs/2026-08-14-job-logging-controls-live-logs-design.md`와 현재 `cgi-bin/api/log/tail.js` 및 `cgi-bin/src/log/reader.js`의 `lines`, `totalLines` 응답을 확인했다. | 승인됨 — 2026-08-14 사용자가 권장안인 기존 JSON tail polling 방식으로 진행 승인 |
| CCR-071 | 패키지 매니페스트와 계약 문서는 최소 Neo 버전을 `8.5.6`으로 안내했다. | generic과 LS가 공유하는 최소 Neo 지원 버전을 `8.5.8`로 올린다. 루트·CGI 매니페스트, 새 Profile 기본값과 built-in LS Profile, README, 사용자 매뉴얼, FE·BE·LS 설계 및 출시 검증 기준을 모두 같은 값으로 유지한다. `8.5.8` 미만은 지원 범위 밖이다. | 실제 납품 기준의 최소 지원 버전이 `8.5.8`임을 바로잡고, 매니페스트·화면 기본값·문서가 서로 다른 버전을 안내하지 않게 하기 위함이다. 과거 `8.5.6` JSH 조사 기록은 당시 확인 사실이므로 보존하되 현재 출시 gate로 사용하지 않는다. | 승인됨 — 2026-08-14 사용자 “최소버전 8.5.8 이였어”, 이어 “변경” |
| CCR-072 | LS Go daemon은 busy reader/full queue skip의 누적 횟수와 마지막 시각을 runtime checkpoint와 로그에만 기록했고, `/job/last-run`과 Job 상세에는 제공하지 않았다. logical Job Stop/Start도 이전 runtime 값을 남길 수 있었다. | `GET /job/last-run`의 `lastRun`은 LS에서 `overrunCount`와 `lastOverrunAt`을 추가로 반환한다. Job 상세 `LATEST RUN`은 `SKIPPED CYCLES`, `LAST SKIPPED`로 두 값을 5초 polling에 맞춰 표시하고, count가 0보다 크면 두 metric을 warning 색과 1px warning border로 강조한다. logical Job Start와 daemon 재시작은 해당 runtime 값을 초기화한다. queue-full 진단인 `queueSkipped`은 공개하지 않는다. | busy reader로 정해진 tick을 실행하지 못한 횟수와 마지막 발생 시각을 운영자가 즉시 확인해야 한다. checkpoint에 이미 값이 있고 API projection만 누락되어 있었다. | 승인됨 — 2026-09-01 사용자: “skip건수 monitoring 화면에 표시”, “skip검수 표시할때 마지막 시간까지 표시해야 한다.” |
| CCR-073 | LS GetDeviceData가 DBus `uint16` DataCount를 지원해도 공통 generic validator의 Call 1,000 Tag, Job 10,000 Tag, 512 KiB Job JSON/CGI request body 제한이 먼저 적용되어 큰 연속 PLC 주소 읽기를 만들 수 없었다. | LS는 generic JSH collector의 저장 버퍼 제한을 상속하지 않는다. 한 Call의 `DataCount`와 한 cycle 전체 Tag 행은 DBus `uint16` 최대 65,535까지 허용하고, Tag 설정을 담는 LS Job JSON은 16 MiB, create/update/validate request body는 envelope 여유를 포함해 17 MiB까지 허용한다. generic의 설정 제한은 바꾸지 않는다. | LS Go data-plane은 shared bounded queue와 단일 native writer를 사용하며, `DataCount`의 실제 ABI 상한은 uint16이다. 10,001 Tag 검증 테스트로 기존 10,000 한계를 넘는 Job이 통과함을 확인한다. | 승인됨 — 2026-09-01 사용자: “읽는 최대 메모리 번지수 10,000개 해제”, “확인 필요” |
| CCR-074 | 실행 중 Job은 모든 수정이 금지되어 Logging Controls도 현재 설정 표시만 했다. | LS Job 상세의 `LOG LEVEL`은 select와 `Apply`를 제공한다. `PUT /job/log?name=`은 정확히 `{revision, level}`만 받고, 일반 Job PUT와 같은 Job/interface mutation lock을 거쳐 canonical 설정과 index를 저장한다. 실행 중 LS Job은 Go daemon의 `refresh-log` control로 해당 canonical Job의 log policy만 hot-apply한다. reader, DBus connection, writer, queue, fixed-rate scheduler, runtime checkpoint와 overrun 값은 재시작하거나 초기화하지 않는다. 정지 Job은 저장만 하고 다음 Start에서 읽는다. generic build는 이 endpoint를 `LOG_HOT_APPLY_NOT_AVAILABLE`로 거부하며 화면에도 편집 control을 제공하지 않는다. | 로그레벨 변경을 위해 collector를 `stop → start`하면 DBus 연결과 수집 주기가 끊기고 skip monitoring이 초기화된다. Go daemon은 log policy를 별도 mutex 보호 map에서 읽으므로 해당 map만 바꿀 수 있다. | 승인됨 — 2026-09-01 사용자: “DBUS는 monitoring에서 수정”, “재시작 때문에… DBUS에서는 가능?”; CCR-084에서 canonical direct-read로 갱신 |
| CCR-075 | PLC 수집기는 정상 cycle마다 INFO/DEBUG를 남기고 Job별 `maxFiles`에 의존해 로그 용량·보존을 정했다. 제한된 PLC 저장공간에서 반복 오류/skip도 과도한 로그를 만들 수 있었다. | `settings.json.logging`을 전역 정책으로 추가한다: 기본 `maxFileBytes:1048576`, `maxFiles:3`, `summaryIntervalMs:3600000`. active log 하나와 회전 `.log` 최대 3개만 보존하며 archive/gzip 파일은 만들지 않는다. 정상 INFO는 collector/service 시작·종료와 설정 적용만 기록한다. 첫 실패/skip은 즉시 ERROR/WARN, 같은 window의 반복 실패/skip과 성공·저장 행 수는 한 줄 summary로 기록한다. DEBUG는 summary만 기록한다. Job `log.maxFiles`는 기존 문서 호환 입력으로만 유지하고 실제 rotation은 전역 정책이 우선한다. Frontend는 Logging Controls에서 전역 rotation을 읽기 전용으로 표시한다. | 수집 주기와 무관하게 PLC 디스크 사용량을 예측 가능하게 하고, 원인 분석에 필요한 최초 사건과 누적 상태를 보존한다. “압축”은 archive가 아니라 로그 내용을 요약하는 뜻이다. | 승인됨 — 2026-09-01 사용자: “정상적인 경우 시작 종료 정도”, “매 시간이나 read 건수마다 summary”, “archive로 압축이 아니라 내용을 축약해서 summary로 기록” |
| CCR-076 | LS 값은 모두 unsigned로 저장하고 interval은 단순 1ms 이상 입력만 받았다. | LS Tag에 `signed:boolean`(기본 `false`)를 추가한다. `%MX` Bit은 signed 변환을 하지 않는다. `%MB/%MW/%MD/%ML`은 signed일 때 각각 8/16/32/64-bit two's-complement로 바꾼 뒤 transform을 적용한다. CSV는 기존 `name,bias,multiplier,order`를 계속 읽고 선택 `signed` 5열(`true/false`, `1/0`)도 읽는다. LS는 설정 내부값 `ls.interval.useTaskCycle`을 기본 활성화하며 `ls.plc.program.GetTaskCycleInfo(uint16:0)`의 성공 응답 `period-ms`를 cycle로 쓴다. 저장/생성 시 interval은 해당 cycle의 양의 배수이고, 실패·비활성화면 cycle 1ms를 쓴다. 새 Job의 기본 interval은 10ms 이상인 가장 가까운 배수다. 기존 Job은 읽기/실행을 막지 않는다. | PLC DBus는 unsigned로 반환하지만 주소 자료형은 부호 해석이 필요한 Tag가 있다. Main Task의 검증된 TaskNumber는 `0`, 주기는 `period-ms`다. 기존 Job을 새 validation으로 막으면 배포 후 운영 Job이 사라지는 문제가 있어 save 경계에서만 강제한다. | 승인됨 — 2026-09-02 사용자: signed 옵션·변환 순서, TaskNumber 0/`period-ms`, cycle 배수 정책 확정 |
| CCR-077 | LS writer queue의 크기·flush 경계가 명시되지 않았고, Database Server의 기본 mapping이 Job별 복사본과 달라질 수 있었다. | LS는 하나의 Database Server profile과 하나의 persistent native appender를 공유한다. reader는 DBus decode/transform 뒤 bounded queue에 batch를 넣고 즉시 다음 cycle을 준비하며, writer만 append/flush한다. 내부 `settings.json.ls.writer` 기본값은 `queueCapacity:256`, `flushMaxRows:8192`, `flushIntervalMs:1000`이고 FE에는 노출하지 않는다. queue가 가득 찬 cycle도 항상 skip이며 `overrunCount`에 포함하고 `queueSkipped` subset으로 API/monitoring에 함께 제공한다. 제어된 Job/package stop은 queue drain 뒤 final flush하며, 비정상 종료에서는 마지막 flush 뒤 buffered data를 잃을 수 있다. LS Job의 Database summary는 읽기 전용이고 Database profile 수정은 모든 logical Job이 정지된 경우에만 허용하며 자동 reload하지 않는다. | 저사양 PLC에서 appender 동시 실행을 피하고 native append의 간헐적인 flush pause를 reader scheduler와 분리한다. 하나의 table/profile을 강제하면 writer와 schema ownership도 하나로 유지된다. | 승인됨 — 2026-09-03 사용자: shared queue/single writer, internal queue·flush policy, single Database profile; 수정 정책은 CCR-092 |
| CCR-078 | table 이름만 가진 이전 Database profile은 기존 table을 쓰는 새 Job에서 빈 Value Column 오류를 냈다. | `defaultTable`이 있고 `valueColumn`이 비어 있으면 `VALUE`를 기본 mapping으로 해석하며, 새 profile 저장과 기본 localhost profile에는 이를 명시적으로 저장한다. `stringValueColumn` 기본은 계속 빈 문자열이고 basetime column 이름은 저장하지 않고 table metadata에서 찾는다. 기존 table의 설정 column이 없거나 자료형이 다르면 Job validation은 `problem`, table, column을 반환하고 FE는 안내 toast와 해당 Database Server 편집 모달을 연다. 자동 생성한 default table도 profile에 실제 `VALUE`와 선택 `STR_VALUE`를 저장한다. | 표준 자동 생성 schema와 profile 기본값을 일치시키고, 사용자 schema가 다를 때 잘못된 column으로 수집을 시작하지 않기 위함이다. | 승인됨 — 2026-09-10 사용자 Issue 1 및 “Time 컬럼명은 빼고 Value 컬럼명만 VALUE” 확정 |
| CCR-079 | LS Backend는 uint16 DataCount 65,535를 허용하지만 화면에서 PLC 주소 자료형별 실용적인 연속 읽기 상한이 없었다. | LS FE의 한 Call DataCount는 `%MX/%MB` 4,096, `%MW` 2,048, `%MD` 1,024, `%ML` 512로 제한한다. 시작 address를 포함한 개수이므로 `%MB1000`, 4,096개의 마지막 Tag는 `MB5095`다. DeviceString type을 바꿔 현재 값이 상한을 넘으면 즉시 새 상한으로 줄이고 Tag를 다시 계산한다. Backend와 Go의 uint16 65,535 계약은 유지하며 generic은 바꾸지 않는다. | 총 byte 규모를 4,096 정도로 맞추면서 화면 설정 실수를 방지하고, API 호환성과 향후 진단 입력 가능성은 유지하기 위함이다. | 승인됨 — 2026-09-10 사용자 Issue 2 및 “화면에서만 제한, backend 65535 유지” 확정 |
| CCR-080 | PLC 성능 조사에 DBus·parse·writer queue 지연의 장기 통계가 없었다. | 내부 `settings.json.ls.performance` 기본값은 `{enabled:true,jobSampleCount:1000,writerSummaryIntervalMs:30000}`이다. 너무 작은 표본 수와 writer 주기는 각각 500과 10,000ms로 적용하고 Job 시작 log에 configured→applied 보정을 남긴다. Job summary는 `job=<name>`과 DBus `min/p50/avg/p99/max`, parse `avg/max`, reader total `p99/max`, `skipCount`, scheduler `overIntervalCount`, `queueFullSkipCount`, `errorCount`를 microsecond 단위 한 줄로 기록한다. 공유 writer summary에는 Job 이름을 붙이지 않고 `scope=shared`로 표시하며 `maxQueueDepth/queueCapacity`, append+flush `busyRatio`, append batch·row 수, append 처리 중 유효 throughput, append `min/p50/avg/p99/max`, enqueue부터 성공 Flush까지 `queueToDurableP99`를 기록한다. 각 로그 줄의 공통 prefix가 기록 시각을 제공한다. append와 durable 표본은 각각 최근 4,096개로 제한하고 raw cycle log는 만들지 않는다. 설정은 FE/API에 노출하지 않는다. | 원본 값·매 cycle log 없이 간헐적 DBus 지연과 writer 병목을 구분하고 PLC CPU·디스크 부담을 제한하기 위함이다. | 승인됨 — 2026-09-10 사용자 Issue 3, 통계 항목·단위·기본 주기·표시 scope 확정. 2026-09-29 순수 Appender와 실제 Collector 비교를 위해 append 통계 추가 |
| CCR-081 | Job Save를 연속 제출하거나 Log Level 같은 별도 설정이 revision을 먼저 증가시키면, 단일 운영자가 유효한 수정을 하는 경우에도 stale revision `JOB_CONFLICT`가 발생할 수 있었다. 또한 PLC Docker `/work` mount의 JSH directory rename `ENOENT`로 완료된 mutation lock이 남아 후속 저장이 계속 충돌할 수 있었다. | Job form의 Save/Create는 평소에 활성화하고 요청을 시작한 즉시부터 완료될 때까지만 비활성화한다. 동기 `savingRef`로 렌더 전 중복 submit도 무시하고 실패하면 버튼을 다시 활성화한다. 외부 PUT의 revision은 정보성 호환 필드로만 받고 저장 충돌 조건으로 사용하지 않는다. Backend는 Job mutation lock 안에서 읽은 최신 server revision의 다음 번호를 발급하고, 동일 config 재요청은 쓰기와 revision 증가 없이 성공한다. Canonical operation lock은 `wx`로 생성하는 `0600` owner JSON 파일로 변경하고 token 확인 뒤 unlink한다. 짧은 acquire/reclaim guard directory는 생성 자체를 lock으로 보지 않고 고정 `owner.json`을 `wx`로 획득하며 file unlink와 best-effort rmdir만 사용한다. Directory rename은 사용하지 않는다. Repository CAS와 Job/package/interface lock의 실제 동시 mutation `JOB_CONFLICT`는 유지한다. | 단일 운영자 LS 패키지에서 사용자 수정을 손실시키지 않으면서, 중복 클릭과 CGI/lifecycle의 실제 경쟁은 각각 FE guard와 Backend lock으로 막고 Docker directory rename 의존성을 제거하기 위함이다. | 승인됨 — 2026-09-10 Issue 4 수정 후, 2026-09-11 revision을 내부 순서 관리로만 사용하고 Save를 요청 중에만 비활성화하는 정책으로 변경. PLC에서 `wx` 동시 생성을 5회 검증해 매회 한 프로세스만 성공함을 확인하고 file lock으로 전환. Neo ZIP installer의 Docker directory rename 수정은 완료됐으나 아직 정식 release 전 |
| CCR-082 | LS Call의 DataCount가 커지면 수천 개 Tag 이름·Signed·Transform 입력이 한꺼번에 DOM에 생성되어 화면이 지나치게 길어지고 브라우저 렌더링 부담이 커졌다. | 전체 `selection.tags` 배열과 저장 형식은 유지하되 선택 Call 화면은 실제 배열 길이를 기준으로 50개씩만 렌더링한다. First/Previous/직접 페이지 입력/Next/Last pager는 Tag 수와 무관하게 항상 표시한다. 페이지 직접 입력은 Enter 또는 blur에 적용하고 유효 범위로 clamp한다. 행 번호와 수정 대상은 전체 배열 인덱스이며 DataCount 감소 시 현재 페이지를 새 마지막 페이지로 보정하고 Call 변경 시 첫 페이지로 초기화한다. CSV Import, validation과 Save는 현재 페이지가 아니라 전체 배열에 적용한다. 페이지 상태는 payload에 저장하지 않으며 generic은 바꾸지 않는다. | 현재 LS 화면 상한뿐 아니라 향후 더 큰 배열에서도 DOM 행 수를 50개로 제한하면서, 페이지 이동 때문에 보이지 않는 Tag 설정이 누락되거나 저장 형식이 달라지지 않게 하기 위함이다. | 승인됨 — 2026-09-11 사용자: 전체 배열 유지·화면 부분 수정·전체 배열 저장, 50개 시작, pager 항상 표시, CSV 전체 배열 적용 확정 |
| CCR-083 | PLC에서 긴 start/stop CGI 요청이 취소되면 operation lock이 남을 수 있는데, Neo JSH 8.5.11의 `process.kill(pid, 0)`는 종료 PID에 Node식 `ESRCH` 예외 대신 code 없는 `GoError: ... os: process already finished` 값을 반환했다. Backend가 이를 살아 있는 PID로 해석해 30초 lease 뒤에도 stale lock을 영구 회수하지 못했고, Side switch의 재클릭은 진행 중 요청을 abort해 이 상태를 만들 수 있었다. | PID probe의 `ESRCH`뿐 아니라 JSH의 명시적 `no such process`·`process already finished` 결과를 종료 PID로 판정하되 그 밖의 code 없는 GoError와 EPERM은 fail-closed로 유지한다. timer 해제 오류가 나도 현재 token의 file lock 제거는 반드시 시도한다. Side의 start/stop은 한 요청이 끝날 때까지 모든 Job switch를 비활성화하고 동기 ref로 렌더 전 재클릭도 무시한다. 정상 작업의 lock은 즉시 해제하고, 취소·비정상 종료 lock은 기존 30초 lease 뒤 자동 회수한다. | 단일 운영 UI의 중복 클릭이 CGI를 중단시켜 영구 `JOB_CONFLICT`를 만들지 않으면서 실제 동시 mutation과 PID 판정 불확실성은 계속 차단하기 위함이다. | 승인됨 — 2026-09-11 PLC `job-1`에서 종료된 PID 4075/4203의 lock과 무기한 409를 재현하고 JSH 반환값을 실측함 |
| CCR-084 | 수천 Tag를 포함한 LS Job JSON을 list, monitoring polling, health, Start/Stop 때마다 JSH가 읽고 검증해 응답이 느리고 CGI lock 보유 시간이 길어졌다. Go daemon runtime checkpoint도 매 cycle 파일을 교체해 hot path에서 불필요한 I/O를 만들었다. | LS의 완전한 설정 authority는 계속 `conf.d/jobs/<name>.json` 하나다. JSH는 저장 마지막에 `conf.d/job-index/<name>.json`이라는 작은 관리 index를 쓰며, full JSON과 index가 모두 있을 때만 등록 완료 Job으로 취급한다. list/health/monitoring/Start/Stop/package lifecycle/Interface·Method 참조는 index를 사용한다. 새 `GET /job/status?name=`은 index의 요약과 daemon service/runtime/last-run을 한 요청으로 반환하고, 편집 `GET /job`과 Tag hierarchy만 full JSON을 읽는다. LS Start/Stop JSH는 Job 설정·DB metadata를 읽지 않고 이름만 Go Unix socket으로 전달하며, Go가 Start/Reload에서 full JSON과 index revision을 검증한다. active Job 파일은 Go만 갱신한다. runtime checkpoint는 memory update 뒤 전용 goroutine이 최대 250ms 단위로 합쳐 쓰고 Start/Stop/Clear에는 즉시 durable write한다. 같은 Job의 Go control은 mutex로 직렬화한다. | 큰 Tag 배열을 관리·polling hot path에서 제거하고, JSH는 관리와 신호 전달만 담당하며 Go reader/writer가 data-plane과 실행 검증을 소유하게 한다. | 승인됨 — 2026-09-11 사용자: Tag 분리 대신 full JSON+작은 index, JSH 관리/Go 실행, 경량 status, checkpoint writer, 하위호환 미지원 확정 |
| CCR-085 | index 도입 이전 Job 또는 저장 중단으로 full JSON만 남은 Job을 자동 해석하면 등록 완료 여부와 revision을 확정할 수 없고 Tag 설정 중복·유실 위험이 있다. | 자동 migration과 이전 형식 하위호환은 제공하지 않는다. full JSON만 있으면 list에서 숨기고 직접 조회는 `JOB_INVALID_CONFIG`와 `This Job configuration cannot be read. Recreate the Job before continuing.`을 표시한다. 같은 이름 Create는 lock 안에서 orphan full/index를 정리하고 새 Job으로 만든다. Create/Update는 full JSON을 원자 저장한 뒤 index를 마지막에 저장한다. Update는 먼저 기존 index를 제거하므로 중단 상태는 full-only가 된다. Delete는 full을 먼저 지우고 index를 지운다. index-only 항목은 canonical full이 없으면 list에서 무시한다. 테스트·개발 배포 전에는 기존 Job을 모두 지우고 다시 생성한다. | 불완전 저장을 정상 Job으로 오인하지 않고 복잡한 migration 코드 없이 명확한 commit marker를 유지하기 위함이다. | 승인됨 — 2026-09-11 사용자: 개발 단계이므로 기존 Job 삭제·재생성, orphan same-name Create는 이전 원본 삭제 확정 |
| CCR-086 | CCR-085의 Update는 새 index를 쓰기 전에 기존 index를 삭제했고, FE도 편집 경로가 바뀌면 진행 중 PUT을 abort했다. 저장 직후 다른 Job을 고르는 특정 타이밍에 CGI가 중단되면 canonical Job만 남아 이후 `Job was not found.` 또는 등록 누락이 발생할 수 있었다. | Job Save/Create가 시작되면 Side와 Main은 메모리 기반 15초 save lease를 공유한다. 저장 중 선택한 Job은 마지막 한 건을 보류하고 저장 종료 뒤 연다. lease가 만료되면 화면 잠금을 자동 해제하고 목록을 다시 읽으며, 저장 PUT 자체는 경로 전환이나 form unmount로 abort하지 않고 늦은 화면 반영만 무시한다. Backend Update와 Log Level Update는 기존 index를 지우지 않고 canonical full JSON을 원자 저장한 뒤 index를 원자 덮어쓴다. index 기록이 실패하면 이전 index가 남아 Job 등록은 유지되고, 같은 config 저장을 재시도하면 revision을 올리지 않고 stale/invalid index를 canonical document에서 복구한다. 이전부터 index가 전혀 없는 full-only Job은 계속 CCR-085의 미지원 형식으로 처리한다. | UI 잠금은 사용자 실수를 줄이는 보조 수단일 뿐 브라우저 종료·네트워크 단절을 막을 수 없다. 기존 index를 보존하면 CGI가 어느 지점에서 끝나도 Job 이름이 사라지지 않고, idempotent 재시도로 canonical/index를 수렴시킬 수 있다. 단위 테스트에서 index write 실패 뒤 canonical revision 2·기존 index revision 1·상세 조회 가능 상태와 동일 저장 재시도 후 index revision 2 복구를 확인했다. | 승인됨 — 2026-09-14 사용자: 저장 중 선택의 영구 잠금 위험을 지적한 뒤, 요청 계속 실행·보류 선택·시간 제한 잠금·Backend 안전장치 구조에 “이 구조가 맞을 것 같다. 이렇게 수정” 승인 |
| CCR-087 | LS writer는 첫 Batch를 받은 뒤에야 native Appender를 연결했다. `%MB0` 4,096 Byte, 12ms 단독 시험에서 시작 구간 queue가 64까지 차고 queue-full skip 38회가 발생했다. `Appender.Connect`와 첫 durable flush만 선행한 신규 TAG 재시험에서도 queue-full skip 11회가 남았지만 같은 TAG 재시작은 0회여서, 실제 원인은 첫 DATA append가 수행하는 대량 TAG 자동 등록임을 확인했다. | logical Job Start의 writer 준비 단계에서 `Connect`, column/batch policy 설정 후 Table METADATA의 기존 TAG 이름을 한 번 읽는다. Job의 unique TAG 중 누락된 이름만 prepared `INSERT INTO <table> METADATA (<primary>) VALUES (?)`로 명시 등록한다. 기존 이름은 건너뛰고 여러 Job의 등록은 단일 writer가 직렬화한다. 준비·조회·등록 실패 시 Job은 stopped 상태를 유지한다. 그 뒤 첫 epoch-aligned 실제 batch를 append하고 즉시 durable flush할 때까지 반복 schedule을 열지 않는다. dummy row와 고정 sleep은 사용하지 않는다. | 대량 신규 TAG의 one-time 비용을 bounded queue로 흡수하다 데이터를 버리지 않고, TAG 등록 완료를 reader 시작의 명시적 선행조건으로 만들기 위함이다. Appender 소유권은 계속 단일 writer에 있고 steady-state queue-full은 기존 통계로 탐지한다. | 승인됨 — 2026-09-15 사용자: 비교시험 결과 확인 후 “신규 Tag라면 Tag를 먼저 등록하고 데이터 입력” 방침 승인. PLC 8.5.11 신규 TAG 4,096개/12ms 112초 시험에서 6,998 cycle·28,663,808 rows, queue-full 0; 2 Job 동시 수집에서도 각 queue-full 0 확인 |
| CCR-088 | CCR-087의 동기 준비는 신규 TAG 4,096개에서 약 5초 동안 Start 요청을 붙잡고, TAG SQL 등록을 단일 writer 안에서 수행하여 이미 수집 중인 다른 Job의 append까지 정지시킬 수 있었다. 준비 중 Monitoring은 이전 `LAST RUN`만 보여 요청이 진행 중인지 알기 어려웠다. | LS Start는 설정 검증, desired-active 저장, runtime `starting` checkpoint까지만 기다린 뒤 성공을 반환한다. 백그라운드 goroutine이 Appender 준비와 누락 TAG 등록을 마치면 `running`으로 바꾸고 reader를 시작한다. TAG 등록은 별도 SQL connection에서 `(server, table)`별로 직렬화하여 단일 Appender writer를 막지 않는다. `starting` 중 Stop은 context를 취소하며, 실패는 desired-active를 제거하고 `failed/stateDetail`에 실제 사유를 남긴다. FE는 `STARTING — Preparing tags…`와 spinner를 표시하고 1초 polling하며 Start/Edit/Delete를 막되 Stop은 허용한다. `LAST RUN` 시각은 실제 read/store 전에는 갱신하지 않는다. 프로그램은 별도의 “로그 확인” 안내를 표시하지 않는다. | 긴 초기화를 HTTP/CGI 요청 수명과 분리하면서도 TAG 준비 전 read 금지 계약을 유지하고, 신규 Job 준비가 기존 Job의 writer와 queue에 영향을 주지 않도록 하기 위함이다. | 승인·PLC 검증 완료 — 2026-09-15 사용자 방침 확정. Neo 8.5.11 PLC에서 신규 TAG 4,096개 Start는 0.383초에 `STARTING`을 반환하고 약 1초 뒤 `RUNNING`이 됐다. 준비 중 기존 323 TAG Job의 `lastStoredAt`은 계속 증가했고 양쪽 `queueSkipped`는 0이었다. `STARTING` 직후 Stop은 0.355초에 성공하여 `STOPPED`, `lastRun=null`, active checkpoint 제외가 유지됐다. Neo 컨테이너 재시작 뒤 active Job은 단일 collector process에서 자동 복구되어 저장을 재개했다. |
| CCR-089 | LS Tag는 unsigned 정수와 선택적 two's-complement만 지원해 PLC 메모리에 저장된 IEEE-754 REAL/LREAL 비트 패턴을 수치로 복구할 수 없었다. 또한 ordinary batch마다 다음 Flush까지 기다리는 goroutine을 생성하여 짧은 interval에서 Job당 약 `flushInterval/interval`개의 대기 goroutine과 stack을 유지했다. 별도로 `htop`이 Neo와 Collector의 OS thread를 서로 다른 PID/TID 행으로 표시하여 실제 process 중복처럼 보이는 진단 혼선도 있었다. | Tag에 주소 타입과 일치하는 `conversion`을 저장한다. B/W/D/L의 기본은 `BYTE2INT/WORD2INT/DWORD2INT/LWORD2INT`이고, D/L은 `DWORD2REAL/LWORD2LREAL`도 선택할 수 있다. INT는 `signed`에 따라 unsigned 또는 bit-width two's-complement로 해석하고 REAL/LREAL은 unsigned 원본 bit를 IEEE-754로 재해석하며 Signed를 false로 정규화한다. 변환 뒤 bias/multiplier를 적용한다. Writer는 ordinary batch의 완료 처리와 drain reference 해제를 직접 수행하여 per-cycle waiter goroutine을 제거한다. 첫 durable priming batch만 동기 결과 channel을 유지한다. Process 검증은 htop 행이 아니라 TGID/PPID와 실제 task 수를 기준으로 한다. | PLC는 모든 값을 unsigned JSON integer로 전송하므로 주소의 실제 저장 형식에 따른 복원이 필요하다. 단일 writer 구조를 유지하면서 대기 goroutine 누적만 제거하면 짧은 interval의 메모리·scheduler 부담을 낮추고 Stop drain 계약도 보존한다. | 승인됨 — 2026-09-29 사용자: BYTE/WORD/DWORD/LWORD 변환 목록, INT 기본, Signed 독립 의미, REAL/LREAL IEEE-754 bit 해석 및 충분한 자원 테스트 요청 |
| CCR-090 | Queue row마다 TAG 문자열을 반복 보관·조회했고 256-batch queue는 수 초의 간헐적 Appender 정지를 흡수하기에 여유가 작았다. 개발용 성능 로그도 원인 판별에 필요하지 않은 min/p50과 test generator 시간을 계속 기록했다. | daemon lifetime 동안 append-only TAG registry를 유지하고 Job load 시 각 Tag에 안정적인 숫자 index를 부여한다. Queue row는 index·time·value만 보관하고 writer가 C appender의 cached TAG index로 직접 변환한다. 신규 Job TAG 등록 중에도 기존 batch가 요구하는 최대 index까지만 확인하여 기존 수집을 막지 않는다. 기본 queue는 payload를 미리 만들지 않는 512개의 batch pointer channel로 확대한다. Job 성능 summary는 DBus avg/p99/max, parse avg/max, reader total p99/max와 skip/error만, writer summary는 queue depth, busy ratio, append avg/p99/max, flush max, durable p99/max만 기록하며 raw cycle log는 만들지 않는다. | 문자열 복사·map lookup과 고정 payload 메모리를 줄이면서 10ms Job 기준 약 5.12초의 writer 정지를 흡수하고, PLC 저장공간에는 병목 판별에 필요한 집계만 남기기 위함이다. | 승인됨 — 2026-09-30 사용자: TAG index 보관, queue 512, C memory leak 점검, 운영 통계 정리와 장시간 검증 방침 확정 |
| CCR-091 | reader는 Call마다 decode 행 배열을 만든 뒤 Job 전체 배열로 다시 복사했고, Queue full도 DBus read·parse·변환이 끝난 뒤 확인했다. 성공한 batch의 큰 행 배열은 native append가 동기 소비를 끝냈어도 다음 주기 Flush까지 pending 목록에 남았다. | Job Start에서 Call별 offset/count/codec/TAG index layout을 한 번 계산한다. Job마다 전체 cycle 크기의 row buffer 4개를 미리 만들고, writer stall 시 비차단 방식으로 늘리되 반환 후 최대 32개만 보관한다. reader는 Queue의 빈 batch slot을 먼저 비차단 선점하고 실패하면 DBus를 호출하거나 버퍼를 빌리지 않은 채 queue-full skip으로 기록한다. 성공하면 하나의 Job buffer에 모든 Call segment를 직접 채워 복사 없이 Queue로 소유권을 넘긴다. writer는 dequeue 즉시 Queue slot을 반환하고 native append가 끝나는 즉시 row buffer의 Time/Value 참조를 지운 뒤 Pool에 반환한다. Flush pending에는 row count와 완료 metadata만 남긴다. read/parse/enqueue/prepare/append 오류와 cancel/stop 경로는 `sync.Once` lease로 slot과 buffer를 정확히 한 번 반환한다. Stop은 in-flight/queued writer 작업을 drain한 뒤 Pool을 닫고 비우며 늦은 반환은 보관하지 않는다. TEST source도 같은 layout, transform, Pool, Queue, append 경로를 사용한다. | Queue가 이미 포화된 상황에서 버릴 PLC 데이터를 읽는 CPU/DBus/할당 비용을 없애고, 4,096행 주기 수집의 반복 배열 할당·복사와 Flush 대기 메모리를 줄이면서 기존 skip·single-writer·Stop drain 계약을 유지하기 위함이다. | 승인됨 — 2026-10-01 사용자: Job당 초기 4/최대 32 buffer pool, 부족 시 임시 생성, Queue slot 선점 후 read, 오류·Stop·Pool 수명 검증 방침 승인 |
| CCR-092 | 실행 중 여러 LS Job이 공유 Database profile을 A Table에서 B Table로 바꾸면 JSH가 Job을 순차 reload했다. 먼저 B로 준비되는 Job과 아직 A batch를 내는 Job이 shared writer의 appender를 서로 전환하면서 B의 TAG 준비가 `machcli appender closed while registering TAGs`로 실패할 수 있었다. | LS의 `PUT /db/server`는 desired-active 목록과 daemon runtime의 `starting`/`running`/`stopping` 상태를 합쳐 확인하며 하나라도 있으면 HTTP 409 `LS_DATABASE_JOBS_NOT_STOPPED`와 `details.jobs`로 차단한다. `restartRunningJobs` 같은 우회 입력은 인정하지 않고 Job 자동 reload도 하지 않는다. FE는 같은 상태 또는 상태 확인 불가 Job이 있으면 Edit/Update를 비활성화하고 `Stop all Jobs before editing Database settings.`를 표시한다. Backend에서는 Database 저장과 LS Job Start가 같은 file-based 전역 잠금을 `Database 잠금 -> Job 잠금` 순서로 사용하고, 잠금을 profile 저장·snapshot 반영 또는 Job start 상태 확인이 끝날 때까지 유지한다. 따라서 화면을 연 뒤 Job이 시작되거나 저장 직전 두 번째 상태 검사 직후 Start가 들어오는 경우도 둘 중 하나만 진행된다. 모든 Job이 정지돼도 shared collector service 자체는 계속 실행할 수 있다. | Table 전환은 shared native appender와 모든 reader가 함께 바뀌는 전역 변경이다. 순차 reload보다 명시적인 전체 Job Stop 경계를 사용하면 이전 Table batch가 drain된 뒤 profile을 안전하게 바꿀 수 있고, 화면 검사는 편의 기능으로 두되 Backend가 저장 시 최종 검증한다. | 승인됨 — 2026-10-01 사용자: Database 수정은 모든 Job Stop 상태에서만 허용하고 FE 선차단과 Backend 저장 검증을 함께 적용 |
| CCR-093 | LS Database profile의 Default Table을 존재하지 않는 이름으로 바꾸면 기존 Job은 새 mapping을 사용하지만 Table 생성은 Job 저장에서만 수행되어, Job을 다시 편집하지 않고 Start하면 일반 `CONTROLLER_OPERATION_FAILED`로 끝났다. | 모든 Job이 정지된 LS `PUT /db/server`에서 등록 Job이 하나 이상이면 새 연결정보로 Default Table을 먼저 조회한다. 없으면 `NAME VARCHAR(100) PRIMARY KEY`, `TIME DATETIME BASETIME`, `VALUE DOUBLE SUMMARIZED`만 가진 TAG Table을 생성하고, 있으면 TAG/primary/basetime/설정 VALUE 숫자 column을 검증하되 schema는 바꾸지 않는다. 생성·검증 뒤 Job 상태를 다시 확인하고 계속 모두 정지된 경우에만 profile을 저장하며 LS `stringValueColumn`은 항상 빈 문자열이다. 등록 Job이 없으면 생성 기준이 없으므로 profile만 저장하고 최초 Job Create가 같은 규칙으로 생성한다. Start는 Table을 만들지 않는다. Table 전환 후 TAG metadata는 새 Table 기준으로 Job Start 준비 단계에서 다시 확인·등록한다. | Profile 변경만으로 기존 Job의 실제 저장 대상이 바뀌므로, 사용자가 모든 Job을 다시 편집하지 않아도 새 대상이 준비되어야 한다. 반대로 profile 저장 실패가 기존 정상 설정을 덮어쓰거나 문자열 미지원 LS schema에 `STR_VALUE`를 만들면 안 된다. | 승인됨 — 2026-10-01 사용자: Default Table 설정 시 Job이 있으면 생성, Job이 없으면 최초 Job 추가 시 생성, LS는 STR_VALUE 미사용, Table 전환 시 TAG 재준비 방침 확정 |
| CCR-094 | 20ms Job에서 `readerTotalUs.max`가 20ms 미만인데도 간헐적으로 `overIntervalCount=1`이 기록되어 timer wake, goroutine dispatch, reader 또는 성능 로그 I/O 중 어느 구간이 다음 경계를 넘겼는지 구분할 수 없었다. 기존 1,000-sample summary는 reader의 busy flag를 해제하기 전에 동기 파일 open/write/close를 수행하므로 느린 로그 저장 자체가 다음 주기를 막을 수도 있었다. | 각 예정 실행에서 epoch-aligned `scheduledAt`, timer handler의 `wakeAt`, 실제 reader goroutine의 `startedAt`을 monotonic duration으로 비교한다. 1,000회 Job summary에 timer wake p50/p99/max, dispatch p99/max, reader start p99/max, 1/3/5ms 이상 지연 count, clock anomaly count, wake/start sample 수를 microsecond 단위로 추가한다. 정상 timer는 조기 실행하지 않으므로 음수 지연은 성능 분포에 넣지 않고 anomaly로만 센다. 성능 summary 파일 기록은 capacity 64의 전용 logger goroutine으로 넘기며 Job Stop과 daemon shutdown은 barrier로 이미 생성된 summary를 모두 기록한 뒤 완료한다. per-cycle raw log는 만들지 않는다. | 실제 PLC 계측에서 TEST source의 timer wake는 p99 약 1.06ms·dispatch 최대 122µs로 scheduler가 정상인 반면, 4,096-byte DBus는 최대 약 460ms로 실제 overrun을 만들었다. 계측 구간을 분리하고 주기 경로에서 로그 파일 I/O를 제거하면 원인을 잘못 판단하거나 진단 로그가 스스로 skip을 만드는 일을 막을 수 있다. | 승인됨 — 2026-10-02 사용자: scheduler 정확성 우선 검증, 1/3/5ms 지연 count와 p99/max 기록, DBUS 없는 TEST와 실제 수집 비교, 확인된 원인 개선 후 장기 테스트 요청 |
| CCR-095 | LS Job 생성·수정의 Method Call 상세 상단에 고정 `ls-plc-device · get-device-data` 식별자가 표시됐다(CCR-059). | 생성·수정 공용 fixed Call 편집기에서 해당 표시 문구만 제거한다. Test Call·삭제 버튼의 우측 정렬, 실제 Interface/Method ID와 Call/Tag 설정·저장·호출은 유지한다. | 고정 Method 식별자 문구를 생략하여 화면을 간결하게 하려는 요청이다. API/설정 schema와 수집 기능은 바꾸지 않는다. | 승인됨 — 2026-10-13 사용자 두 항목 수정 계획 확인 후 “그럼 시작해” |
| CCR-096 | Job 성능 summary는 reader total `p99/max`만 기록하여 최소값 및 reader 극값 회차의 DBus 시간과의 관계를 확인할 수 없었다(CCR-090). | `readerTotalUs[min=1100(dbus=1000) p99=1365 max=1743(dbus=1200)]`처럼 min을 추가하고 min/max 각 회차의 합산 DBus 시간을 함께 기록한다. μs 동률은 첫 표본, DBus 미계측은 `n/a`, 실측 0μs는 `0`으로 구분한다. 표본 없는 window는 기존 p99/max=0 정책과 min=0·대응 DBus=n/a를 사용한다. 기존 sample/계측 경계/skip 의미/비동기 logger와 writer 통계는 유지한다. | reader total의 최소·최대 회차가 DBus 응답 때문인지 비교하기 위함이다. 독립 DBus 분포의 min/max를 붙이지 않고 같은 회차의 값만 고정 크기 메타데이터로 보관한다. | 승인됨 — 2026-10-13 사용자 같은 회차 DBus 시간을 붙인 min/max 형식 요청 및 계획 확인 후 실행 승인 |
| CCR-097 | LS Job은 현재 Go timer만 사용하고 FE에서 대기 방식을 선택할 수 없었다. | LS `schedule.useAbsoluteTimer:boolean`을 추가한다. 누락된 기존 Job은 false다. 내부 `ls.timer`의 `showAbsoluteTimerOption:true`, `defaultUseAbsoluteTimer:false`는 읽기 전용 Settings `timerPolicy`로 제공한다. 신규 Job만 내부 기본값을 적용하며, 체크박스 숨김은 기존 선택값을 바꾸지 않는다. false는 기존 epoch-aligned Go timer, true는 Linux/amd64 CLOCK_MONOTONIC 절대시각 timerfd와 취소 FD를 사용한다. 최초 경계는 기존 epoch에 정렬하고 이후 monotonic interval을 유지한다. 밀린 경계를 몰아서 실행하지 않으며 Stop은 대기를 즉시 취소한다. | 실제 장비 부하에 따라 두 방식을 비교·선택하기 위함이다. 낮은 부하의 지터 개선 가능성이 고부하의 개선을 보장하지는 않는다. | 승인됨 — 2026-10-19 사용자 Boolean Job key, 내부 기본값/노출 정책과 구현 계획 승인 후 “플랜대로 작업 시작해” |
| CCR-098 | reader total은 Queue 예약·plan/buffer 준비·DBus 연결 시간을 제외했고, summary의 개별 최대값만으로 skip을 발생시킨 Reader를 확인할 수 없었다. | LS reader total은 Reader 진입부터 Queue 인계까지 측정하여 준비 구간도 포함하고 Writer/Flush 대기는 제외한다. busy 판정 해제 뒤 성능 표본을 전달한다. 내부 `ls.performance.overrunDetailEnabled` 기본 true에서 summary에 가장 최근에 완료된 blocked Reader 하나의 `lastOverrun`을 추가한다. Reader별 skip 수, 마지막 skip 예정시각, Reader의 wake/start 지연, 마지막 skipped tick의 wake 지연, 동일 Reader의 total/DBus/parse 시간을 함께 기록한다. 상세 배열이나 원시 cycle log는 만들지 않는다. Queue full과 기존 skip count 의미는 유지한다. | 독립적인 최대값을 원인처럼 조합하지 않고 동일 실행의 지연을 확인하며 PLC의 메모리·로그를 제한하기 위함이다. | 승인됨 — 2026-10-19 사용자 Reader의 빠진 시간 포함, 직전 정보 하나만 보관하도록 계획 단순화 후 작업 승인 |
| CCR-099 | LS에는 OS 스케줄링 정책의 내부 설정이 없었고, Timer/Reader FIFO 및 일반 Collector thread nice 조정은 실험 모듈에서만 검증했다. | `ls.scheduler`에 `mode:conditional`, `fifoPriority:50`, `nice:-10`, `gomaxprocs:0`을 둔다. `off`는 우선순위 미적용, `conditional`은 Docker와 제한된 cgroup cpuset을 확인한 경우만 적용, `force`는 환경과 관계없이 시도하고 실패를 명확히 반환한다. RT 커널 여부는 적용 조건이 아니다. 숫자는 FIFO 0..99(0=일반 정책), nice -20..19, GOMAXPROCS 0..64(0=Go 기본, 64=패키지 운영 상한)로 보정하고 요청값과 적용값을 기록한다. 변경은 서비스 재시작 때 적용하며 FE/API에는 노출하지 않는다. 부트스트랩은 같은 PID의 exec로 nice를 새 Go 런타임 전체에 상속하고 각 Reader는 자신의 잠긴 OS thread에 FIFO를 설정·확인·복원한다. 조건/권한 확인 실패는 conditional에서 일반 실행으로 남기며 force에서는 시작 오류다. | PLC 실험에서 Timer 만료 뒤 Go `sched.lock` 대기를 확인했고 일반 스레드 nice 조정으로 긴 지연이 감소했다. 장비별 성능을 보장하는 설정이 아니며 권한·지원 여부·실제 적용값 확인만 제품 책임 범위다. Docker 인수 자체가 컨테이너 안에 공개되지 않는 cgroup v1 전체 CPU/불명확한 경우는 조건부 미적용한다. | 승인됨 — 2026-10-26 사용자 3단계 모드와 조건부 기본값, RT/비RT 동일 적용 원칙, 재시작·범위 보정 로그·소스 주석/Collector README 설명 합의 후 “그럼 진행해” |
| CCR-100 | Timer handler는 cycle마다 별도 Reader goroutine을 생성했고 dispatch 지연과 준비된 통계 처리도 주기 진입을 늦출 수 있었다. 직렬 실험은 기존 busy flag skip을 그대로 사용하면 실제 예약 누락을 표시하지 못했다. | LS의 두 Timer 모두 같은 Job goroutine에서 대기·read/parse·Queue 인계를 수행하고 writer는 계속 분리한다. Timer가 다음 미래 경계를 선택하며 실제로 건너뛴 예약 수를 직접 반환해 read skip에 더한다. Queue full skip은 별도 subset이며 합계/clear/시작 reset은 유지한다. 밀린 실행은 재생하지 않는다. 초기 durable priming 때문에 건너뛴 경계는 종전처럼 정상 read skip에 포함하지 않는다. wake/start 표본은 실제 반환·진입만 집계하며 가상의 wake를 만들지 않는다. 상세는 직전 완료 Reader와 마지막 누락 경계를 연결하되 실제 wake가 없는 skipped tick의 지연은 n/a, 발견 지연은 별도로 기록한다. 통계 집계는 read/Queue 인계 뒤 수행하고 Stop은 진행 중 read와 이미 인계한 Queue의 drain을 기다린다. | 동일 goroutine 실험에서 dispatch 지연이 감소했다. 직렬 전환에서도 실제 누락 수를 숨기지 않고 기존 Queue 소유권·정지 보장·고정 메모리 로그 정책을 유지해야 한다. | 승인됨 — 2026-10-26 사용자 동일 goroutine/CPU 공유 기준 개선과 제품 통합·skip/Stop/Queue drain 검증 계획 확인 후 작업 승인 |
| CCR-101 | DOUBLE writer 변환은 정수 값을 다시 interface로 boxing한 뒤 즉시 C double로 풀어 per-row 임시 할당을 만들었다. | DOUBLE 경로는 검증된 구체적 float64 값을 C buffer에 직접 저장하여 재boxing을 없앤다. 다른 컬럼 형식, 유효성 오류, signed/REAL 변환, append/flush 의미는 그대로 유지한다. 실험 flag·tracing·raw blocking syscall 우회는 제품에 포함하지 않는다. | 동일 수치 bit와 오류를 유지하며 일반 Go 스레드의 할당/GC 부담을 줄이기 위함이다. | 승인됨 — 2026-10-26 개선 후보 실험 결과를 바탕으로 제품 코드 통합 후 단계별 검증 진행 승인 |
| CCR-102 | LS 배포판의 DBus destination은 `ls.plc`로 고정되어 다른 PLC 서비스명에서 수집할 수 없었다. | LS Job의 `dbusDestination`을 Job Configuration에서 `ls.plc` 또는 `high.ls.plc`로 선택한다. 미설정 기존 Job은 `ls.plc`다. 선택값을 해당 Job의 Task Period 조회, Test Call, Go Collector의 GetDeviceData 호출에 적용한다. PLC introspection 결과에 따라 DBus interface 이름 `ls.plc.device`/`ls.plc.program`과 object path는 두 destination에서 유지한다. 변경하려면 Job을 중지하고 저장한 뒤 재시작한다. | 동일 LS Method를 다른 DBus 서비스명으로 제공하는 PLC에서 수집 경로와 설정 조회 경로를 일치시키기 위함이다. 기존 설치는 별도 변경 없이 `ls.plc`를 계속 쓴다. | 승인됨 — 2026-10-30 사용자: `high.ls.plc`를 추가하고 설정에서 선택해 사용하도록 요청 |
| CCR-103 | 테스트 PLC에서는 `high.ls.plc` 서비스도 `ls.plc.device`/`ls.plc.program` Interface를 제공하지만 다른 PLC의 Interface prefix는 확인되지 않았다. | LS Job에 `dbusInterfacePrefix`를 추가하고 `ls.plc`(기본) 또는 `high.ls.plc`를 서비스명과 독립적으로 선택한다. Task Period, Test Call, Go Reader가 선택한 prefix로 Method 이름을 구성한다. 기존 Job의 누락값은 `ls.plc`이며 object path는 유지한다. | 장비별 DBus 서비스명과 Interface 이름의 조합을 재빌드 없이 시험하기 위함이다. | 승인됨 — 2026-10-30 사용자: Interface prefix도 선택하고 기본값을 `ls.plc`로 지정 |
| CCR-104 | CCR-103은 Interface prefix를 두 값으로 제한하여 현장 장비의 실제 이름이 다르면 다시 빌드해야 한다. | LS Job Configuration의 Interface prefix를 자유 입력으로 바꾸고, 유효한 DBus 이름(최대 247 ASCII 바이트)만 저장한다. 기본값 `ls.plc`, 서비스명 선택, object path와 기존 Job 기본값은 유지한다. | 장비별 Interface 이름을 FE에서 직접 수정해 시험하기 위함이다. | 승인됨 — 2026-10-30 사용자: FE에서 Interface prefix를 input으로 수정하도록 요청 |
| CCR-105 | 서비스명 선택지가 두 개로 제한되고 Job Configuration의 일반 입력 사이에 섞여 시험 설정을 바꾸기 불편하다. | LS Job Configuration 하단에 `DBUS TEST SETTINGS` 영역을 두고 Service Name과 Interface Prefix를 각각 자유 입력으로 제공한다. Service Name은 유효한 DBus bus name(최대 255 ASCII 바이트), prefix는 CCR-104의 규칙을 따른다. 두 필드의 기본값은 `ls.plc`이고 Job별 저장·Task Period 조회·Test Call·Go Reader 경로는 유지한다. | 개발 단계에서 장비별 서비스명과 Interface 조합을 빌드 없이 시험하기 위함이다. | 승인됨 — 2026-10-30 사용자: 두 입력을 하단에 분리하고 서비스명도 직접 입력하도록 요청 |
| CCR-106 | 자유 입력 DBus 이름에 대한 Apply 확인이 없었다. | Service Name 또는 Interface Prefix가 공백이면 Apply를 거부하고 항목을 안내한다. 유효한 이름 중 `ls.plc`·`high.ls.plc` 이외의 값은 해당 항목 모두를 하나의 확인창에 표시하며 사용자 동의 후만 적용한다. 취소하면 입력값을 유지한다. 실제 Job 저장은 기존 Create/Save 흐름을 따른다. | 테스트용 이름의 오입력을 확인하고 두 항목의 경고를 한 번에 처리하기 위함이다. | 승인됨 — 2026-10-30 사용자 Apply의 공백 거부 및 비표준 값 일괄 확인 요청 |

CCR-108 저장 로그 기본 보기 — 승인됨, 2026-11-10 사용자 요청: Log Viewer의
최초 진입 및 파일 선택 시 기본 보기를 Content(처음 200줄)에서 Tail(마지막 200줄)로
바꾼다. 같은 이름의 Job 로그가 기존 파일에 이어 기록될 때 오래된 첫 페이지를
최신 로그로 오해하지 않게 하기 위함이다. Content와 All의 기존 API·읽기 상한은
유지한다. All은 선택 파일 전체이며 회전 파일은 목록에서 따로 선택한다. 공개 API와
Collector에는 변경이 없고, PLC의 기존 로그 및 수집 상태도 변경하지 않는다.

CCR-109 writer summary 문구 간소화 — 승인됨, 2026-11-10 사용자 요청: 기존
`scope=shared writer summary;`에서 `scope=shared`를 제거하여 `writer summary;`로
기록한다. writer가 모든 Job에 공유된다는 의미, 각 통계의 계산·단위·기록 주기와
기록 대상 Job 로그는 유지한다. 중복 scope 표기를 줄이는 LS 로그 문구 변경이며
공개 API, Job summary와 수집·저장 동작에는 변경이 없다. CCR-080의 scope 문구만
이 결정으로 대체한다.

CCR-110 저장 로그 스크롤 — 승인됨, 2026-11-10 사용자 요청: Tail 읽기가 성공하여
내용이 반영되면 Log Viewer의 Main 스크롤을 맨 아래로 이동한다. 같은 내용을 다시
읽어도 적용한다. 선택 Job의 로그 본문 아래 오른쪽에 Top 버튼을 제공하여 로그
페이지의 맨 위로 돌아가게 한다. 기존 파일 선택·Content/All/Tail 읽기와 API, 다른
패널의 스크롤 및 수집 동작은 유지한다.

CCR-111 Podman 조건부 스케줄링 — 승인됨, 2026-11-18 사용자 요청:
“podman에서도 conditional 적용되게 해야할 것 같다”, 브랜치 확인 후 “여기서 작업하자.”
이전 CCR-099는 `conditional`에서 Docker와 제한된 cgroup cpuset을 모두 요구했다.
새 계약은 LS C++에서 Docker 또는 Podman을 확인하고 제한된 cpuset과 적용 권한을
검증한다. Podman은 빈 파일일 수도 있는 `/run/.containerenv` 또는 `/libpod/`,
`/libpod-...` cgroup 경로로 식별한다. marker/cgroup runtime 식별만으로 우선순위를
적용하지 않는다. cpuset이 상속·전체 CPU·불명확하거나 권한 적용이 실패하면 기존처럼
일반 실행과 사유 로그를 유지한다. `off`/`force`, 숫자 범위, RT 커널 비필수, CPU 자동
검출, FIFO Reader 범위, 서비스 재시작 전용 설정, 공개 API/Job schema/FE는 유지한다.
시작 로그에 기존 `docker`와 별도 `podman` flag를 남긴다. 새 PLC의 Podman 5.0.3에서
빈 marker와 libpod cgroup, CPU 10~11, SYS_NICE를 확인했으나 종전 실행파일은
`docker=false`여서 조건부 대상에서 제외했다. 당시 운영 NG의 원인이라는 가설은
원본 로그 없이 확정하지 않는다. 로컬 cgroup v1/v2 및 실패 조건 회귀와 실제 PLC의
conditional 적용·수집 검증은 구현 후 확인하며 rootless 권한 성공이나 장비별 지터
상한을 일괄 보장하지 않는다. 보관 중인 Go와 generic은 이번 수정 범위가 아니다.

CCR-112 LS writer queue 상한 확대 — 승인됨, 2026-11-18 사용자:
“queue 최대 크기가 1024 였던 걸로 기억하는데 최대 크기를 좀 늘리자.”
이전 JSH settings 검증과 C++ policy loader는 1~1,024 batch만 허용했다.
새 허용 범위는 1~4,096 batch이며 두 경로를 함께 변경한다. 기본값 512와 기존
장비의 설정값은 자동 변경하지 않는다. 하나의 batch는 한 Job cycle의 모든 Call
결과이며 queue는 모든 Job이 공유한다. 기존 queue-full 전 DBUS skip, buffer lease
소유권, Stop drain, 주기 Flush 및 서비스 재시작 적용 정책은 유지한다. capacity만큼
데이터 buffer를 미리 만들지는 않지만 Linux/amd64에서 4,096행 batch는 row payload
약 192KiB이므로 4,096 batch가 쌓이면 payload만 약 768MiB다. queue 확대는 일시적인
writer 정지 흡수이며 지속 입력률 개선이나 무누락 보장을 뜻하지 않는다. Go 보관
소스와 generic 전용 경로, FE/API/Job schema는 변경하지 않는다.

CCR-113 LS writer queue 운영 상한 해제 — 승인됨, 2026-11-23 사용자:
“queue 최대크기 제한을 없애던지, 아주 크게하자. 우리가 테스트해서 지정할 거여서
우리가 조심하면 된다.” 이전 CCR-112의 1~4,096 batch 범위를 LS C++의 queue
depth/capacity 정수 표현 범위인 1~2,147,483,647 batch로 확대한다. JSH 검증과
C++ policy loader를 함께 변경하며, 초과·음수·0·비정수 설정의 기존 실패/fallback
정책은 유지한다. 실제 운영 capacity는 내부 settings.json에서 정하고, 기본값512와
기존 장비 설정은 자동 변경하지 않는다. 전체 용량을 미리 할당하지 않으며 실제
queue 적재 시에만 row buffer가 증가한다. queue-full skip, buffer 소유권·반환,
Stop drain, Flush, FE/API/Job schema 및 보관 중인 Go/generic 동작은 변경하지 않는다.
큰 상한을 설정한 뒤의 무손실 성능이나 메모리 소비를 사전 보장하는 변경은 아니다.
Append 완료 후 반환된 buffer 중 Job당 최대32개는 pool에 보관하고 나머지는 해제한다.
allocator의 OS 메모리 반환 시점과 buffer 소유권 해제는 구분하며 RSS 감소를 강제하지 않는다.

CCR-061 배포 기준 재확인 — 2026-10-13 사용자: 별도 지시가 없으면 현재 수정·검증·
커밋 산출물은 LS 기준이다. generic은 향후 사용을 위한 source 보관 대상으로만 두고
이번 작업에서 전용 수정/검증하지 않는다. 커밋 전에는 `npm run build -- --target=ls`를
명시하고 LS 완성 package를 generic으로 되돌리지 않는다. 이는 CCR-053의 generic
커밋 제한을 대체한다. 인자 없는 build 명령의 기존 generic 선택 동작 자체는 바꾸지 않는다.

CCR-094 구현 보완 — 2026-10-06 사용자 “1번만 개선” 승인: Job 성능 summary의 완성된
sample window는 배열 복제 없이 기존 logger goroutine으로 소유권을 이전한다. logger가
p99 계산과 문자열 생성까지 수행한다. 로그 필드, 계측 경계, skip 의미, capacity 64의
lossless queue와 Stop/shutdown barrier는 그대로 유지한다. 통계를 임의 폐기하지 않으며
로그 queue 포화 시 backpressure는 남는다. reader worker 유지나 native timer 변경은
이번 범위에서 제외한다. 작은 reader total만으로 timer 지연을 확정하지 않는다.

CCR-060의 초기값 계약에 따라 새 LS Call을 만들 때는 `%MB0`과 DataCount `1`만
저장하지 않고, 같은 자동 생성 규칙으로 Tag `MB0` 한 개도 즉시 만든다.

### 1.2 JSH 호환성 검토와 수정 설계

이 절은 공개 API나 시간 모델을 바꾸는 계약이 아니라, 최소 Neo 지원 약속을 지키기 위한 구현 검토 기록이다. 아래 수정은 JSH 통합 검증이 끝나기 전까지 완료로 선언하지 않는다.

- Neo `8.5.6`부터 확인한 `8.5.9`까지의 JSH에서 전역 `process`와 `Intl`, `fs.utimesSync`, `stat.mtimeMs`가 없었다. `require('process')`, `stat.mtime.unixMilli()`는 사용할 수 있었다.
- `6e8ec9d`의 Job operation lock은 전역 `process`, `fs.utimesSync`, `stat.mtimeMs`를 사용해 최소 JSH에서 실행 오류가 날 수 있다. 이것은 계약 변경이 아니라 수정해야 할 호환성 버그다.
- 수정 설계: 모든 process 접근은 `require('process')`로 통일한다. PID 확인 함수가 `false`를 반환하거나 반환·예외의 `code`가 `ESRCH`일 때만 종료로 보고 stale lock을 회수한다. `EPERM`과 알 수 없는 오류는 생존 여부를 확정할 수 없으므로 `JOB_CONFLICT`로 보호한다. 정상 Job lock은 canonical owner JSON 파일의 `heartbeatAt`으로 만료를 판단하며 heartbeat는 token 재확인 뒤 임시 파일을 canonical 파일로 원자 교체한다. crash로 owner JSON이 완성되지 않은 경우에만 JSH의 `stat.mtime.unixMilli()`를 fallback으로 쓴다. 따라서 `utimesSync`와 `mtimeMs` 의존성을 제거한다.
- 검증: Node 단위 테스트와 최소 Neo 8.5.8 JSH smoke test에서 전역 `process`, `Intl`, `fs.utimesSync`, `mtimeMs` 없이 lock 획득·heartbeat·stale reclaim을 확인한다.
- JSH 통합 검증 전 상태는 계속 “실제 Neo/설비 통합 미검증”으로 표시한다.

## 2. 공통 모델

### 2.1 Settings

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
  }
}
```

위 JSON만 `cgi-bin/conf.d/settings.json`에 저장한다. Database Server 기본값은
Provider와 독립이며 모든 build에서 같다.

### 2.2 Provider Profile

선택 build 파일 `cgi-bin/provider.json`은 Settings가 아니라 읽기 전용 Provider
Profile이다. 파일이 없으면 generic mode이며 `GET /settings`는 Settings에
`provider:null`을 더해 반환한다. 파일이 있으면
[DBUS_PROVIDER_PROFILE.md](providers/DBUS_PROVIDER_PROFILE.md)의 검증된 객체를
`provider`로 반환한다. `PUT /settings`에 `provider` key를 보내면 HTTP 400
`SETTINGS_INVALID`이고, 파일이 잘못되면 HTTP 400
`PROVIDER_PROFILE_INVALID`이다. 어떤 경우에도 Profile을 `settings.json`에 쓰지
않는다.

`jobMode:"fixed"`는 Provider 화면의 표시/default 동작일 뿐 공통 DBus
Interface/Method/Job CRUD API를 제한하지 않는다. generic build는 기존 관리 화면을
그대로 제공한다. 패키지 이름과 `cgi-bin/package.json.version`이 Provider 배포판의
버전 기준이며, Database Server 기본값은 Provider와 독립이다.

### 2.3 DBus Interface와 Method

DBus Interface는 `schemaVersion`, `id`, `name`, `origin`, `builtIn`, `busType`, `destination`, `objectPath`, `interface`, `methods`를 가진다. `origin`은 Discover로 만든 `discovered` 또는 Direct input으로 만든 `manual`이다. 출력 선택·해석·저장 규칙의 임시 단일 기준은 `DBUS_OUTPUT_SELECTION_TEMP_CONTRACT.md`다. 특정 Provider Method의 반환 수, JSON 필드, Tag 수를 공통 코드가 미리 추측하지 않는다. generic build는 빈 Interface 목록을 정상 처리하며 기존 Interface/Method 관리 기능을 제공한다.

DBus Method는 부모 Interface 안에 저장하며 `id`, `source`, `member`, `inputs`, `outputs`를 가진다. `source`는 Introspection으로 찾은 `discovered` 또는 사용자가 넣은 `manual`이다. Parameter의 Type 표현, signature 해석·재생성, 값 구조와 지원 범위의 유일한 기준은 [DBUS_TYPE_SYSTEM.md](DBUS_TYPE_SYSTEM.md)다. 사용자는 Bus Type, Destination, Object Path를 넣고 Discover를 실행한다. Backend는 Neo DBus module의 `Connection.introspect()`로 `org.freedesktop.DBus.Introspectable`의 구조화 결과를 받고 모든 Interface, Method, 입력·출력 파라미터를 읽는다. `org.freedesktop.*`는 숨기지 않고 선택 목록에서 `Standard`로 표시한다. Discover 결과는 저장하지 않는다. 선택 목록은 실제 발견 Interface 뒤 마지막 항목으로 `Direct input`을 제공한다. Discover가 성공하면 화면은 정렬된 첫 Interface를 선택하되, 사용자가 이미 고른 결과가 계속 있으면 그 선택을 유지한다. 참조 Job이 없는 discovered Interface의 Edit는 모달을 열 때 Discover를 자동 호출하고 저장된 Interface와 같은 결과를 선택한다. manual Interface는 자동 Discover 뒤에도 `Direct input`과 기존 수동 값을 유지한다. 사용자가 실제 Interface를 고르면 화면은 그 Interface와 Method 목록을 현재 편집 draft에 반영하고, 그 아래에 Method와 입력·출력을 읽기 전용으로 표시한다. `Direct input`을 고르면 Interface 이름을 직접 입력한다. 새 Interface의 ID는 이미 입력한 값이 있으면 유지하고 비어 있을 때만 발견 ID를 제안한다. 기존 Interface ID는 저장·Job 참조 키라 수정할 수 없다. footer의 단일 control은 새 Interface에서 `Create Interface`, 기존 Interface에서 `Update Interface`다. 새 Interface는 단일 object `POST /dbus-interface`, 기존 Interface 재-Discover는 단일 object `PUT /dbus-interface?discover=true`로 저장한다. `{interfaces:[...]}` 배열 wrapper, Save All, 카드별 저장은 없다. Introspection을 지원하지 않거나 권한이 없으면 사용자는 목록의 `Direct input`으로 Interface와 Method·모든 파라미터를 직접 입력한다.

CCR-032가 위 문단의 새 Interface ID 입력 규칙을 대체한다. Interface 문서는 내부 `id`와 사용자 관리 이름 `name`을 함께 가진다. 생성 때 `name`은 필수이고, POST body에는 `id`를 넣지 않는다. 서버는 생성 잠금 안에서 Name slug(불가능하면 DBus Interface 이름 slug)에 숫자 suffix를 붙여 겹치지 않는 내부 ID를 만든다. 목록·상세는 `name`을 표시하고, PUT·GET·DELETE 및 Job의 `interfaceId`는 기존 내부 ID를 쓴다.

Provider 배포판의 읽기 전용 Interface asset은 Provider Profile과 별도로 제공한다. Profile loader는 Interface/Method/Job 파일을 만들거나 고치지 않는다. 어떤 build도 사용자 데이터인 `cgi-bin/conf.d/interfaces`와 `cgi-bin/conf.d/jobs`를 바꾸지 않는다. Method API는 부모 Interface JSON 한 개를 완성한 임시 파일로 만든 뒤 원자 교체한다.

다시 Discover할 때는 `discovered` Method만 갱신한다. `manual` Method는 자동 수정·삭제하지 않는다. Built-in Interface/Method는 수정·삭제할 수 없다. 사용자 Interface를 Job이 하나라도 참조하면 이름 외 수정, Discover, Method 변경, 삭제를 모두 `DBUS_INTERFACE_IN_USE`로 거부한다. 참조가 없을 때만 manual Interface의 manual Method를 추가·수정·삭제할 수 있고, discovered Method는 계속 읽기 전용이다.

### 2.4 저장 Job document

```json
{
  "schemaVersion": 1,
  "name": "production-line",
  "revision": 1,
  "schedule": { "intervalMs": 1000 },
  "retry": { "initialDelayMs": 5000, "maximumDelayMs": 30000, "multiplier": 2 },
  "execution": { "savePolicy": "perMethod", "onMethodError": "stop" },
  "methodCalls": [
    {
      "id": "read-values-1",
      "name": "Read Values - Call 1",
      "interfaceId": "device-status",
      "methodId": "read-values",
      "inputs": { "channel": 1 },
      "outputSelections": [
        {
          "id": "result-1",
          "sourceIndex": 0,
          "tags": [
            {
              "name": "SENSOR_1",
              "bias": 0,
              "multiplier": 1,
              "conversion": "BYTE2INT",
              "signed": false
            }
          ]
        }
      ]
    }
  ],
  "database": { "server": "localhost", "table": "TAG", "valueColumn": "VALUE", "stringValueColumn": "STR_VALUE" },
  "log": { "level": "info", "maxFiles": 3 }
}
```

위 예시는 `conf.d/jobs/production-line.json`에 저장되는 document다. document top-level `name`은 파일명 `production-line`과 반드시 같아야 한다. `methodCalls`는 한 개 이상이다. 각 Call은 고정 ID, 표시 이름, `interfaceId`, `methodId`, raw inputs, `outputSelections`를 가진다. Tag는 `name`, `bias`, `multiplier`, `conversion`, `signed`를 가진다. 변환이 없는 기존 정수 Tag는 주소 타입의 `*2INT`로 정규화되고 `signed`가 없으면 `false`다. `%MX` Bit은 conversion과 signed를 사용하지 않는다. `%MB/%MW/%MD/%ML`의 INT 변환은 unsigned 원본 또는 해당 bit width의 two's-complement를 선택하고, `%MD/%ML`의 REAL/LREAL 변환은 unsigned 원본 비트를 IEEE-754로 재해석한 뒤 transform을 적용한다. Tag 배열 순서가 값 연결 순서다. `sourceAddress`, `calcOrder`, `outputIndex`는 예전 Job을 읽을 때만 입력으로 허용하고 다음 저장에서 제거한다. Tag name은 TAG table의 `NAME VARCHAR(100)`에 맞춰 최대 100자다. `log.maxFiles`는 기존 Job 문서 호환 필드이며 실제 보존 개수는 `settings.logging.maxFiles`다.

`database.valueColumn`은 숫자 저장에 사용하는 column이고 `database.stringValueColumn`은 선택 문자열 column이다. 문자열 column을 쓰지 않을 때는 `""`로 저장한다. `database.table`은 항상 대문자 SQL 식별자로 저장한다. 기본 `localhost`는 실제 Table을 미리 만들지 않고 `defaultTable: "DEFAULT_DBUS"`, `valueColumn: "VALUE"`, 빈 `stringValueColumn`으로 시작한다. Database Server에 table 이름만 저장해도 Value Column은 `VALUE`로 보완하며 basetime 이름은 저장하지 않는다. Database Server 저장은 Default Table을 만들거나 metadata를 검증하지 않는다. Job POST 또는 정지된 Job PUT은 mutation lock 안에서 Table 존재 여부를 항상 확인한다. 기존 Table과 생성 경쟁 결과는 primary/basetime, 설정 Value/String Column 존재와 자료형을 검증하되 schema를 변경하지 않는다. 없는 Table은 최종 Output Mapping에 문자열·JSON·object·array 저장이 하나라도 있으면 `VALUE`와 `STR_VALUE`, 없으면 `VALUE`만 포함한 TAG Table로 만들며 config도 각각 `VALUE`/`STR_VALUE` 또는 `VALUE`/빈 문자열로 정규화한다. 생성 실패 시 Job config·service는 바꾸지 않으며 `/job/validate`와 runtime Start는 Table을 만들지 않는다. 자동 생성 VALUE는 DOUBLE이다. 기존 integer VALUE column은 collector가 metadata 자료형에 맞춰 exact integer로 append하며, 계산 결과가 fractional이거나 범위를 벗어나면 해당 cycle을 오류로 처리한다. `%ML`의 정확한 64-bit 저장에는 사용자가 알맞은 integer table을 만들어야 한다. 숫자 output은 Tag의 `transformOrder`를 왼쪽부터 적용해 `valueColumn`에 저장한다. 기본 `["bias", "multiplier"]`는 `(value + bias) * multiplier`이고, 반대 순서는 `(value * multiplier) + bias`다. 문자열·JSON·복합 output은 Transform 없이 String Value Column이 있을 때 저장하며 같은 행의 숫자 value에는 `0`을 저장한다. String Value Column이 없으면 해당 문자열 계열 행만 버리고 같은 Method·cycle의 숫자 행은 계속 저장한다. 이 생략은 `DB_APPEND_FAILED`가 아니다. DataViewer Chart는 숫자 column만 사용하고 Grid는 선택 문자열 column이 있을 때 문자열 값을 함께 보여 준다.

API create/patch의 `config`은 저장 document에서 top-level `name`과 `revision`을 뺀 객체다. Backend만 검증된 바깥 Job 이름을 document, 파일명, service name에 넣는다. `revision`은 Backend가 생성·증가시키는 정수이며 config 안에는 넣지 않는다.

위 Database 일반 규칙의 LS 예외는 CCR-093이다. LS Database profile 저장은 등록 Job이 있으면 새 Default Table을 먼저 숫자 전용으로 생성·검증하고, Job이 없으면 최초 Job Create까지 생성을 미룬다. LS는 `STR_VALUE`를 만들거나 저장하지 않는다.

### 2.5 상태 응답

```json
{
  "name": "production-line",
  "revision": 3,
  "configState": "installed",
  "executionState": "running",
  "statusKnown": true,
  "controllerState": "RUNNING",
  "controllerDetail": null
}
```

- `configState`: Controller 상태를 알면 보통 `installed`, 외부 service 삭제 시만 `config-only`, 알 수 없으면 `null`
- `executionState`: Controller 상태를 알면 `running` 또는 `stopped`, 알 수 없으면 `null`
- `statusKnown`: 두 요약 상태를 신뢰할 수 있으면 `true`, Controller 조회 실패 또는 `UNKNOWN`이면 `false`
- `controllerState`: `RUNNING`, `STARTING`, `STOPPING`, `STOPPED`, `FAILED`, `UNKNOWN`, `NOT_INSTALLED`
- `controllerDetail`: Controller가 제공한 설명 또는 `null`
- `revision`: GET/POST/PUT Job 상세 응답의 현재 설정 revision. Job 수정 PUT은 이 값을 보낸다.

GET/POST/PUT Job 상세 성공 data는 항상 `{ name, config, revision, configState, executionState, statusKnown, controllerState, controllerDetail }`를 포함한다. `configState`와 `executionState`는 `statusKnown: false`일 때만 `null`일 수 있고, `controllerDetail`은 설명이 없을 때 `null`이다.

## 3. 상태 전이와 동작 권한

```text
POST /job                 → installed + stopped + STOPPED
POST /job/start           → installed + running + STARTING/RUNNING
POST /job/stop            → installed + stopped + STOPPING/STOPPED
DELETE /job (정지 상태만)  → 설정과 service 제거
```

| 현재 상태 | start | stop | edit | delete |
|---|---:|---:|---:|---:|
| config-only (외부 service 삭제) | 자동 설치 후 가능 | 불가 | 가능 | 가능 |
| installed + stopped/failed | 가능 | 불가 | 가능 | 가능 |
| installed + running/starting/stopping | 불가 | 가능 또는 전환 대기 | 불가 | 불가 |
| UNKNOWN | 불가 | 불가 | 불가 | 불가 |

start는 외부에서 service가 지워진 Job이면 내부적으로 설치한 뒤 시작한다. `STARTING`과 `STOPPING`은 완료될 때까지 새 lifecycle 요청을 받지 않는다. 일반 update/delete가 실행 중이면 HTTP 409과 `JOB_RUNNING`을 반환한다. 단, LS의 Log Level 전용 `PUT /job/log`은 CCR-074의 범위에서 실행 중에도 허용한다. 사용자 DBus Interface를 Job이 하나라도 참조하면 이름 외 수정, Discover, Method 변경, 삭제를 `DBUS_INTERFACE_IN_USE`로 거부한다.

### 3.1 Job mutation operation lock과 lease

같은 Job의 POST create/start/stop, PUT update, DELETE와 package stop/uninstall은 하나의 mutation operation이다. Backend는 상태 조회부터 Controller side effect와 설정 파일 변경 완료까지 Job별 `operation lock`을 유지한다. Package stop/uninstall은 package lifecycle fence를 먼저 잡고, 그 안에서 목록을 읽은 뒤 대상 Job lock을 이름순으로 모두 잡은 채 전체 작업을 끝낸다. 그래서 먼저 처리된 Job도 마지막 Job이 끝나기 전에는 API가 다시 바꾸지 못하고, 대상 목록에 없던 새 이름의 Create도 `JOB_CONFLICT`로 막힌다. GET/list/last-run/validate와 DataViewer/Log 조회는 mutation lock을 잡지 않는다.

Package stop은 목록에서 상태를 아는 모든 configured Job을 `stopForPackage()`로 검사한다. 단, package start checkpoint에는 stop 직전 `RUNNING`, `STARTING`, `STOPPING`이었던 Job만 저장한다. Package lifecycle은 Job lock 일부만 잡다가 충돌해도 이미 잡은 lock과 fence를 모두 풀고 실패한다. 이 실패는 `PACKAGE_LIFECYCLE_FAILED`이며 원래 `JOB_CONFLICT`를 `details.errors[]`에 보존하므로 호출자가 안전하게 재시도할 수 있다. API mutation은 읽기 전용 availability probe로 fence 상태를 확인하고 Job lock을 잡은 뒤 같은 probe로 다시 확인한다. Probe는 canonical fence가 없거나 lease가 지났고 owner PID가 종료됐으면 available로 판단하며 파일이나 guard를 만들거나 회수하지 않는다. Fresh fence, 살아 있는 owner, PID 판단 오류는 `JOB_CONFLICT`다. 실제 stale 회수는 exclusive acquire만 수행한다. API가 Job lock을 잡은 뒤 replacement fence가 보이면 두 번째 probe가 실패하고, package가 먼저 fence를 잡고 API가 가진 Job lock에 도달하면 package 쪽이 실패하므로 둘이 함께 side effect를 실행할 수 없다. Package session 해제는 성공한 Job handle만 제거하고 실패한 handle과 fence는 보존한다. 모든 Job handle이 해제된 뒤에만 fence를 풀며, 실패한 같은 `session.release()`를 재시도할 수 있다.

canonical lock은 디렉터리가 아니라 `0600` JSON 파일이며 `owner token`, `pid`, `acquiredAt`, `heartbeatAt`을 가진다. `openSync(path, "wx")`의 `O_CREAT | O_EXCL`로 하나의 CGI만 원자 생성한다. Neo JSH 8.5.11은 exclusive collision을 `EEXIST`가 아니라 `ENOENT`로 포장하므로 실패 뒤 실제 path가 있으면 충돌로 판정한다. heartbeat는 임시 파일을 완성한 뒤 canonical **파일**을 원자 교체한다. owner는 CGI 요청이 끝날 때 heartbeat를 중지하고 canonical을 다시 읽어 자기 token일 때만 unlink한다. 이전 owner는 새 owner 파일을 갱신하거나 삭제할 수 없다.

Job create/update/start의 lock 순서는 package lifecycle probe → Job lock → Interface reader다. 배타 DBus Interface/Method 변경의 lock 순서는 아래 표를 유일한 기준으로 사용한다.

| 요청 | 고정 순서 | 참조가 남았을 때 |
|---|---|---|
| `POST /dbus-interface` | Interface mutation fence → Interface reader 확인 → 참조 Job 이름순 lock → 참조 재조회 → 검증·저장 | 새 Interface 생성 전 재조회에서 참조가 보이면 `JOB_CONFLICT` |
| `POST /dbus-method` | Interface mutation fence → Interface reader 확인 → 참조 Job 이름순 lock → 참조 재조회 → 검증·저장 | 유효한 다른 Method 참조는 생성 차단 사유가 아니다. `invalidConfig: true` 참조가 있으면 안전하게 `JOB_CONFLICT`; lock 충돌도 `JOB_CONFLICT` |
| `PUT /dbus-interface`, `PUT /dbus-method` | Interface mutation fence → Interface reader 확인 → 참조 Job 이름순 lock → 참조 재조회 → 검증·저장 | `DBUS_INTERFACE_IN_USE` 또는 `DBUS_METHOD_IN_USE` |
| `DELETE /dbus-interface`, `DELETE /dbus-method` | Interface mutation fence → Interface reader 확인 → 참조 Job 이름순 lock → 참조 재조회 → 삭제 | `DBUS_INTERFACE_IN_USE` 또는 `DBUS_METHOD_IN_USE` |

각 lock 획득이 충돌하면 이미 획득한 lock을 역순으로 풀고 `JOB_CONFLICT`로 실패한다. Job create/update/start는 Job lock 뒤 참조 Interface reader lock을 잡고 Interface와 Method를 다시 검증한다.

Interface ID와 Job name은 각각 ASCII 영문 소문자·숫자·`-`(Job은 `_`도 허용)만 사용하고 최대 100자다. Interface reader lock은 raw ID 대신 고정 64자의 SHA-256 Interface key를 써서 `<sha256InterfaceKey>--<jobName>`으로 만든다.

owner schema는 비어 있지 않은 `token`, 0보다 큰 safe integer `pid`, 유한한 `acquiredAt`/`heartbeatAt`, `heartbeatAt >= acquiredAt`을 요구한다. schema가 잘못됐거나 JSON이 완성되지 않은 canonical 파일은 incomplete로 취급한다. fresh incomplete는 `JOB_CONFLICT`로 보호하고 파일 mtime 기준 lease가 지난 뒤에만 PID 검사 없이 orphan으로 회수한다. 유효 owner는 lease가 지나고 PID 종료가 `false` 또는 `ESRCH`로 확정된 경우에만 회수한다. `EPERM`, 검사 예외, 기타 불명 상태는 계속 보호한다.

acquire와 stale 회수 사이의 교체 경쟁은 짧게 존재하는 `<canonical>.reclaim` directory로 직렬화한다. Neo JSH의 `mkdirSync`는 기존 directory에도 성공할 수 있으므로 directory 생성 자체를 lock으로 사용하지 않는다. 모든 contender가 고정 `owner.json`을 `wx`로 생성하며 정확히 하나만 guard를 얻는다. stale takeover는 `owner.json` **파일**만 token별 claim 파일로 rename하여 다른 contender를 계속 차단하고, 해제는 자신이 소유한 파일을 unlink한 뒤 `rmdir`한다. directory rename은 사용하지 않는다. canonical 획득 뒤 guard 정리 실패는 획득한 canonical을 무효화하지 않고 best-effort로 끝낸다. 남은 guard는 다른 mutation을 잠시 막을 수 있지만 lease가 지나면 같은 회수 규칙으로 제거된다. fresh/live/ambiguous guard는 `JOB_CONFLICT`이고 stale dead 또는 stale incomplete guard만 같은 token/entry를 재확인해 정리한다. guard는 정상적으로는 canonical 생성 또는 stale 전환 직후 제거되며 실제 Controller/config mutation 동안 유지되지 않는다.

이전 배포판의 directory canonical lock도 호환해서 읽는다. fresh/live directory owner는 그대로 보호하고, lease 만료와 dead PID가 확인되면 guard 안에서 기존 entry를 정리하고 같은 경로에 file lock을 생성한다. 정상 file lock 획득·release와 legacy 회수에는 directory rename이 없다. PLC Docker `/work` 실측에서는 두 JSH 프로세스의 `wx` 동시 생성을 5회 반복해 매회 정확히 하나만 성공하고 패자의 쓰기가 기존 내용을 바꾸지 않음을 확인했다.

| 먼저 실행된 작업 | 뒤 작업 | 결과 |
|---|---|---|
| API Start | package stop/uninstall | package lifecycle 실패; aggregate에 `JOB_CONFLICT` 보존 |
| package stop | API Start | API Start `JOB_CONFLICT`; Controller start 금지 |
| package uninstall Delete | API Create/Update | 뒤 API `JOB_CONFLICT`; uninstall 성공 뒤 설정 재생성 금지 |
| package stop/uninstall | 새 이름 Create | 뒤 API `JOB_CONFLICT`; 대상 목록 밖의 설정 생성 금지 |

파일명과 document top-level name이 다르면 `JOB_INVALID_CONFIG`이다. 목록과 상세는 진단 목적으로 오류를 보여 줄 수 있지만 start/stop/update/delete는 모두 막는다. 이 상태를 자동으로 고치거나 이름을 추측하지 않는다.

FE의 Side switch는 Start/Stop control이다. 별도 Install 버튼과 `POST /job/install`은 없다. config-only Job은 외부 service 삭제 복구 상태이며 switch의 Start가 자동 설치 후 시작한다.

create와 config-only 복구 Start는 Job JSON을 사용해 아래 descriptor를 Controller에 등록한다. `enable: false`이므로 Controller 재시작 뒤 Job은 자동으로 시작하지 않는다.

```json
{
  "name": "_dbu_production-line",
  "enable": false,
  "working_dir": "<package>/cgi-bin",
  "executable": "<package>/cgi-bin/neo-collector.js",
  "args": ["production-line.json"]
}
```

## 4. API 목록과 envelope

모든 경로는 `/cgi-bin/api` 아래다.

| Method | 경로 | 입력 | 성공 data |
|---|---|---|---|
| GET | `/settings` | 없음 | Settings와 읽기 전용 `provider` (`null` 또는 Profile) |
| PUT | `/settings` | limits 또는 defaults; `provider` 금지 | 저장된 Settings (`provider` 없음) |
| GET | `/dbus-interface/list` | 없음 | DBus Interface 요약 배열 |
| GET | `/dbus-interface?id=` | Interface ID | 4.1의 DBus Interface 상세 |
| POST | `/dbus-interface/discover` | Bus Type, Destination, Object Path | 저장 없는 Introspection 결과 |
| POST/PUT/DELETE | `/dbus-interface` | POST는 단일 사용자 Interface body, PUT/DELETE는 id | 사용자 Interface 결과 |
| POST/PUT/DELETE | `/dbus-method` | interfaceId, methodId, Method | 부모 Interface 안의 Method 결과 |
| GET | `/job/list` | 없음 | Job 요약 배열 |
| GET | `/job?name=` | Job 이름 | `{name, config, 상태}` |
| POST | `/job` | `{name, config}`; `config.name` 금지 | 자동 설치된 stopped Job |
| PUT | `/job?name=` | name 없는 부분 config patch | 수정된 Job |
| PUT | `/job/log?name=` | `{revision, level}`; LS만 | 수정된 Job |
| DELETE | `/job?name=` | 없음 | 삭제 Job 이름 |
| POST | `/job/validate` | Job draft | valid와 warnings |
| POST | `/job/start?name=` | 없음 | 시작 상태 |
| POST | `/job/stop?name=` | 없음 | 정지 상태 |
| GET | `/job/last-run?name=` | Job 이름 | `{lastRun}` |
| POST | `/dbus/call` | interfaceId, methodId, inputs | Test Call 결과 |
| POST/GET/PUT/DELETE | `/db/server` | DB Server CRUD | 등록 DB Server |
| GET | `/db/server/list` | 없음 | DB Server 목록 |
| GET | `/db/connect?server=` | 등록 이름 | 연결 확인 결과 |
| POST | `/db/table/create` | server와 table 정의 | 생성된 TAG table |
| GET | `/db/table/list` | server | table 목록 |
| GET | `/db/table/columns` | server, table | column과 TAG metadata |
| GET | `/db/table/tags` | Job DB 설정 | Table의 전체 Tag와 선택적 Asset hierarchy |
| GET | `/db/table/data` | Job DB 설정, Tag, 페이지/시간 범위 | Raw Grid 행과 페이지 경계 |
| GET | `/db/table/stat` | Job DB 설정, Tag | 선택 Tag의 첫·마지막 시간 |
| GET | `/db/table/chart` | Job DB 설정, 숫자 Tag, 시간 범위 | Neo Web이 실행할 검증된 Chart query |
| GET | `/log/all` | 없음 | 전체 Job 로그 요약 |
| GET | `/log/list?name=` | Job 이름 | 로그 파일 목록 |
| GET | `/log/content?name=&file=&page=&lines=` | Job 이름과 파일, 선택 page/lines | 페이지 로그 내용 |
| GET | `/log/content/all?name=&file=` | Job 이름과 파일 | 로그 전체 내용 |
| GET | `/log/tail?name=&file=&lines=` | Job 이름과 파일, 선택 lines | 로그 마지막 부분 |

DataViewer의 DB 저장값과 CGI API 시간은 UTC ISO-8601(`Z`)가 기준이다. 화면은 원본 OPC UA DataViewer처럼 UTC·LOCAL·IANA 시간대를 골라 **표시만** 바꾼다. CGI에는 timezone query를 보내지 않는다. 예전 timezone query는 호환을 위해 계속 `TIMEZONE_UNSUPPORTED`으로 거부한다.

DataViewer의 `job`, `server`, `table`은 모두 필수다. Backend는 Job의 Database Server, Table, Value Column, String Value Column과 요청을 대조한다. 단, `names`는 현재 Job이 만든 Tag로 제한하지 않는다. 같은 Table에 실제로 존재하는 다른 Job의 Tag와 과거 Tag도 선택할 수 있다. server/table/column이 다르면 HTTP 400 `JOB_DATA_SOURCE_MISMATCH`다.

`/db/table/tags`는 `_&lt;TABLE&gt;_META`의 전체 Tag를 `id`, `name`, 선택 `asset`으로 반환하고, `__machbase_hierarchy__` 메타 Tag에서 읽은 `assetHierarchy:{column,schema,tree}`를 함께 반환한다. hierarchy 메타 Tag 자체는 선택 목록에 넣지 않는다. hierarchy가 없으면 `assetHierarchy:null`이다.

`/db/table/data`는 Raw Grid용 다중 Tag 조회다. `page`, `pageSize`, `direction`, `from`, `to`, `boundedRange`, `cursorSide`, `cursorTime`, `cursorName`, `cursorOffset`을 받으며 `pageSize`는 최대 1,000,000이다. `cursor*`는 같은 basetime 안에서 Tag 이름까지 함께 비교하는 keyset 경계다. `_RID`는 조회·정렬·응답에 쓰지 않는다. 결과 행은 `{time,name,value,stringValue}`이며 `time`은 UTC `Z`다. `includeTotal=true`이면 행 대신 같은 범위의 `{total,pageSize,lastPage}`를 반환한다. 계속 수집 중인 Table이므로 pagination은 snapshot이 아니다.

`/db/table/stat`은 선택 Tag의 `{minTime,maxTime}`을 반환해 `last-*` 시간 범위를 고정한다. `/db/table/chart`는 CGI에서 series를 만들지 않고, 검증된 실제 key/time/value 열과 SQL 문자열 literal로 만든 `{query}`를 반환한다. Neo Web `/web/api/query`만 이 query를 실행한다.

`/db/table/tags`, `/db/table/data`, `/db/table/stat`, `/db/table/chart`는 `/db/table/columns`와 같은 TAG metadata FLAG에서 `primaryKey === true`와 `basetime === true`인 실제 column 이름을 자동으로 사용한다. FE는 `primaryColumn`과 `timeColumn`을 보내지 않는다. 관리 도구가 두 값을 명시해 보낼 때도 Backend는 metadata의 같은 역할 column인지 검증하고, `NAME`·`TIME`이라는 이름을 기본값으로 가정하지 않는다.

### 4.1 API 세부 형식

이 절의 배열 query는 같은 key를 반복해 보낸다(예: `names=A&names=B`). 성공 응답은 언제나 envelope의 `data` 안에 아래 구조를 넣는다.

| API | 필수 입력 | 선택 입력 | 성공 data 최상위 구조 |
|---|---|---|---|
| `POST/PUT /db/server` | `name`, `host`, `port`, `user`, `password` | 없음 | `{schemaVersion, name, host, port, user, hasPassword}`. 비밀번호 원문은 응답하지 않는다. |
| `GET/DELETE /db/server` | `name` | 없음 | GET은 등록 server 요약, DELETE는 `{name}` |
| `GET /db/server/list` | 없음 | 없음 | `[{schemaVersion, name, host, port, user, hasPassword}]` |

#### DBus Interface 상세 응답

`GET /dbus-interface?id=<interfaceId>`의 성공 `data`는 아래 구조를 **항상** 사용한다. 이 표가 Interface 상세 응답의 유일한 완전한 기준이다.

| 필드 | 타입 | 의미 |
|---|---|---|
| `interface` | object | 저장된 DBus Interface. `schemaVersion: 1`, `id: string`, `builtIn: boolean`, `busType: "system"\|"session"`, `destination: string`, `objectPath: string`, `interface: string`, `methods: Method[]`를 모두 가진다. |
| `interface.methods[]` | Method object | `id: string`, `source: "discovered"\|"manual"`, `member: string`, `inputs: Parameter[]`, `outputs: Parameter[]`를 모두 가진다. |
| `Parameter` | object | 필수 `name: string`, `type: DBusType`와 선택 `required?: boolean`, `validation?: ParameterValidation`을 가진다. `DBusType`의 전체 구조는 [DBUS_TYPE_SYSTEM.md](DBUS_TYPE_SYSTEM.md) 3절을 따른다. |
| `ParameterValidation` | object | 선택 `minimum?: number`, `maximum?: number`, `pattern?: string`만 가질 수 있다. |
| `references` | array | 이 Interface를 참조하거나, 읽을 수 없는 Job 설정 때문에 안전하게 변경을 막아야 하는 Job의 `InterfaceReference[]`다. 파일명(Job 이름) 오름차순이다. |
| `references[].name` | string | Job 파일명에서 얻은 Job 이름이다. |
| `references[].documentName` | `string\|null` | 읽은 Job document의 top-level `name`이다. JSON을 읽지 못했으면 `null`이다. |
| `references[].calls` | `string[]` | 유효한 Job에서 이 Interface를 참조하는 Method Call ID들이다. `invalidConfig: true`이면 빈 배열이다. |
| `references[].methodIds` | `string[]` | 유효한 Job에서 이 Interface를 참조하는 **고유한** Method ID들이다. 이 필드는 모든 항목에 필수이며, `invalidConfig: true`이면 빈 배열이다. |
| `references[].invalidConfig` | boolean | Job JSON을 읽을 수 없거나 파일명·top-level name·필수 Method Call(`id`, `name`, `interfaceId`, `methodId`, `inputs`, `tags`) 구조가 잘못됐으면 `true`다. 이 경우 FE는 특정 Method를 추측하지 않고 Interface의 모든 변경을 안전하게 막는다. |

FE는 목록에서 참조 상태를 표시하지 않으며, 행 선택도 상세 API 요청을 보내지 않는다. 사용자가 Edit 또는 Delete를 누를 때만 상세를 읽고 그 `references[]`로 차단한다. `references[]`가 하나라도 있으면 이름 외 Interface 수정, Discover, Method 추가·수정·삭제와 Interface 삭제를 모두 막고 참조 Job을 안내한다. 참조가 없을 때 discovered Method는 계속 읽기 전용이며, manual Interface의 manual Method만 추가·수정·삭제할 수 있다. Built-in View 상세는 Interface와 모든 Method의 입력·출력, `references[]`를 읽기 전용으로 모두 표시한다.

#### DBus Interface·Method 변경 요청

DBus Interface와 Method의 ID는 소문자 영문·숫자·하이픈만 쓰는 최대 100자 kebab-case 문자열이다. 필수 query/body 필드가 없거나 빈 문자열, ID 형식 오류, 알 수 없는 wrapper 필드가 있으면 Interface 요청은 HTTP 400 `DBUS_INTERFACE_INVALID`, Method 요청은 HTTP 400 `DBUS_METHOD_INVALID`이다. body 또는 query가 최대 크기를 넘으면 이 규칙보다 먼저 HTTP 413 `REQUEST_TOO_LARGE`를 반환한다.

| API | 필수 query | 필수 body | 허용 wrapper 필드 | 성공 data |
|---|---|---|---|---|
| `POST /dbus-interface` | 없음 | `name`, `origin`이 있는 단일 Interface object (`id` 없음) | `schemaVersion`, `name`, `origin`, `builtIn`, `busType`, `destination`, `objectPath`, `interface`, `methods` | 서버가 ID를 만들어 저장한 Interface |
| `PUT /dbus-interface` | 없음 또는 `discover=true` | `id`, `name`, `origin`이 있는 단일 Interface object | Interface object 필드만 | 저장한 Interface |
| `POST /dbus-method` | 없음 | `{interfaceId, method}` | `interfaceId`, `method` | 저장한 Method |
| `PUT /dbus-method` | 없음 | `{interfaceId, methodId, method}` | `interfaceId`, `methodId`, `method` | 수정한 Method |
| `DELETE /dbus-method` | `interfaceId`, `methodId` | 없음 | query는 `interfaceId`, `methodId`만 | `{interfaceId, methodId}` |

`POST`와 `PUT /dbus-interface`는 Interface object 하나만 body로 받는다. `{interfaces:[...]}` 배열 wrapper는 허용하지 않는다. 새 Interface는 `POST`로 저장한다. 기존 Interface에서 Discover로 선택한 `discovered` Method 목록은 `PUT /dbus-interface?discover=true`으로 저장하며, Backend는 기존 `manual` Method를 보존한다. 참조 Job이 하나라도 있으면 Discover 저장은 `DBUS_INTERFACE_IN_USE`로 거부한다. 일반 `PUT`은 `discover` query 없이 기존 Interface 수정 규칙을 따른다. Save All과 카드별 저장 API는 없다. `PUT /dbus-method`의 바깥 `methodId`와 `method.id`는 모두 필수이고 완전히 같아야 한다. Method object와 Interface object 안의 알 수 없는 필드도 같은 `DBUS_*_INVALID` 오류로 거부하며 저장 전에 제거하거나 무시하지 않는다.

| API | 필수 입력 | 선택 입력 | 성공 data 최상위 구조 |
|---|---|---|---|
| `GET /db/connect` | `server` | 없음 | `{server, connected}`와 실패 시 진단 정보 |
| `POST /db/table/create` | `server`, `table`, `valueColumn` | `stringValueColumn` (`null` 허용) | `{server, table, primaryKeyColumn, basetimeColumn, valueColumn, stringValueColumn}` |
| `GET /db/table/list` | `server` | 없음 | `{server, tables}` |
| `GET /db/table/columns` | `server`, `table` | 없음 | `{server, table, columns}`. 각 column은 이름·type·TAG metadata FLAG를 가진다. |
| `GET /db/table/tags` | `job`, `server`, `table` | `limit` | `{server, table, tags:[{id,name,asset?}], assetHierarchy:null|{column,schema,tree}, limited, limit}` |
| `GET /db/table/data` | `job`, `server`, `table`, `names` | `page`, `pageSize`, `direction`, `from`, `to`, `boundedRange`, `cursorSide`, `cursorTime`, `cursorName`, `cursorOffset` | `{rows:[{time,name,value,stringValue}], page, pageSize, direction}`. `includeTotal=true`이면 `{total,pageSize,lastPage}`. |
| `GET /db/table/stat` | `job`, `server`, `table`, `names` | 없음 | `{minTime,maxTime}`. 값이 없으면 `null`. |
| `GET /db/table/chart` | `job`, `server`, `table`, `names` | `from`, `to` | `{query, columns, range}`. `query`는 Neo Web만 실행한다. |
| `GET /log/list` | `name` | 없음 | `{name, files}` |
| `GET /log/content` | `name`, `file` | `page`, `lines` | `{name,file,page,linesPerPage,totalLines,lines,nextPage,previousPage}` |
| `GET /log/content/all` | `name`, `file` | 없음 | `{name,file,size,content}` |
| `GET /log/tail` | `name`, `file` | `lines` | `{name,file,lines,totalLines}` |
| `GET /log/all` | 없음 | 없음 | `{jobs}` |

`/db/table/tags`, `/db/table/data`, `/db/table/stat`, `/db/table/chart`의 `job`은 Job name이다. Backend는 `job`의 `database.server`, `database.table`, Value Column, String Value Column과 요청을 대조한다. `names`는 같은 Table의 실제 Tag라면 현재 Job이 만든 Tag인지와 관계없이 허용한다. `from`과 `to`는 UTC ISO-8601 `Z` 문자열이다. cursor의 세부 비교는 API 사용자가 만들지 않고 화면 모델이 만든다.

성공 예시:

```json
{ "ok": true, "data": { "name": "production-line" } }
```

실패 예시:

```json
{
  "ok": false,
  "code": "JOB_RUNNING",
  "reason": "running job cannot be updated or deleted",
  "details": { "name": "production-line", "controllerState": "RUNNING" }
}
```

공개 오류 코드는 `SETTINGS_INVALID`, `PROVIDER_PROFILE_INVALID`, `DBUS_INTERFACE_NOT_FOUND`, `DBUS_INTERFACE_INVALID`, `DBUS_INTERFACE_READ_ONLY`, `DBUS_INTERFACE_IN_USE`, `DBUS_METHOD_NOT_FOUND`, `DBUS_METHOD_INVALID`, `DBUS_METHOD_IN_USE`, `DBUS_METHOD_READ_ONLY`, `INTROSPECTION_UNSUPPORTED`, `JOB_NOT_FOUND`, `JOB_ALREADY_EXISTS`, `JOB_INVALID`, `JOB_INVALID_CONFIG`, `JOB_NAME_IMMUTABLE`, `JOB_REVISION_REQUIRED`, `JOB_CONFLICT`, `JOB_RUNNING`, `LOG_HOT_APPLY_NOT_AVAILABLE`, `SERVICE_NOT_INSTALLED`, `SERVICE_ALREADY_INSTALLED`, `DB_SERVER_INVALID`, `LS_DATABASE_JOBS_NOT_STOPPED`, `TABLE_NOT_FOUND`, `TABLE_INVALID`, `TABLE_ALREADY_EXISTS`, `JOB_DATA_SOURCE_MISMATCH`, `DBUS_UNAVAILABLE`, `DBUS_ARGUMENT_UNSUPPORTED`, `DBUS_CALL_FAILED`, `OUTPUT_DECODE_FAILED`, `OUTPUT_COUNT_MISMATCH`, `DB_APPEND_FAILED`, `TIMEZONE_UNSUPPORTED`, `REQUEST_TOO_LARGE`, `PACKAGE_LIFECYCLE_FAILED`다. `SETTINGS_INVALID`은 저장 Settings 또는 PUT field가 잘못됐을 때, `PROVIDER_PROFILE_INVALID`은 build Profile 파일을 읽거나 검증할 수 없을 때 HTTP 400으로 쓴다. `DBUS_INTERFACE_INVALID`은 Interface 문서 또는 요청 필드가 계약 형식과 다를 때, `DBUS_METHOD_INVALID`은 Method 문서 또는 요청 필드가 계약 형식과 다를 때 HTTP 400으로 쓴다. `DBUS_METHOD_READ_ONLY`는 discovered Method를 직접 바꾸려 할 때 HTTP 409으로 쓴다. `LOG_HOT_APPLY_NOT_AVAILABLE`은 generic build에서 LS hot log apply endpoint를 요청할 때 HTTP 409으로 쓴다. `LS_DATABASE_JOBS_NOT_STOPPED`는 LS Database profile 수정 시 desired-active 또는 `starting`/`running`/`stopping` Job이 남아 있을 때 HTTP 409와 차단 Job 이름을 반환한다. `DBUS_ARGUMENT_UNSUPPORTED`은 Interface와 입력값은 유효하지만 현재 Neo DBus module이 해당 Type 호출을 지원하지 않을 때 HTTP 409으로 쓴다. 공개 warning code는 `TAG_NAME_USED_BY_ANOTHER_JOB`다. 이 목록에 없는 문자열을 새 공개 오류·warning code로 추가하려면 계약 변경 기록이 필요하다.

FE는 `reason`을 표시하고 `code`로 비활성화 이유를 안내한다. 요청은 사용자 취소만 AbortSignal으로 처리하며 timeout으로 취소하지 않는다.

`TABLE_NOT_FOUND`도 공개 오류 코드이며, Database validation에서 선택한 Table이 존재하지 않을 때 사용한다.

Job API 이름 규칙은 다음과 같다.

- POST body의 바깥 `name`은 새 Job의 유일한 식별자다. `config`에 `name`이 있으면 HTTP 400 `JOB_INVALID`이다.
- PUT은 query의 `name`을 고정 식별자로 사용한다. body는 부분 config patch이고 `name`을 포함하면 HTTP 409 `JOB_NAME_IMMUTABLE`이다.
- PUT body는 name 없는 부분 config patch이며 호환을 위해 `revision`을 포함할 수 있다. client revision은 생략하거나 현재보다 낮아도 저장을 막지 않는다. Job lock 안에서 읽은 server revision을 기준으로 실제 변경에만 1 증가하고, 동일 config 재요청은 증가 없이 성공한다. 병합 순서는 `defaults → existing config → request patch`다. 객체는 깊이 병합하고 배열은 request 배열 전체로 교체한다.
- Backend는 바깥 또는 query name을 저장 document top-level name, `<jobName>.json`, `_dbu_<jobName>`에만 쓴다. 저장 name과 파일명이 다르면 `JOB_INVALID_CONFIG`이고 모든 위험 동작을 차단한다.
- Job mutation은 `operation lock`을 획득한 뒤 상태를 조회하고, Controller side effect와 설정 파일 변경이 끝날 때까지 유지한다. lock의 `owner token`과 `heartbeat` lease 회수 규칙은 **3.1 Job mutation operation lock과 lease**를 따르며, 다른 mutation이나 소유권을 잃은 이전 owner는 HTTP 409 `JOB_CONFLICT`다.

`POST /job/validate`는 유효한 draft에 HTTP 200 `{ "ok": true, "data": { "valid": true, "warnings": [...] } }`를 반환한다. `warnings`의 각 항목은 `{ "code": "TAG_NAME_USED_BY_ANOTHER_JOB", "reason": "...", "path": "...", "details": { ... } }`다. `path`는 draft 안의 문제 위치를 가리키는 JSON Pointer이며, warning은 저장 차단 오류가 아니다. 유효하지 않은 draft는 warning 응답 대신 일반 실패 envelope의 `JOB_INVALID`을 반환한다.

DB Server 관리 화면은 등록 목록을 읽고, Create/Edit/Delete와 Test Connection을 제공한다. Create와 Edit는 모두 `name`, `host`, `port`, `user`, `password`를 요구하며, password 누락·빈 값은 HTTP 400 `DB_SERVER_INVALID`다. 비밀번호는 등록 DB Server 저장소 밖으로 복사하지 않으며 Job config, 목록, 로그, 오류에 나타나지 않는다. LS의 Edit는 모든 Job이 정지된 경우에만 가능하다. Backend는 active checkpoint와 runtime의 `starting`/`running`/`stopping`을 다시 확인하고, 차단 Job이 있으면 HTTP 409 `LS_DATABASE_JOBS_NOT_STOPPED`와 `details.jobs`를 반환하며 profile 저장·동기화·Job reload를 수행하지 않는다. Database Server 저장은 Default Table 이름과 기존 Table에서 사용자가 선택한 Column 이름만 저장하고 Table 생성이나 metadata 검증을 하지 않는다. 없는 Default Table이면 두 Column은 빈 값이다. `POST /db/table/create`는 독립 관리 API로 유지하며 `{server, table, valueColumn, stringValueColumn}`을 받고 `stringValueColumn`은 `null`일 수 있다. Backend는 primary key·basetime 열과 자료형을 정해 만들고 `{server, table, primaryKeyColumn, basetimeColumn, valueColumn, stringValueColumn}`을 반환한다. 이미 있는 table은 HTTP 409 `TABLE_ALREADY_EXISTS`, 잘못된 table 또는 column 설정은 HTTP 400 `TABLE_INVALID`다. DataViewer는 Job Database mapping을 기준으로 열리며, Table의 전체 Tag를 탐색·다중 선택한다.

## 5. 구현 순서

### 단계 1: 공통 기반

1. 공통 HTTP helper를 새 envelope와 HTTP 400/404/409/503 매핑으로 만든다.
2. Settings와 읽기 전용 Provider Profile, DBus Interface, Job의 schemaVersion 1 loader·validator를 만들고 저장 설정에는 atomic writer를 사용한다.
3. 새 service name helper `_dbu_<jobName>`와 Controller 상태 adapter를 만든다.

완료 기준: 새 envelope 단위 테스트가 통과한다.

### 단계 2: DBus Interface·Job·lifecycle API

1. generic 사용자 Interface 저장소와 Provider 배포판이 별도로 공급하는 읽기 전용 Interface asset 경계를 만든다.
2. Neo DBus module의 구조화된 Introspection 결과와 DBus signature parser, Interface/Method validation, 참조 분석, 수정·삭제 차단을 만든다.
3. Job CRUD, 생성 시 자동 설치, Start/Stop, 정지 상태 delete를 만든다.
4. 목록·상세에 분리된 상태 모델과 Controller 원본 상태를 넣는다.

완료 기준: 실행 중 PUT/DELETE가 `JOB_RUNNING`, 참조 Interface/Method 변경이 409, 생성 직후 installed/stopped와 외부 삭제 복구 config-only 상태가 API 테스트로 확인된다.

### 단계 3: Collector와 DBus 실행

1. typed argument builder, simple path decoder, Provider가 선택한 지원 tag generator, Transform을 구현한다.
2. Job별 `neo-collector.js`와 scheduler/backoff, connection 재사용, shutdown 정리를 구현한다.
3. perMethod/afterAllMethods row 저장과 lastRun service details를 구현한다.
4. Test Call과 DBus/DB/Controller 실제 JSH 연결을 확인한다.

완료 기준: 선택 결과와 Tag 수가 다르면 저장 없이 실패하고, 정상 cycle은 Tag 값과 lastRun을 남기며, timeout 관련 구현이 없다.

### 단계 4: Side/Main 프런트엔드

1. API client에서 timeout AbortController 없이 새 envelope를 해석한다.
2. Side 목록과 Main 상세가 분리 상태·전환 상태·차단 사유를 표시하게 만든다.
3. Job/DBus Interface/Method forms, Tag 생성·일괄 편집·Test Call을 구현한다.
4. Job → Method Call → Tag DataViewer와 로그 화면을 연결한다.

완료 기준: `DESIGN.md` 토큰만 사용하고, Side/Main이 같은 선택 상태를 공유하며, 실행 중 Edit/Delete가 UI와 API에서 모두 차단된다.

### 단계 5: 통합 검증과 문서

1. Node 단위 테스트와 JSH 통합 테스트를 실행한다.
2. Neo 8.5.8 환경에서 System Bus, generic CRUD, service lifecycle, TAG append, DataViewer를 점검하고 Provider 설비 검증은 해당 배포판 gate에서 따로 수행한다.
3. README와 API 예시를 새 DBus 모델로 교체한다.

완료 기준: 아래 완료 게이트가 모두 충족된다.

## 6. 테스트와 완료 게이트

Node 단위 테스트는 Settings/Provider schema validation, path decoder, typed args, 지원 tag generator, Transform, retry delay, save policy buffering, API envelope, lifecycle 권한을 검증한다. API 테스트는 다음을 반드시 포함한다.

- 생성 시 자동 설치, start, stop, delete 전이
- running/starting/stopping Job의 update/delete 거부
- 참조 중인 사용자 DBus Interface/Method update/delete 거부
- Introspection의 전체 Interface/Method/입력·출력 파싱, Standard 뱃지, manual Method 보존, 참조 Interface 변경 차단
- DBus string 출력의 JSON 해석 성공·실패, JSON Pointer 실패, 배열 원소 수와 Tag 수 불일치
- perMethod partial 저장과 afterAllMethods 무저장
- `UNKNOWN` Controller 상태의 위험 동작 차단
- 모든 실패 응답의 `ok/code/reason/details` 구조

공통 JSH 통합 테스트는 `require("dbus")`, System Bus 연결, Job별 service install/start/stop/uninstall, shutdown close, service details lastRun, Machbase TAG append, DataViewer query를 확인한다. 특정 Provider destination·Method·tag generator는 해당 Provider 배포판 gate에서 추가 확인한다.

완료 게이트:

1. 최소 Neo `8.5.8`에서 Side/Main 기능이 동작한다.
2. 새 Settings·Provider Profile·DBus Interface·Job은 모두 schemaVersion `1`이고, build Profile과 Provider가 공급한 Built-in Interface/Method는 읽기 전용이다.
3. service는 `_dbu_<jobName>`만 사용한다.
4. running Job은 변경·삭제되지 않고, 참조 중인 사용자 DBus Interface/Method는 변경·삭제되지 않는다.
5. installed/running/Controller 상태와 외부 삭제 복구 config-only 상태가 API와 화면에서 분리된다.
6. API는 새 envelope만 사용하고 timeout 로직이 없다.
7. `DESIGN.md`의 디자인 토큰과 접근성 규칙을 지키며, 동작 상태를 설명하는 문서화된 motion 예외만 사용한다.
