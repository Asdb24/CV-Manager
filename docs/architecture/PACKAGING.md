# Đóng gói và bộ cài offline: bản thiết kế

Viết ngày 08/12/2026, sửa lại cùng ngày sau một lượt rà soát độc lập theo năm góc (khớp mã, sự kiện
về Windows và Tauri, bảo mật, lỗi khi chạy, phạm vi và thứ tự). Mọi phát hiện của lượt rà soát đều
được kiểm chứng lại. Tài liệu này là kế hoạch cho mục 6 và mục 7 của
[STATUS.md](../process/STATUS.md). Phần đã có mã ghi rõ tệp và kiểm thử; phần chưa làm ghi rõ là
kế hoạch.

## 1. Mục tiêu và phạm vi

Người nhận tải một tệp cài đặt, bấm cài, mở ứng dụng và dùng được ngay trên Windows 11 x64, không
cần mạng, không cần quyền quản trị, không cài Python, PostgreSQL, Node hay Docker.

Chủ dự án đã quyết ngày 08/12/2026:

- Làm bộ cài đầy đủ: ứng dụng tự chạy PostgreSQL, API và AI riêng; có màn hình thiết lập lần đầu;
  bộ cài NSIS cho từng người dùng build trên GitHub-hosted Windows; **và bản portable**.
- Chỉ làm bản offline; không làm chế độ kết nối máy chủ và web công khai. Ngoại lệ dùng mạng ra
  ngoài chỉ có khi người dùng chủ động bấm hoặc bật: tải mô hình AI (mục 10), kiểm tra cập nhật
  phần mềm (mục 11), và bấm **Lấy thông tin GitHub** để đọc dữ liệu công khai từ `api.github.com`
  của đúng tài khoản GitHub ghi trong CV (chỉ gửi tên tài khoản và tên kho công khai trả về, không
  gửi nội dung CV, không lưu, không tính điểm; AI tóm tắt chạy hoàn toàn tại máy). Không có mạng
  thì mọi chức năng chính vẫn chạy bình thường.
- Mô hình AI tách thành gói riêng (mỗi tệp nặng hơn 2 GB): tải trong ứng dụng đúng phiên bản đã
  ghim, kiểm SHA-256, hoặc nhập từ thư mục, USB. Không dùng Docker.
- Không ký số; không tự tạo GitHub Release.

Bản portable có một vướng mắc kỹ thuật thật (mục 15, câu 2): kho tài liệu bị ghim theo danh tính
NTFS của thư mục, nên bản portable chạy được trên một máy nhưng không mang dữ liệu sang máy khác.
Bản thiết kế này đề nghị làm bộ cài trước, portable sau, và chờ chủ dự án xác nhận.

## 2. Kiến trúc

Hai lớp, mỗi lớp một việc:

1. **Vỏ Rust (Tauri)** chỉ làm những việc Python không làm được: một bản duy nhất, Job Object, cửa
   sổ chờ và cửa sổ chính, chèn cấu hình client, bề mặt IPC tối thiểu, hộp thoại lỗi gốc của
   Windows. Vỏ chỉ giữ **một** tiến trình con chạy suốt phiên (`python -m cv_api.standalone run`).
   Ngoài ra vỏ bật tiến trình con riêng cho từng việc rồi để nó tự kết thúc: xem, kiểm, tìm, nhập
   hoặc tải mô hình; tạo và kiểm bản sao lưu; ghi yêu cầu khôi phục, và chạy khôi phục ở lần mở kế
   tiếp trước khi bật `run` (`apps/desktop/src-tauri/src/jobs.rs`, `models.rs`, `backups.rs`).
2. **Lệnh `python -m cv_api.standalone run`** (Python riêng của ứng dụng, nằm trong wheel) giữ toàn
   bộ vòng đời: dựng và khởi động cụm PostgreSQL, tạo role, chạy migration, cấu hình cài đặt, sinh
   cấu hình API, bật API làm tiến trình con, theo dõi API và PostgreSQL, cấp bằng chứng thiết lập
   lần đầu theo lệnh, tắt theo thứ tự.

Đặt vòng đời ở Python vì: `settings.py` là bộ kiểm cấu hình duy nhất; trình tự dựng cụm và thiết
lập đã có và chạy ổn trong `scripts/`; và quan trọng nhất là **Python chạy kiểm thử thật trong CI**
(cụm PostgreSQL thật, tiến trình thật, giết tiến trình thật), còn Rust trong CI chỉ có clippy. Lượt
rà soát chỉ ra rằng nếu điều phối nằm ở Rust thì không có kiểm thử tự động nào cho nó.

```text
agency-cv-shell.exe (Rust, trong Job Object đóng-là-giết)
 └─ python -m cv_api.standalone run            stdin: PROOF | STOP; stdout: sự kiện JSON từng dòng
     ├─ pg_ctl start → postgres.exe            cụm trong thư mục dữ liệu
     └─ python -m cv_api.standalone serve      API, chỉ đọc mật khẩu của cv_runtime
         └─ llama-server.exe                   API tự giám sát như hiện nay
```

**Đã có mã** (`apps/api/src/cv_api/standalone/`, PR runtime standalone):

| Tệp                       | Việc                                                                             |
| ------------------------- | -------------------------------------------------------------------------------- |
| `layout.py`               | hai gốc payload và dữ liệu; tạo thư mục dữ liệu, giữ ACL chỉ người dùng hiện tại |
| `secrets.py`              | ba mật khẩu cơ sở dữ liệu niêm phong DPAPI                                       |
| `ports.py`                | chọn cổng loopback                                                               |
| `ansi.py`                 | đường dẫn dạng ngắn 8.3 cho các chương trình PostgreSQL (mục 3)                  |
| `cluster.py`              | initdb, khởi động, dừng, role, cơ sở dữ liệu                                     |
| `installation.py`         | migration, cấu hình cài đặt, căn chính sách và giới hạn, bằng chứng              |
| `runtime.py`              | sinh `config\api.json`, kiểm kho tài liệu trước                                  |
| `cli.py`, `supervisor.py` | các lệnh `prepare`, `serve`, `proof`, `stop`, `run`                              |

## 3. Bố cục trên đĩa

Thư mục cài của Tauri NSIS theo người dùng là `%LOCALAPPDATA%\<productName>\` (đã đọc mẫu NSIS ở
đúng thẻ `tauri-cli-v2.12.2`); người dùng đổi được ở trang chọn thư mục. Mọi tệp thay đổi được nằm
ngoài đó:

```text
<thư mục cài>\
  agency-cv-shell.exe
  payload\
    release.json            {manifest_version, release_kind: "installed", owner: "native-release"}
    payload-manifest.json   đường dẫn, số byte, SHA-256 của mọi tệp trong payload (kế hoạch)
    python\  pgsql\  llama-cpu\  llama-vulkan\  licenses\
    app\  alembic.ini, migrations\, contracts\, config\standalone.json, config\authentication-standalone.json

%LOCALAPPDATA%\org.coursework.agencycv\      (app_local_data_dir của Tauri; ACL chỉ người dùng này)
  state.json  serve.lock  run.lock  secrets\  pg\  documents\  models\  runtime-cuda\
  config\api.json  tmp\  logs\
  erasure-journal.jsonl  erasure-journal.lock         (nhật ký hàng rào riêng tư; mục 11)
  backups\before-upgrade.dump, before-upgrade.json   (chỉ có sau một lần nâng cấp; mục 11)
  backup.lock                                        (giữ khi sao lưu hay khôi phục)
  restore-request.json  restore-state.json  restore\  (chỉ có khi đang khôi phục; mục 11)
  pg.damaged-<thời điểm>\                             (chỉ khi khôi phục lên cụm hỏng; mục 11)
```

`scripts/standalone_payload.py` dựng phần `app\` và `release.json` từ repo; kiểm thử dùng nó.

**Đường dẫn có dấu.** Đã đo trên PostgreSQL 18.6 ở máy này (code page 1252): `initdb` nhận đối số
qua code page ANSI, nên một thư mục tên "Người dùng" đến tay nó thành "Ng??i d?ng" và hỏng; một
`initdb.exe` nằm trong thư mục có dấu không tìm thấy `postgres.exe` cạnh nó. Cả hai chạy được qua
tên ngắn 8.3 (ASCII), và chạy được với tên mà code page chứa đủ (đo với "Hà" ngày 23/12/2026).
Python và `llama-server` dùng API Unicode nên không bị. Vì vậy mọi đường dẫn đưa cho chương trình
PostgreSQL đi qua `ansi.ansi_safe`; không có tên nào dùng được thì `prepare` báo
`PATH_NOT_SUPPORTED_BY_POSTGRESQL`. Ổ đĩa ngoài ổ hệ thống thường không có tên 8.3, mà trang chọn
thư mục của bộ cài luôn nối thêm tên sản phẩm có dấu, nên `installer-hooks.nsh` kiểm cùng quy tắc
đó và cài vào thư mục `CV Manager` ở cùng chỗ khi tên kia không dùng được.

## 4. Vòng đời

`run` in sự kiện JSON từng dòng và nhận lệnh từng dòng (đặc tả ở đầu `supervisor.py`):

1. **prepare** (giữ khóa `serve.lock`, nên không chạy song song với một API khác của cùng thư mục
   dữ liệu):
   - bỏ phần dở dang của lần chạy đầu bị ngắt (`pg.new\`, tệp mật khẩu tạm của initdb);
   - sinh ba mật khẩu một lần, trước khi có cụm; cụm đã có mà mất tệp bí mật thì báo
     `SECRETS_MISSING`, không bao giờ sinh mật khẩu mới cho cụm cũ;
   - `initdb` vào `pg.new\`, xong mới đổi tên thành `pg\`; `pg\` có mà thiếu `PG_VERSION` thì báo
     `CLUSTER_DAMAGED`; khác major 18 thì báo `CLUSTER_VERSION_UNSUPPORTED`;
   - cụm chưa chạy thì chọn cổng (cổng lần trước nếu còn trống, nếu không thì cổng ngẫu nhiên trong
     20000–48999, dưới dải động mà Windows giữ) và `pg_ctl start -w -t 120` với các thiết lập truyền
     qua `-c` ở mỗi lần khởi động: `listen_addresses=127.0.0.1`, `password_encryption=scram-sha-256`,
     `wal_sync_method=fsync` (giữ giao dịch đã commit khi mất điện), `log_statement=none`,
     `log_min_error_statement=panic`, `log_error_verbosity=terse` (log không chứa câu lệnh hay giá
     trị khóa); độ bền mặc định của PostgreSQL không bị tắt;
   - tạo role (`cv_migrator`, `cv_runtime` đăng nhập bằng SCRAM verifier tính sẵn ở client, mật
     khẩu không bao giờ nằm trong câu lệnh; `cv_guard`, `cv_public`, `cv_probe` NOLOGIN), cơ sở dữ
     liệu và quyền CONNECT, lặp lại được;
   - migration bằng `cv_migrator` trong một giao dịch; cơ sở dữ liệu do bản mới hơn ghi thì báo
     `DATABASE_NEWER_THAN_APPLICATION` và không đụng tới;
   - sinh `config\api.json` (mọi đường dẫn tuyệt đối, kiểm bằng `load_settings` với profile
     `standalone`), mở thử kho tài liệu như API sẽ mở (báo `DOCUMENT_STORAGE_ROOT_UNAVAILABLE` cho
     ổ không phải NTFS cố định, đường dẫn qua junction...);
   - cấu hình cài đặt: lần đầu ghi realm qua `cv.auth_configure`; các lần sau, nếu chính sách xác
     thực đã lưu khác tệp của bản đang cài thì thay bằng tệp (không có API nào chạy lúc này); giới
     hạn ứng viên được ghi ở **mọi** lần `prepare` với revision hiện tại, nên bị ngắt giữa chừng
     hay đổi giới hạn ở bản mới đều tự khớp lại.
2. **serve** là tiến trình con. Nó bind cổng với `SO_EXCLUSIVEADDRUSE`, in `{"bound": cổng}` ngay
   khi giữ cổng, trước yêu cầu đầu tiên. `run` chỉ tin `/ready` sau dòng đó, từ đúng tiến trình con
   đó, nên một chương trình khác giành cổng trước không thể giả làm API (lỗi bind thì tiến trình con
   thoát, `run` báo lỗi). `/ready` có hạn 120 giây; hết hạn thì báo mã của cơ sở dữ liệu trong thân 503.
3. **Chạy**: API tự thoát thì khởi động lại, tối đa hai lần (`restarting`, rồi `ready`); PostgreSQL
   mất thì dừng có thứ tự và báo `DATABASE_STOPPED`. Lệnh `PROOF` trả bằng chứng (mục 7).
4. **Tắt**: `STOP` hoặc hết stdin (vỏ chết) → gửi `STOP` cho API, chờ `shutdown_timeout_ms` + 20 giây
   rồi mới giết → `pg_ctl stop -m fast` → sự kiện `stopped`. Job Object của vỏ là lưới an toàn cuối:
   giết `postgres` theo kiểu này tương đương sự cố, PostgreSQL tự phục hồi ở lần sau.

Kiểm thử (`tests/standalone`, cụm PostgreSQL riêng trong thư mục tạm tên tiếng Việt có dấu cách):
lần đầu, bằng chứng cũ bị bằng chứng mới thay, tạo quản trị viên, đăng nhập, API thứ hai bị từ
chối, tắt, lần hai giữ cổng và dữ liệu, bản mới đổi chính sách và giới hạn, không log nào chứa mật
khẩu; `run` với API bị giết giữa chừng được khởi động lại; đóng stdin thì mọi thứ dừng.

**Kế hoạch cho vỏ** (PR vỏ): hạn tổng cho `prepare` lần đầu; lỗi xảy ra trước khi có WebView (thiếu
WebView2, panic) hiện bằng hộp thoại gốc `MessageBoxW`, ghi log tạm vào `%TEMP%` nếu thư mục dữ liệu
không ghi được; cửa sổ chờ có ba nút tối thiểu (thử lại, mở thư mục log, thoát); bản thứ hai không
thấy cửa sổ (bản đầu đang tắt) thì chờ khóa nhả có hạn rồi chạy bình thường.

## 5. Cấu hình, CSP và origin

- `infra/config/standalone.json` là mẫu; chỉ hợp lệ sau khi `prepare` điền đường dẫn và cổng. Mẫu
  đặt `desktop_origin` = `web_origin` = `http://tauri.localhost`, nên CORS chỉ có một origin.
- `auth_boundary.py`: với profile `standalone` và realm `local`, `/auth/` và `/staff/` chỉ nhận
  origin `http://tauri.localhost` (trước đây tập rỗng nên WebView bị `ORIGIN_DENIED`); origin của
  máy chủ dev bị từ chối (đã kiểm thử). Kiểm Origin chỉ chặn trình duyệt; tiến trình cục bộ của
  chính người dùng gửi được yêu cầu không có Origin, đúng ranh giới ở RELEASE_CONTRACT §2.
- `server.py` không đổi: `python -m cv_api` vẫn chỉ chạy development và test; bản cài đi qua
  `cv_api.standalone serve`, nạp cấu hình với profile `standalone` rồi gọi `serve()`.
- **Giao diện (PR giao diện)**: `vite.config.ts` có chế độ phát hành chọn bằng một biến tường minh,
  không gọi phép chiếu Python, định nghĩa `__CLIENT_CONFIGURATION__` thành
  `globalThis.__CV_CLIENT_CONFIGURATION__`; một mô-đun kiểm đứng trước hai chỗ đọc ở mức mô-đun
  (`main.tsx`, `screening/entry.tsx`) và báo lỗi rõ khi thiếu. `access.ts` mở cho profile
  `standalone` và thêm nhánh `state = "new"` dẫn tới màn hình thiết lập. `refresh.ts`
  `developmentProfile()` không phải cổng chặn mà điều khiển ba thứ: nhãn và ô xác nhận "dữ liệu tổng
  hợp" và trang `#design-preview`; tách thành `syntheticOnly` (chiếu từ `privacy.data_class`, cần
  sinh lại `configuration.ts`) và `developerSurface` (chỉ development, test).
- **CSP (PR vỏ)**: CSP tĩnh của lớp phủ phát hành không có nguồn loopback; khi tạo cửa sổ chính, vỏ
  đặt `connect-src 'self' ipc: http://ipc.localhost http://127.0.0.1:<đúng cổng>` qua
  `on_web_resource_request`, thêm `form-action 'none'`, `frame-src 'none'`. Chỉ dùng
  `http://127.0.0.1:*` nếu cách trên không chạy được trên Tauri 2.12.3, và ghi lý do.
  `on_navigation` chỉ cho `http://tauri.localhost`.
- Đây là thay đổi so với ARCHITECTURE.md (cầu nối HTTP do Rust giữ): WebView gọi thẳng API loopback,
  token phiên nằm trong bộ nhớ trang như bản dev. Cần sửa đổi có ngày trong ARCHITECTURE.md.

## 6. Bí mật

- Ba mật khẩu ngẫu nhiên niêm phong DPAPI theo người dùng, kèm chuỗi mục đích: `owner.secret`
  (`cv_cluster_admin`, `cv_migrator`) và `runtime.secret` (`cv_runtime`). Ghi qua tên tạm rồi đổi
  tên. Tiến trình API chỉ mở `runtime.secret`. Đây là giảm quyền theo quy ước trong cùng một tài
  khoản, không phải ranh giới bảo mật.
- Thư mục dữ liệu được khóa ACL chỉ cho người dùng hiện tại; thứ gì tạo ra bên trong sau đó thừa
  kế danh sách này. Việc khóa không chỉ làm một lần lúc tạo: vỏ Tauri tạo thư mục gốc cho WebView
  trước khi runtime chạy lần đầu, nên mỗi lần khởi động `Layout.ensure` đọc danh sách quyền đang có
  trên đĩa và đặt lại khi nó còn ghi tên ai khác (SYSTEM, Administrators hay một nhóm mà hồ sơ
  người dùng truyền xuống). Các thư mục của runtime (`secrets`, `pg`, `documents`, `models`,
  `config`, `tmp`, `logs` và các `runtime-*` chép vào bằng tay) được kiểm riêng; thư mục nào còn
  danh sách cũ thì được đặt lại cùng mọi thứ đang nằm trong nó (`TreeResetNamedSecurityInfoW`: quyền
  riêng của từng tệp và việc chặn thừa kế cũng bị bỏ), kể cả khi PostgreSQL đang chạy. Đo trên một
  cụm đang chạy: 1892 trên 1893 mục được đóng, lần khởi động không có gì để đổi mất khoảng 2 giây.
  Giới hạn: thư mục `EBWebView` giữ danh sách của nó, vì WebView2 tự thêm quyền riêng cho các tiến
  trình hộp cát của nó trong đó (đã thấy SID `S-1-15-3-…` ở `Default\Cache`, `Default\Network`) và
  đặt lại sẽ làm hỏng cửa sổ ứng dụng; tệp khóa rỗng `serve.lock`, `run.lock` do bản cũ tạo giữ danh
  sách cũ; một tệp mà chính tài khoản này không được đổi danh sách quyền thì giữ nguyên, phần còn lại
  vẫn được đặt lại.
- Mọi kết nối của các lệnh standalone đặt `require_auth=scram-sha-256`. PostgreSQL chỉ nghe
  `127.0.0.1`.
- Không mật khẩu nào nằm trong tệp cấu hình, dòng lệnh, log, sự kiện của `run` hay phép chiếu
  client (đã kiểm thử bằng cách quét log).
- DPAPI chống người dùng Windows khác; không chống quản trị viên máy hay phần mềm chạy dưới chính
  tài khoản đó.
- **Mất bí mật** (quản trị viên đặt lại mật khẩu Windows, thư mục dữ liệu chép sang máy hay tài
  khoản khác): `prepare` báo `SECRETS_UNREADABLE` hoặc `SECRETS_MISSING`, không đụng tệp cũ. Khi
  tệp đọc được nhưng máy chủ không nhận mật khẩu (một lần đặt lại bị ngắt giữa chừng), `prepare`
  thử đăng nhập cả ba role và báo `SECRETS_REJECTED`. Cả ba trường hợp sửa bằng lệnh
  `recover-secrets` (`cv_api/standalone/recovery.py`, khi ứng dụng đóng): dừng cụm, sinh ba mật khẩu
  mới, tính verifier SCRAM-SHA-256 trong Python (đã đối chiếu với libpq), đặt bằng
  `postgres --single` qua stdin rồi niêm phong lại. `postgres` từ chối chạy khi token còn bật nhóm
  Administrators (console nâng quyền, máy CI), nên lệnh chạy nó bằng một bản token đã tắt
  Administrators và Power Users (`CreateRestrictedToken` rồi `CreateProcessAsUserW`), giống
  `pg_ctl` và `initdb`. Không mật khẩu hay verifier nào được in hay ghi log. Dừng giữa chừng thì lần
  mở sau báo lại mã lỗi và chạy lệnh thêm lần nữa là xong. Khi khóa còn dùng được, lệnh báo
  `SECRETS_READABLE` và không đổi gì.

## 7. Thiết lập lần đầu

Không có tài khoản mẫu, không có mật khẩu viết sẵn.

1. Giao diện gọi `GET /auth/v1/instance`. Trạng thái `new` thì hiện màn hình thiết lập: tên cơ
   quan, tên đăng nhập, mật khẩu nhập hai lần. Độ dài tối thiểu lấy từ lỗi `PASSWORD_POLICY` của máy
   chủ hoặc từ một trường thêm vào kết quả `prepare`, không viết cứng.
2. Bấm tạo: giao diện gọi lệnh native `bootstrap_proof`; vỏ gửi `PROOF` cho `run`, nhận bằng chứng
   (mỗi lần cấp thay bằng chứng trước; hạn 300 giây). Nút bị khóa tới khi xong, để bấm hai lần không
   làm hỏng bằng chứng đầu. Sau khi đã có quản trị viên, `run` trả `refused` với
   `INSTALLATION_INITIALIZED` (đã kiểm thử).
3. Giao diện gửi `POST /auth/v1/bootstrap` kèm `X-Bootstrap-Authority`, rồi đăng nhập.
4. **Chính sách riêng tư mặc định**: biểu mẫu ứng viên bắt buộc chọn năm chính sách (nguồn, đồng ý,
   lưu giữ, xóa, tài nguyên) mà hôm nay chỉ script seed tạo. Ngay sau lần đăng nhập đầu, giao diện
   kích hoạt năm chính sách mặc định qua `POST /staff/v1/policies` và báo khi chính sách sắp hết
   hạn. Thiếu bước này thì bản cài không tạo được ứng viên nào.

Bằng chứng chỉ đi qua ống stdout của `run` tới Rust rồi tới WebView; không ghi ra đĩa, không vào
log. Mật khẩu quản trị đi thẳng từ giao diện tới API qua loopback.

**IPC (PR vỏ)**: `build.rs` khai `AppManifest::commands([...])`; một capability chỉ cho cửa sổ
`main`; cửa sổ chờ không thuộc capability nào; không bật `withGlobalTauri` cho cửa sổ chờ. Initialization
script chỉ đặt cấu hình khi `window.location.origin === "http://tauri.localhost"` và
`window.top === window`. Lệnh mở thư mục log không nhận tham số. Liên kết giấy phép mở bằng trình
duyệt mặc định qua danh sách URL cố định.

## 8. Payload và ghim

Một sổ ghim `contracts/release-payload.json`: URL, SHA-256, số byte, giấy phép cho từng thứ tải về.
Công thức `scripts/release_payload.py` tải, kiểm băm, chỉ lấy đúng tệp cần, dựng `payload\`, sinh
`payload-manifest.json`.

| Thành phần           | Nguồn                                                                        | Ghi chú                                                                                                                                                                                        |
| -------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CPython 3.13.15      | python-build-standalone, biến thể `install_only_stripped` mà uv 0.12.19 ghim | Chạy bằng `python -m`, không dùng launcher trong `Scripts\` (pbs ghi launcher không portable). CI hiện chạy Python của `setup-python`, nên chỉ bài khói của release mới chạy trên đúng bản này |
| Thư viện Python      | `uv export --frozen --no-dev` có băm                                         | Wheel của dự án cài `--no-deps`                                                                                                                                                                |
| PostgreSQL 18.6-1    | zip EDB, URL và SHA đã ghim trong `ci.yml`                                   | Giữ `bin`, `lib`, `share` (cả `pg_trgm`); bỏ pgAdmin, StackBuilder, tài liệu, header                                                                                                           |
| llama.cpp b11681 CPU | zip chính thức                                                               | Đúng 23 tệp có băm trong `contracts/model-manifest.json`                                                                                                                                       |
| llama.cpp b11681 Vulkan | zip chính thức                                                            | Đúng 24 tệp có băm trong `contracts/model-manifest-vulkan.json` (`payload\llama-vulkan\`); giấy phép gom riêng thành `llama.cpp (Vulkan)`; `vulkan-1.dll` lấy từ driver (`driver_provided`)    |
| VC++ runtime         | Thư mục redist của Visual Studio                                             | Danh sách DLL cho từng thư mục lấy từ bước quét bảng import, chỉ chép DLL thư mục đó còn thiếu, không đè DLL có sẵn của Python; vỏ Tauri đã link tĩnh CRT                                      |
| WebView2             | Không đóng kèm; dùng bản Evergreen có sẵn của Windows 11                     | Xem mục 9                                                                                                                                                                                      |

Khi khởi động, vỏ kiểm `payload-manifest.json`: số byte ở mọi lần, băm đầy đủ ở lần đầu sau cài
hoặc nâng cấp; sai thì báo `PAYLOAD_INVALID`.

Repo là public nên artifact của `release.yml` thực chất là phân phối công khai. Trước lần chạy đầu,
`payload\licenses` phải đủ văn bản giấy phép của mọi thành phần (CPython, PostgreSQL, llama.cpp,
LLVM OpenMP, VC++ theo danh sách REDIST của giấy phép Visual Studio của chủ dự án, psycopg LGPL-3.0
giữ ở dạng tệp rời thay được, phông chữ). `scripts/release_licenses.py` (gọi từ
`scripts/release_payload.py`) gom các văn bản đó vào `payload\licenses` kèm `README.txt` và dừng
build khi thiếu văn bản; `scripts/licenses.py` chỉ ghi danh mục giấy phép của phụ thuộc đã cài vào
`docs/architecture/DEPENDENCY_LICENSES.json`.

## 9. Bộ cài và workflow phát hành

- Lớp phủ cấu hình Tauri cho bản phát hành: `bundle.active`, `targets: ["nsis"]`,
  `installMode: currentUser`, `resources` dạng map đặt `payload\` dưới thư mục cài,
  `webviewInstallMode: {type: "skip"}`, `app.windows: []` (cửa sổ chờ và cửa sổ chính đều tạo bằng
  mã). Không đặt `mainBinaryName` vì nhiều script ghi cứng `agency-cv-shell.exe`. Giữ
  `productName` tiếng Việt (tên lối tắt và mục gỡ cài đặt), vì đường dẫn có dấu đã được xử lý lúc
  chạy (mục 3).
- WebView2 (đã làm, 08/12/2026): bộ cài không mang WebView2 (`webviewInstallMode: skip`), vì
  Windows 11 có sẵn bản Evergreen và Microsoft không có liên kết tải theo phiên bản để ghim SHA-256.
  Khi khởi động, vỏ đọc khóa `pv` của WebView2 ở HKLM và HKCU; thiếu thì hiện hộp thoại gốc
  `WEBVIEW2_MISSING` kèm hướng dẫn cài bản Evergreen, thay vì một cửa sổ trắng. Không dùng
  `offlineInstaller` vì Tauri tải trình cài mới nhất lúc build qua liên kết không ghim; không dùng
  Fixed Version vì bản đó không được vá.
- Hook dừng ứng dụng trước khi cài đè hoặc gỡ: gọi `payload\python\python.exe -m cv_api.standalone
stop` theo thư mục dữ liệu; không bao giờ giết theo tên ảnh (máy có thể có Python hay PostgreSQL
  khác). Cài đè xóa `$INSTDIR\payload` cũ trước khi chép, để tệp thừa của bản cũ (một `ggml*.dll`
  lạ làm runtime AI bị coi là không hợp lệ) không còn sót.
- Ô "xóa dữ liệu ứng dụng" có sẵn của trình gỡ xóa đệ quy thư mục dữ liệu (cụm, PDF, mô hình, bản
  sao lưu). Sửa chuỗi của ô đó để cảnh báo rõ; bản sao lưu cho quản trị viên ghi vào thư mục người
  dùng chọn, không nằm trong thư mục dữ liệu.
- `.github/workflows/release.yml`: chạy tay, và chạy trên PR đụng tới đóng gói; `windows-2025`,
  `contents: read`, action ghim SHA, không cache, `retention-days` đặt rõ. Hai secret chỉ có ở bước
  ký bản cập nhật, và bước đó chỉ chạy khi chạy tay trên `main` (mục 11). Các bước: công cụ như `ci.yml`, dựng payload,
  **bài khói không giao diện** trên Python của payload (`run`, bootstrap, đăng nhập, tạo chính sách,
  tạo ứng viên, tải một PDF, tắt, chạy lại, đọc lại PDF), build giao diện ở chế độ phát hành,
  `tauri build`, **bài khói trên bộ cài** (cài im lặng `/S` vào thư mục có dấu và dấu cách, chạy vỏ
  với một cờ kiểm thử chỉ có trong bản kiểm thử để vỏ tự thoát khi `ready`, cài đè lên bản cũ và
  kiểm dữ liệu còn nguyên, gỡ, kiểm không còn tiến trình), tính SHA-256, xuất
  `release-manifest.json` (commit, ghim công cụ, ghim payload, danh mục tệp) cùng artifact.
- Không mở rộng `contracts/quality-ci.json` cho `release.yml` (bộ kiểm đó đang lệch với
  `quality.yml`, lỗi có sẵn `BASELINE_MUST_PRECEDE_HARNESS`); viết kiểm tra riêng cho `release.yml`.

## 10. Gói mô hình AI

Đã làm (08/12/2026, thêm quét máy 22/12/2026): `cv_api.standalone` có các lệnh `models-status`,
`models-scan`, `models-import`, `models-import-files`, `models-download` (`apps/api/src/cv_api/standalone/models.py`, kiểm thử ở
`tests/python/test_standalone_models.py`: tải tiếp sau khi đứt, từ chối chuyển hướng lạ, sai băm,
403); vỏ có các lệnh `models_*` chỉ cửa sổ ứng dụng gọi được, việc dài chạy nền và báo tiến độ bằng
sự kiện (`src-tauri/src/models.rs`, quyền nghe sự kiện cấp riêng cho cửa sổ `app` trong
`capabilities/app.json`); Cài đặt có mục "Mô hình AI" cho quản trị viên của bản cài.

- **Gói mô hình** là một thư mục gồm hai tệp `.gguf` đúng tên cùng tệp kê SHA-256. Máy có mạng tạo
  gói bằng nút tải trong ứng dụng hoặc tải tay đúng `repo@revision/file` trong
  `contracts/model-manifest.json`, rồi chép qua USB sang máy không mạng.
- Lệnh `models status | import | download` trong `cv_api.standalone`, chạy như tiến trình riêng do vỏ
  bật, không nằm trong API (đường sẵn sàng `/ready` của API không bao giờ gọi mạng; ngoại lệ gọi
  mạng duy nhất trong API là route đọc dữ liệu công khai từ `api.github.com` khi nhân viên bấm
  **Lấy thông tin GitHub**, chỉ gửi tên tài khoản ghi trong CV và tên kho trả về, không lưu và
  không ghi nhật ký). Tiến độ là JSON từng dòng.
- Tải: chỉ HTTPS với kiểm chứng chỉ mặc định; mỗi lần nối lại gọi lại URL `resolve` của
  huggingface.co và theo chuyển hướng tới host CDN (URL CDN có chữ ký hết hạn sau vài giờ, không
  lưu); chỉ theo chuyển hướng tới `huggingface.co`, `hf.co` và host CDN của chúng; không đọc
  `HF_TOKEN` hay `.netrc`, không gửi `Authorization`; kiểm `X-Linked-Size` với manifest trước khi
  tải; dừng khi số byte vượt manifest; kiểm dung lượng trống trước; tên tệp đích lấy từ manifest;
  ghi `.part`, băm toàn tệp, rồi mới đổi tên. 401 hoặc 403 kèm `GatedRepo` hay `RepoNotFound` thành
  mã lỗi riêng, kèm chỉ dẫn dùng nút nhập.
- Nhập: `models-import` lấy đúng hai tên tệp trong manifest từ một thư mục; `models-import-files` lấy
  từng tệp do lần quét tìm thấy, tên nguồn là gì cũng được. Cả hai không theo symlink hay junction,
  kiểm số byte trước khi chép, chép qua tên tạm, kiểm băm, rồi đổi sang tên trong manifest. Một tệp
  sai băm không chặn tệp kia.
- Quét máy: tìm các mô hình còn thiếu trong gói `CV-Manager-models` ở gốc ổ, thư mục người dùng, rồi
  các ổ cố định và ổ rời. Gói thì tìm đúng tên và số byte; nơi khác chỉ so số byte (tệp đã đổi
  tên vẫn tìm được). Không mở tệp; bỏ qua symlink, junction, thư mục dữ liệu của ứng dụng, `Windows`,
  `$Recycle.Bin`, `System Volume Information` ở gốc ổ, tệp chỉ có trên đám mây và tệp mang tên đang tải
  dở (`-partial`, `.crdownload`, có `.aria2` đi kèm…). Dùng bản tìm thấy nghĩa là chép vào thư mục dữ liệu rồi kiểm băm; tệp gốc giữ nguyên.
- Lần đầu: sau khi tạo quản trị viên, màn "Thêm AI đề xuất điểm" tự quét một lần rồi cho chọn dùng
  bản có sẵn, tải, nhập hoặc để sau. Rời màn thì dừng quét, không dừng tải hay nhập.
- Giao diện: mục "Mô hình AI" cho quản trị viên với trạng thái, dung lượng cần, giấy phép từng mô
  hình, nút tải, nhập, hủy. API kiểm lại manifest ở mỗi lần gọi `/ready`, nên nhập xong là dùng được.
- Bản Vulkan đi kèm sẵn trong bộ cài (`payload\llama-vulkan\`, ghim trong
  `contracts/release-payload.json`), ứng dụng tự chọn khi chạy AI và hiện thiết bị lần chấm gần
  nhất trong mục "Mô hình AI" (qua `models-status`, đọc `device.json`). Bản CUDA cho card NVIDIA
  không phân phối kèm và chỉ đặt tay ở `runtime-cuda\` (ghim trong `scripts/gpu_backend.py`, cần
  chép thêm ba DLL Microsoft C++ từ `payload\llama-cpu\` khi máy chưa cài sẵn).

## 11. Nâng cấp, sao lưu và khôi phục

Hai PR riêng.

**Cập nhật trong ứng dụng** (0.1.1, `apps/desktop/src-tauri/src/updates.rs`, `tauri-plugin-updater`):

- Vỏ đọc `latest.json` ở bản phát hành mới nhất trên GitHub, một lần sau đăng nhập (tắt được) hoặc
  khi người dùng bấm. Tải và cài chỉ theo lệnh của người dùng. Giao diện không có quyền gọi plugin;
  nó chỉ gọi sáu lệnh của vỏ, và vỏ kiểm cửa sổ gọi.
- Khóa công khai nằm trong `tauri.release.conf.json`. `requireSignedVersion` buộc số phiên bản nằm
  trong phần được ký, nên một `latest.json` bị sửa không thể đưa bản cũ ra làm bản mới.
- `scripts/sign-update.ps1` ký bộ cài bằng khóa của chủ dự án (secret `TAURI_SIGNING_PRIVATE_KEY` và
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`), so mã khóa của chữ ký với khóa công khai, rồi ghi tệp `.sig`
  và `latest.json`. Mất khóa hoặc mật khẩu thì các bản đã cài không cập nhật được nữa; người dùng
  phải chạy bộ cài mới một lần.
- Trước khi chạy bộ cài, vỏ dừng quét mô hình, tắt runtime theo thứ tự và bỏ giới hạn
  `KILL_ON_JOB_CLOSE` của Job Object, để bộ cài sống tiếp khi vỏ thoát.
- `tests/installer-upgrade.ps1` chạy trên runner: nâng cấp từ từng bộ cài đã phát hành
  (0.1.0, 0.1.1 và 0.1.2), rồi cho một vỏ cũ hơn tự cập nhật qua một `latest.json` ở máy cục bộ,
  ký bằng khóa thử.

**Nâng cấp** (STATUS mục 7):

- Đã làm (`cv_api/standalone/upgrade.py`, gọi trong `prepare`). Khi cơ sở dữ liệu đã có và đang ở
  một revision cũ hơn bản đang cài, `prepare` chạy `pg_dump --format=custom` bằng `cv_cluster_admin`
  trước khi migrate. Mật khẩu đi qua `PGPASSWORD` của tiến trình con; `cv_migrator` không đọc được
  bảng bật FORCE RLS nên không dùng được. Bản sao được ghi vào tên tạm, kiểm bằng lệnh liệt kê của
  `pg_restore`, rồi mới đổi tên thành `backups\before-upgrade.dump`, kèm `before-upgrade.json`
  (revision trước và sau, thời điểm, số byte, SHA-256).
- Trước khi dump, `prepare` kiểm dung lượng trống so với kích thước cơ sở dữ liệu cộng 64 MiB. Thiếu
  chỗ thì báo `UPGRADE_BACKUP_NO_ROOM`; dump hỏng thì báo `UPGRADE_BACKUP_FAILED`. Cả hai trường hợp
  đều không migrate, nên dữ liệu còn nguyên như bản cũ ghi.
- Chỉ giữ một bản; lần nâng cấp sau thay bản trước. Bản sao chứa dữ liệu cá nhân nên không được nằm
  lâu: nó bị xóa khi đã đủ 7 ngày, hoặc khi có một lần xóa ứng viên xảy ra sau lúc tạo bản sao (để
  không còn tệp nào có thể làm sống lại người đã bị xóa), hoặc khi quản trị viên xóa một tin nhắn
  hay một thông báo sau lúc đó (từ migration 0061: phiên bản trước 0061 không đọc được dòng hàng
  rào loại này, nên không khôi phục được bản sao nữa; quy tắc giữ đơn giản và áp cho cả các lần
  nâng cấp sau). Việc kiểm này chạy ở mỗi lần khởi động,
  mỗi phút khi ứng dụng đang mở (trình giám sát `run`), và lúc đóng ứng dụng. Thư mục `backups` có
  danh sách quyền riêng, chỉ cho tài khoản Windows này.
- Bản này chỉ để khôi phục tại chỗ, bằng `restore --pre-upgrade` (bên dưới), và chỉ khi phiên bản
  đang cài là phiên bản trước lần nâng cấp (`from` của bản sao bằng revision đầu của payload);
  ngược lại báo `PRE_UPGRADE_NOT_FOR_THIS_VERSION`, không còn bản sao thì `PRE_UPGRADE_COPY_MISSING`.
  Sau khi khôi phục, bản sao vẫn được giữ và tự xóa theo quy tắc trên.
- Cơ sở dữ liệu mới tạo, cơ sở dữ liệu đã đúng revision, và cơ sở dữ liệu do bản mới hơn ghi
  (`DATABASE_NEWER_THAN_APPLICATION`) thì không dump.
- Major PostgreSQL cố định trong suốt vòng đời định dạng dữ liệu; nếu phải đổi thì bộ cài giữ
  `pgsql` của major cũ bên cạnh cho tới khi chuyển xong.

**Sao lưu và khôi phục cho quản trị viên** (STATUS mục 3; thiết kế đầy đủ:
`docs/design/BACKUP_RESTORE.md`). Phần lệnh đã có (`cv_api/standalone/backup.py`, `restore.py`,
`recovery.py`); màn hình Cài đặt và việc vỏ Tauri chạy khôi phục ở lần mở sau thuộc PR sau.

- **Sao lưu** (`backup --to <thư mục>`), chạy được cả khi ứng dụng đang mở. Một giao dịch
  REPEATABLE READ xuất snapshot; `pg_dump --snapshot` dump đúng snapshot đó ra stdout, Python băm và
  ghi thẳng vào thư mục đích (đường dẫn đích không bao giờ đến tay chương trình PostgreSQL). Danh
  sách tài liệu đọc từ cùng snapshot, chỉ gồm tệp còn phải có trên đĩa (bỏ bản đã được dọn và tài
  liệu bị cách ly). Mỗi tệp được kiểm SHA-256 lúc chép, và mọi tệp được **đọc lại từ đích** trước
  khi thư mục `cv-backup-….partial` được đổi thành tên thật `cv-backup-YYYYMMDD-HHMMSS`. Bên trong:
  `manifest.json`, `database.dump`, `documents\<khóa>`, bản chép nhật ký xóa và `README.txt`. Thư
  mục được khóa ACL cho tài khoản này khi ổ đĩa hỗ trợ (`protected` trong kết quả; ổ FAT/exFAT
  không có ACL; thư mục chia sẻ trên mạng không được đặt ACL, vì máy chủ kiểm quyền theo tài khoản
  của nó). Bản dump không chứa biên nhận lệnh nhân viên (`cv.auth_command`, có mã HMAC của mật
  khẩu lúc tạo tài khoản); khôi phục đặt `command_secret` mới.
- **Bản sao lưu không mã hóa** (quyết định của chủ dự án ngày 09/12/2026). Nó chứa dữ liệu cá nhân
  thật dạng rõ, kèm mã băm mật khẩu argon2 của tài khoản ứng dụng; dòng kết quả của lệnh
  (`"encrypted": false` và một câu cảnh báo) và `README.txt`
  trong thư mục nói rõ điều đó. Ai tự nạp `database.dump` vào PostgreSQL bằng công cụ khác thì
  bỏ qua hàng rào riêng tư. Mã hóa kèm khóa khôi phục in ra giấy là việc của một PR sau.
- **Ứng dụng không bao giờ tự xóa bản sao lưu.** Việc nhắc xóa bản cũ hơn 30 ngày thuộc PR màn hình
  Cài đặt.
- **Khôi phục chỉ tại chỗ**: cùng máy, cùng tài khoản Windows, cùng thư mục dữ liệu. Bản sao lưu
  của bản cài khác (khác `instance_id`, khác danh tính kho tài liệu, hay nhật ký nhắc tới một cơ quan
  không có ở đây) bị từ chối bằng `BACKUP_FROM_OTHER_INSTALLATION` trước khi ghi gì. Khôi phục sang
  máy hay tài khoản khác không được hỗ trợ.
- **Khôi phục** (`restore --from <bản sao lưu>`, khi ứng dụng đóng): kiểm toàn bộ SHA-256 trước khi
  đụng vào dữ liệu; bản của schema mới hơn bị từ chối (`BACKUP_NEWER_THAN_APPLICATION`). Không dựng
  cụm thứ hai: `pg_restore` vào cơ sở dữ liệu tạm `cv_manager_restore` của cụm đang có rồi đổi tên
  hai cơ sở dữ liệu trong một giao dịch; dữ liệu cũ nằm ở `cv_manager_previous` cho tới khi dữ liệu
  mới được xác nhận. Xác nhận gồm: migrate lên revision của bản đang cài, kiểm kho tài liệu là của
  bản cài này, **áp lại mọi lần xóa, rút đồng ý, thu hồi chính sách và mọi tin nhắn, thông báo
  quản trị viên đã xóa** của nhật ký sống và của bản
  chép nhật ký trong bản sao lưu, chấm dứt mọi phiên đăng nhập, rồi mới chép từ bản sao lưu những
  tài liệu dữ liệu mới còn cần mà kho đang thiếu. Kho tài liệu sống không bị ghi gì trước khi xác
  nhận; sau đó các tệp được đưa vào kho và mọi tệp dữ liệu mới không nhắc tới (tải lên sau thời
  điểm sao lưu, tệp của người đã bị xóa) bị xóa khỏi kho. Lỗi trước khi xác nhận thì dữ liệu cũ được
  đặt lại (`RESTORE_FAILED`, hoặc mã cụ thể như `RESTORE_DOCUMENTS_INCOMPLETE`).
- **Bị ngắt giữa chừng**: pha nằm ở `restore-state.json`; `prepare` đọc nó trước khi làm gì khác.
  Chưa xác nhận thì đặt lại dữ liệu cũ (kết quả `prepare` có `"restore": "rolled_back"`); đã xác
  nhận thì làm nốt (`"restore": "completed"`). Đừng xóa `restore-state.json` hay thư mục `restore\`
  bằng tay (`RESTORE_ROLLBACK_FAILED`, `RESTORE_UNFINISHED` nói vậy). Trong lúc đó `backup` từ chối
  (`RESTORE_PENDING`); `recover-secrets` vẫn chạy được vì làm nốt hay hoàn tác đều cần khóa.
- **Bản sao trước nâng cấp**: `restore --pre-upgrade`, cùng các bước trên; bản sao không có tài liệu
  nên mọi tài liệu cơ sở dữ liệu cũ cần phải còn trong kho.
- Cho màn hình Cài đặt (PR sau): `backup-inspect --from <thư mục> [--verify] [--pre-upgrade]` liệt kê
  bản sao lưu, mức tương thích và số lần xóa/rút đồng ý sau thời điểm sao lưu sẽ được áp lại;
  `restore --request` kiểm nhanh rồi ghi `restore-request.json` để lần mở sau chạy
  `restore --pending`.

**Thủ tục bằng dòng lệnh** (bản cho quản trị viên: hướng dẫn vận hành mục 8). Khi ứng dụng đã
đóng; `<P>` là thư mục `payload` của bản cài, `<D>` là thư mục dữ liệu, ví dụ
`%LOCALAPPDATA%\org.coursework.agencycv`:

```text
<P>\python\python.exe -I -m cv_api.standalone backup  --payload <P> --data <D> --to E:\SaoLuu
<P>\python\python.exe -I -m cv_api.standalone restore --payload <P> --data <D> --from E:\SaoLuu\cv-backup-20261209-153012
<P>\python\python.exe -I -m cv_api.standalone recover-secrets --payload <P> --data <D>
```

Lệnh in các dòng tiến độ rồi một dòng JSON kết quả; từ chối thì in mã lỗi ra stderr và thoát 3.

- **Khóa không mở được** (`SECRETS_UNREADABLE`, `SECRETS_MISSING`, `SECRETS_REJECTED`): chạy
  `recover-secrets`, rồi mở lại ứng dụng. Dữ liệu không đổi.
- **Cụm hỏng** (ứng dụng không khởi động được với `CLUSTER_START_FAILED` hay `CLUSTER_DAMAGED`, hoặc
  cơ sở dữ liệu không đọc được): khôi phục thường báo `RESTORE_JOURNAL_NOT_SYNCED` vì không đọc được
  hàng rào hiện tại để đối chiếu. Nếu chấp nhận rằng những lần xóa hay rút đồng ý xảy ra ngay lúc
  sự cố có thể chưa được ghi vào nhật ký, chạy lại với `--accept-unsynced-journal`. Lệnh chỉ chạy
  khi `erasure-journal.jsonl` còn và nguyên vẹn (nếu không: `RESTORE_JOURNAL_UNAVAILABLE`, không cờ
  nào vượt qua được, hãy liên hệ người hỗ trợ) và bản sao lưu đúng là của kho tài liệu này. Khóa
  mất hay hỏng cùng lúc thì lệnh niêm phong khóa mới cho cụm mới (khóa cũ giữ tới khi xác nhận);
  `recover-secrets` không chạy được trên cụm không khởi động (`CLUSTER_START_FAILED`). Cụm hỏng được đổi tên thành
  `pg.damaged-<thời điểm>`, một cụm mới được tạo, bản sao lưu được nạp và nhật ký được áp lại như
  thường. Bị ngắt trước khi xác nhận thì cụm hỏng được đặt lại đúng chỗ cũ; xong thì
  `pg.damaged-…` bị xóa (nó chứa dữ liệu cá nhân, có thể của người đã bị xóa). Màn hình lỗi khởi
  động không có nút cho việc này (quyết định của chủ dự án ngày 09/12/2026).

**Giới hạn còn lại** (DAT-007 yêu cầu nói rõ):

- Bản sao lưu cũ vẫn chứa dữ liệu của người bị xóa sau thời điểm sao lưu cho tới khi quản trị viên
  tự xóa thư mục đó. Khôi phục bằng ứng dụng thì những người đó bị xóa lại; khôi phục bằng công cụ
  khác thì không.
- Nhật ký hàng rào (`erasure-journal.jsonl`) chỉ chứa loại, mã cơ quan, mã đối tượng và thời điểm;
  không có tên, liên hệ, khóa tệp hay nội dung. Đó vẫn là dữ liệu cá nhân đã bí danh hóa (ghép với
  một bản sao lưu cũ thì chỉ ra một người), và nó cho biết có bao nhiêu lần xóa, rút đồng ý, thu
  hồi, xóa tin nhắn, xóa thông báo và vào lúc nào. Nó được giữ chỉ để áp lại lên các bản sao cũ hơn.
- Đưa cả thư mục dữ liệu về trạng thái cũ bằng công cụ ngoài ứng dụng (System Restore, Previous
  Versions, chép đè thư mục) thì cơ sở dữ liệu và nhật ký cùng quay lại; ứng dụng không phát hiện
  được.
- Nhật ký đi sau cơ sở dữ liệu một khoảng bằng một lần ghi (thông báo `LISTEN` sau khi commit). Mất
  hẳn một lần xóa cần cơ sở dữ liệu hỏng đúng trong khoảng đó **và** một lần khôi phục với
  `--accept-unsynced-journal`, mà người dùng phải xác nhận.
- Phần dữ liệu đã xóa có thể còn trên vùng trống của ổ đĩa.
- Đọc lại ngay sau khi ghi có thể đến từ bộ nhớ đệm của Windows thay vì từ ổ đĩa;
  `backup-inspect --verify` sau khi cắm lại ổ là phép kiểm đầy đủ.
- Phiên bản cũ hơn tính năng này không áp lại được nhật ký; quay về dưới nó không được hỗ trợ.

## 12. Kiểm thử và CI

- `tests/python/test_standalone_runtime.py`: bí mật, cổng, đường dẫn ASCII, cấu hình lúc chạy, khóa
  một API.
- `tests/standalone/`: tự dựng cụm PostgreSQL riêng (cần PostgreSQL 18 trên PATH, như
  `tests/database`), không dùng cụm kiểm thử chung. Bước "Standalone runtime tests" trong `ci.yml`
  chạy sau bước "PostgreSQL 18"; thư mục đã thêm vào mypy.
- PR giao diện: kiểm thử `.mjs` cho màn hình thiết lập, cấu hình lúc chạy, nhãn dữ liệu tổng hợp ở
  profile `standalone`; đăng ký trong `ci.yml` và `scripts/tasks.mjs`.
- Rust: `cargo clippy --locked -- -D warnings`, `cargo fmt --check`; hành vi qua bài khói trên bộ cài.

## 13. Thứ tự làm (mỗi dòng một PR)

1. **Runtime standalone ở Python** (nhánh `claude/standalone-runtime`): các lệnh ở mục 2, gỡ chặn
   origin cho `standalone`, cấu hình mẫu, kiểm thử tích hợp. Chạy CI GitHub.
2. **Thử giả định trên runner và dựng payload**: công thức payload, sổ ghim, giấy phép,
   `release.yml` chỉ dựng payload và chạy bài khói không giao diện. Kiểm các giả định của mục 16 trên
   runner trước khi xây tiếp.
3. **Giao diện**: thiết lập lần đầu, chính sách mặc định, cấu hình lúc chạy, tách `refresh.ts`, nhãn
   dữ liệu tổng hợp.
4. **Vỏ Rust và bộ cài**: Job Object, một bản, cửa sổ chờ, cửa sổ chính, CSP đúng cổng, IPC, hộp
   thoại lỗi gốc, kiểm payload, lớp phủ NSIS, hook, WebView2, bài khói trên bộ cài.
5. **Gói mô hình AI**.
6. **Nâng cấp**.
7. **Sao lưu và khôi phục**, nhật ký xóa, `recover-secrets`.
8. **Bản portable** (nếu chủ dự án giữ), runtime GPU trong ứng dụng, hướng dẫn cài đặt và vận hành.

Kiểm định trên máy Windows sạch, ngắt mạng là bước của chủ dự án, không phải một PR.

## 14. Vận hành

- Số phiên bản lấy từ `infra/config/release-installed.json`; `tests/python/test_packaging_consistency.py`
  buộc mọi tệp khác mang cùng số. Nó hiện trong **Cài đặt** → **Cập nhật phần mềm** và trong tên tệp
  bộ cài.
- Log: `postgresql.log` và `api.log` đổi tệp khi quá 5 MiB, xét lúc cơ sở dữ liệu hay API khởi động;
  log API và log của các lệnh nằm trong `logs\`; không chứa mật khẩu hay câu lệnh SQL (đã kiểm thử
  phần mật khẩu). Mọi dòng log của tiến trình API, lỗi của AI runner và `standalone-error.log` đi
  qua `cv_foundation.safe_logging`: một exception chỉ được ghi bằng tên loại, mã (mã dự án,
  SQLSTATE, errno/winerror, status) và khung gọi (tệp, dòng, hàm), không bao giờ `str(exception)`,
  vì lỗi pydantic/FastAPI trích giá trị đầu vào, lỗi psycopg trích dòng DETAIL và `OSError` trích
  tên tệp. Uvicorn không có cấu hình log riêng (`log_config=None`), nên dòng "Exception in ASGI
  application" cũng đi qua bộ định dạng đó; `ClosedModel` đặt `hide_input_in_errors`. stderr của
  `pg_dump`/`pg_restore` chỉ giữ các dòng của chính chương trình, bỏ DETAIL/CONTEXT/câu lệnh; mỗi
  dòng bị cắt tại dấu ngoặc đầu tiên mở một giá trị, thay bằng `"?"` (tên đối tượng SQL viết thường
  đứng sau `table`, `constraint`, `column`... được giữ). Vì không biết giá trị kết thúc ở đâu (có
  thể chứa dấu ngoặc và xuống dòng), sau một giá trị hay một dòng bị bỏ thì chỉ giữ dòng có chữ cố
  định (`while PROCESSING TOC:`, `warning: errors ignored on restore: N`;
  `standalone/tool_log.py`). Hai chương trình chạy với `LANGUAGE`, `LC_MESSAGES`, `LANG` bằng `C`
  để in tiếng Anh: Windows tiếng Đức hay tiếng Pháp sẽ dịch thông báo, đặt giá trị trong `« »` và
  in `Detail:`, bộ lọc không đọc được. Chạy qua đường dẫn 8.3 (thư mục cài có tên không phải
  ASCII), `pg_restore.exe` tự xưng `PG_RES~2`; `tool_log` biết tên đó và ghi lại thành `pg_restore`.
  `tests/python/test_safe_logging.py` kiểm bằng chuỗi đánh dấu (uvicorn thật, AI runner,
  `standalone-error.log`, `pg_restore`). Còn lại: bài khói chạy một lượt AI với runtime thật rồi
  quét `tmp\` (log của llama-server).
- Hướng dẫn: dữ liệu nằm đâu, cảnh báo SmartScreen (không ký số), phần mềm diệt vi-rút, ô xóa dữ
  liệu khi gỡ.

## 15. Câu hỏi mở cho chủ dự án

1. **Nhãn "chỉ dữ liệu tổng hợp".** `settings.py` buộc `privacy.data_class = "synthetic-only"`. Đề
   nghị: giữ, và giao diện thực thi điều đó ở bản cài (nhãn thường trực, ô xác nhận ở màn hình
   thiết lập, ở biểu mẫu ứng viên và ở lô sàng lọc). Dùng hồ sơ thật là quyết định về trách nhiệm dữ
   liệu cá nhân, cần một PR riêng.
2. **Bản portable.** Chạy được trên một máy, nhưng thư mục dữ liệu không mang sang máy khác (kho tài
   liệu ghim theo NTFS, bí mật DPAPI theo người dùng). Đề nghị: làm sau bộ cài, và ghi rõ giới hạn
   này; hoặc hoãn hẳn.
3. **Quên mật khẩu quản trị viên.** Từ migration 0062, một quản trị viên khác đặt lại được. Nơi chỉ
   có một quản trị viên thì vẫn không có đường đặt lại. Đề nghị: lệnh đặt lại cục bộ do vỏ
   gọi (migration mới, ghi nhật ký kiểm toán, đóng mọi phiên), dựa trên nguyên tắc tài khoản Windows
   là chủ dữ liệu; hoặc ghi rõ là không khôi phục được.
4. **Giấy phép**: mô hình d1-3B (LFM) và DLL CUDA của NVIDIA không do dự án phân phối (người dùng tự
   tải từ nguồn chính thức), vẫn cần chủ dự án đọc điều khoản dùng; giấy phép Visual Studio làm căn
   cứ phân phối DLL VC++.
5. **Máy Windows sạch hoặc máy ảo** để kiểm định bộ cài.

## 16. Giả định chưa kiểm

Kiểm trên runner ở PR 2 trước khi dựa vào:

- python-build-standalone `install_only_stripped` 3.13.15 chạy được sau khi chép sang thư mục khác,
  có dấu;
- nội dung zip EDB, DLL VC++ cần cho `postgres.exe` và `llama-server.exe`;
- `pg_ctl` trong Job Object của vỏ (đã đọc mã nguồn `pg_ctl.c`: nó bỏ qua việc tạo job riêng khi đã ở
  trong job; chưa chạy thử);
- `on_web_resource_request` đặt CSP lúc chạy trên Tauri 2.12.3;
- dung lượng bộ cài so với giới hạn artifact.

Đã kiểm (không còn là giả định): initdb, pg_ctl với thư mục có dấu qua tên 8.3; llama-server với
đường dẫn có dấu; Tauri NSIS theo người dùng cài không cần quyền quản trị, thư mục cài mặc định,
bốn hook; trình cài Evergreen cài theo người dùng khi không nâng quyền; Windows 11 có sẵn WebView2;
hai kho mô hình tải ẩn danh được, có chuyển hướng CDN.

## 17. Sửa đổi tài liệu đi kèm

- RELEASE_CONTRACT.md: sửa đổi có ngày cho gói mô hình riêng (REL-004, REL-006, câu "no model
  download"; nghiệm thu REL-006 thành "bộ cài cùng gói mô hình chuyển riêng, máy ngắt mạng"), phạm vi
  chỉ offline, WebView2 Evergreen thay Fixed Version, Python giữ vòng đời có trạng thái dưới Job
  Object của Rust, worker tài liệu chạy trong API, quyết định về portable.
- ACCEPTANCE_LEDGER (REL-012, CI-004), DEFERRED_SCOPE, PHASE_ROADMAP theo quyết định về portable.
- ARCHITECTURE.md (WebView gọi thẳng API loopback), CONFIGURATION.md (trình khởi chạy standalone,
  CSP desktop), DEVELOPMENT.md, REPRODUCIBILITY.md (các câu "không tải mô hình"),
  `icons/vanh-mo/README.md`.
