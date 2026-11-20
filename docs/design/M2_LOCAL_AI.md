# M2 – Hai AI local: bản phác thảo thiết kế

Ngày 19/11/2026. Viết trước khi code theo quy trình architect. Mọi sai lệch khi cài đặt phải
được ghi vào mục "Sai lệch đã chấp nhận" ở cuối, kèm người chấp nhận; không sửa bản vẽ chỉ để
hợp lý hóa code đã viết.

## Bối cảnh đã kiểm chứng

Thử thật trên máy phát triển (llama.cpp **b11681**, CPU, 6 luồng, nạp tuần tự):

| | AI 1: Qwen3.5-4B Q4_K_M | AI 2: LiquidAI d1-3B Q8_0 |
|---|---|---|
| Nạp | 4,7 s | 3,6 s |
| RAM đỉnh | 3,5 GB (ngữ cảnh 16 384) | 3,0 GB (ngữ cảnh 8 192) |
| Kết quả | JSON theo lược đồ, tắt "thinking", 3/3 trích dẫn đúng nguyên văn, tiếng Việt tốt | `/v1/systemone`: 2,9 s/tiêu chí, trả `choice` + `probabilities` 1–5 |
| Tốc độ sinh | ~10 token/s | không sinh token |

Hệ quả: giữ b11681; mỗi mô hình dưới trần 5 GiB khi nạp lần lượt; phần viết của AI 1 phải giới
hạn độ dài (~1 200 token) để cả CV dưới 180 s (R3 trong `docs/process/AI_QUALIFICATION.md`).

## Hai phương án

**A. Trình chạy trong tiến trình API.** Một luồng chạy nền duy nhất (`AiJobRunner`) trong API
nhận việc từ bảng `cv.ai_assessment_job`, gọi `Supervisor` để bật/tắt `llama-server` lần lượt,
ghi kết quả qua hàm SQL. Giống cách trích xuất PDF đang chạy trong API.

**B. Trình chạy trong tiến trình worker riêng.** Worker thăm dò hàng đợi trong database, sở hữu
`llama-server`; API chỉ tạo việc và đọc kết quả.

| Tiêu chí | A | B |
|---|---|---|
| Ai sở hữu trạng thái | DB sở hữu việc; `Supervisor` sở hữu tiến trình mô hình | như A, thêm lease giữa hai tiến trình |
| Số tiến trình phải giám sát (M3) | API + llama-server | API + worker + llama-server |
| Khi API khởi động lại | việc `running` → `failed AI_INTERRUPTED` | worker tiếp tục được |
| Độ phức tạp M2 | thấp | cao hơn (lease, cấu hình, dev_stack) |

**Chọn A.** App là desktop một người dùng; khởi động lại API hiếm và có cách xử lý rõ. Mã của
`Supervisor`, `ai1`, `ai2`, `pipeline` không phụ thuộc nơi chạy, nên M3 có thể chuyển sang
tiến trình riêng do Rust giám sát mà không viết lại.

## Quyết định cho các câu hỏi mở

1. `AI_QUALIFICATION.md` thắng tài liệu E5 cũ; sửa các tài liệu cũ trong cùng M2.
2. Không đạt kiểm định thì phát hành với AI tắt (`enabled=false`, "AI chưa đạt kiểm định").
3. AI 1 nhận toàn văn trang đã ẩn liên hệ/riêng tư (`[đã ẩn]`); dữ kiện đã duyệt chỉ dùng để
   gợi ý căn cứ (`suggested_review_ids`).
4. Mức AI được lưu nguyên; xác nhận vẫn cần nhân viên chọn dữ kiện làm căn cứ, và `level_cap`
   vẫn áp dụng. Khi trần thấp hơn mức AI, giao diện buộc thêm căn cứ hoặc sửa mức kèm lý do.
5. AI không dùng được trả **409 `AI_UNAVAILABLE`** kèm `reason`, không dùng 503 (503 nghĩa là
   "gửi lại cùng khóa").
6. Chỉ thị cho d1 viết bằng tiếng Việt, cố định bằng digest trong manifest.
7. Bản cài: lõi không kèm mô hình, gói AI tách riêng (chủ dự án quyết ở M4).

## Kiểu dữ liệu và chữ ký

### Cấu hình (`packages/foundation/src/cv_foundation/settings.py`)

`Resources.ai_*` bị xóa. Thêm mục `Settings.local_ai: LocalAISettings`:

```python
class LocalAISettings(ClosedModel):
    enabled: bool
    peak_working_set_bytes: int            # ≤ 5 368 709 120, đo bằng PSAPI
    memory_headroom_bytes: int             # RAM trống tối thiểu ngoài kích thước mô hình
    threads: int                           # 1..64
    ai1_context_tokens: int                # 16 384
    ai2_context_tokens: int                # 8 192
    ai1_max_tokens: int                    # ~1 200
    startup_timeout_ms: int
    request_timeout_ms: int
    task_timeout_ms: int                   # ≤ 600 000, mặc định 180 000
    ai2_min_probability: Decimal           # "0.5"
    ai2_min_margin: Decimal                # "0.10"
    quotes_per_criterion: int              # 3
```

`Dependencies` thêm `model_root` và `runtime_root` (đường dẫn, không viết cứng tên file; tên
file và mã băm chỉ nằm trong manifest).

### Manifest (`contracts/model-manifest.json`, thay manifest E5)

```python
class AssetRole(StrEnum): RUNTIME = "runtime"; AI1 = "ai1"; AI2 = "ai2"
class Asset(ClosedModel): role: AssetRole; path: str; bytes: int; sha256: str
class LocalAIManifest(ClosedModel):
    version: Literal["local-ai-v2"]
    runtime_tag: str                       # "b11681"
    assets: list[Asset]                    # đường dẫn tương đối với runtime_root / model_root
    models: dict[Literal["ai1", "ai2"], ModelSource]   # repo, revision, file, license
    prompts: dict[Literal["ai1", "ai2"], str]          # sha256 của prompt đã cố định
    quote_normalization: Literal["NFC+ws-collapse"]
```

`verify(manifest, runtime_root, model_root) -> Verification` với
`state ∈ {ready, disabled, runtime_missing, model_missing, model_corrupt}`; băm được nhớ theo
(đường dẫn, kích thước, mtime). `/ready` báo `local_ai` từ đây, không bao giờ nạp mô hình để
kiểm tra.

### Gói chạy (`apps/worker/src/cv_worker/local_ai/`)

```python
# supervisor.py
class ModelRole(StrEnum): AI1 = "ai1"; AI2 = "ai2"
class LocalAIError(Exception): code: str   # AI_RUNTIME_MISSING, AI_MODEL_MISSING,
    # AI_MEMORY_UNAVAILABLE, AI_MEMORY_LIMIT, AI_START_TIMEOUT, AI_TIMEOUT,
    # AI_OUTPUT_INVALID, AI_CRASHED, AI_INTERRUPTED
class Launcher(Protocol):
    def __call__(self, argv: list[str], env: dict[str, str]) -> subprocess.Popen[bytes]: ...
class ModelClient:
    def post(self, path: str, body: dict[str, object], timeout_s: float) -> dict[str, object]: ...
class Supervisor:
    def __init__(self, settings: LocalAISettings, paths: LocalAIPaths,
                 launcher: Launcher = popen_launcher) -> None: ...
    @contextmanager
    def model(self, role: ModelRole) -> Iterator[ModelClient]:
        """Một mô hình tại một thời điểm (khóa), kiểm RAM trước khi nạp, chờ /health,
        lấy mẫu working set mỗi 250 ms và giết khi vượt trần, luôn giết khi thoát."""

# citations.py
def redact_pages(pages: Sequence[str], hidden: Sequence[Span]) -> list[str]
def normalize(text: str) -> str                      # NFC + gộp khoảng trắng
def locate(quote: str, pages: Sequence[str]) -> Quote | None   # trang, start, end trên văn bản đã ẩn

# ai1.py
class Ai1Output(ClosedModel):
    criteria: list[Ai1Criterion]   # criterion_key, jd_keywords, quotes[{page, text}], explanation_vi
    summary_vi: str; verify_items_vi: list[str]; interview_questions_vi: list[str]
def ai1_request(inp: EvaluationInput, settings: LocalAISettings) -> dict[str, object]
def run_ai1(client: ModelClient, inp: EvaluationInput, settings: LocalAISettings) -> Ai1Output

# ai2.py
class Ai2Decision(ClosedModel):
    level: int | None; probabilities: dict[str, float] | None
    p_max: float | None; margin: float | None
    reason: Literal["scored", "no_quotes", "low_confidence"]
def admitted_choice(answer: Mapping[str, object], min_p: Decimal, min_margin: Decimal) -> Ai2Decision
def run_ai2(client: ModelClient, criterion: CriterionBrief, quotes: Sequence[Quote],
            settings: LocalAISettings) -> Ai2Decision

# pipeline.py
def evaluate(supervisor: Supervisor, inp: EvaluationInput, settings: LocalAISettings) -> AiProposalDraft
    # AI 1 → tắt → kiểm trích dẫn → AI 2 từng tiêu chí (không trích dẫn hợp lệ → Chưa rõ, không gọi) → tắt
```

### Hợp đồng đề xuất (`packages/foundation/src/cv_foundation/ai_proposal_contracts.py`)

```python
AiJobState = Literal["queued", "running", "completed", "failed"]
class AiJob(ClosedModel): id; application_id; state: AiJobState; error_code: str | None; created_at; finished_at
class AiQuote(ClosedModel): page: int; start: int; end: int; text: str
class AiCriterionProposal(ClosedModel):
    criterion_key: str; level: int | None; reason: Literal["scored", "no_quotes", "low_confidence"]
    probabilities: dict[str, float] | None; quotes: list[AiQuote]; jd_keywords: list[str]
    explanation_vi: str; suggested_review_ids: list[UUID]
class AiProposal(ClosedModel):
    id; job_id; application_id; rubric_definition_id; runtime_tag; manifest_digest
    criteria: list[AiCriterionProposal]; summary_vi: str
    verify_items_vi: list[str]; interview_questions_vi: list[str]; rejected_quotes: int; created_at
```

`AssessmentContext.ai` thành `Literal["unavailable", "idle", "running", "failed"]` kèm
`ai_reason: str | None`, `job: AiJob | None`, `proposal: AiProposal | None`.
`RatingInput` thêm `override_reason: str | None`; `AssessmentWrite` thêm `ai_proposal_id: UUID | None`.

### Database (migration `0052_ai_proposal`)

- `cv.ai_assessment_job`: một việc chưa kết thúc mỗi đơn vị (unique index một phần);
  `ai_job_create_v1`, `ai_job_claim_v1`, `ai_job_complete_v1(job, proposal jsonb)`,
  `ai_job_fail_v1(job, code)`, `ai_job_interrupt_running_v1()` (gọi khi API khởi động).
- `cv.ai_assessment_proposal`: chỉ thêm; `ai_job_complete_v1` kiểm mỗi tiêu chí của rubric
  xuất hiện đúng một lần và mức ∈ 1..5 hoặc null.
- `cv.assessment_rating.override_reason`, `CHECK ((source='ai_overridden') = (override_reason IS NOT NULL))`.
- `assessment_write_v3(..., ai_proposal_id)`: **SQL tự suy ra `source`** — không có đề xuất →
  `staff`; mức trùng mức AI → `ai_confirmed`; khác → `ai_overridden` và bắt buộc lý do.
  Thu quyền gọi `assessment_write_v2` của runtime.

### API

- `POST /staff/v1/applications/{id}/ai-assessments` (khóa thao tác) → **202 `AiJob`**;
  409 `AI_UNAVAILABLE` (kèm `reason`) hoặc 409 `AI_BUSY`.
- `GET /staff/v1/applications/{id}/ai-assessments/latest` → `{job, proposal}`.
- Đề xuất không bao giờ tự ghi `cv.assessment`.

### Desktop

Khung Đánh giá thêm khối "Đề xuất AI": nút "Chạy AI", trạng thái (đang chạy/thất bại kèm lý do),
mỗi tiêu chí hiện mức AI, xác suất, trích dẫn (bấm để mở trang PDF), giải thích; nút
"Dùng đề xuất" điền sẵn mức; sửa khác mức AI thì bắt buộc lý do. Khối tóm tắt, điều cần xác minh
và câu hỏi phỏng vấn hiện riêng. AI tắt hoặc thiếu mô hình → "AI chưa khả dụng" kèm lý do; chấm tay
vẫn chạy như M1.

## Đơn vị việc (mỗi đơn vị kết thúc ở trạng thái kiểm chứng được)

1. **Dọn**: xóa E5 và khung AI cũ, đổi cấu hình sang `LocalAISettings`, manifest v2, `/ready`.
2. **Runtime**: `Supervisor` + `fake_llama_server` + test.
3. **AI**: `citations`, `ai1`, `ai2`, `pipeline` + test trên fake.
4. **Lưu và API**: migration 0052, dịch vụ, route, luồng chạy nền + test database/auth.
5. **Giao diện**: khối đề xuất AI + Playwright trên fake.
6. **Thật**: `scripts/ai_check.py` chạy hai mô hình thật, đo R2/R3; sửa tài liệu E5; README, STATUS.
7. **Review**: rà soát độc lập, sửa, chạy đủ bộ test, PR.

## Sai lệch đã chấp nhận

Đơn vị 1–4 ghi các sai lệch dưới đây; chủ dự án đã chấp nhận cả 16 mục ngày 20/11/2026.

1. `LocalAIManifest` thêm trường `server: str`: runtime gồm `llama-server.exe` và mọi `.dll` nó
   nạp, mỗi file là một asset `runtime` có mã băm riêng; `server` chỉ ra file được chạy và phải
   là một asset `runtime`.
2. `prompts` bắt buộc có cả `ai1` và `ai2`. Digest do `qualification.prompt_digests(settings)`
   tính bằng cách băm toàn bộ request AI 1 / AI 2 dựng từ một đầu vào mẫu cố định, gồm cả schema,
   tham số giải mã và bố cục state. Hàm nằm trong `qualification.py`, không ở `prompts.py`, để
   tránh import vòng. Digest lệch thì `/ready` báo `LOCAL_AI_PROMPT_MISMATCH`. Đổi
   `ai1_max_tokens` hay `quotes_per_criterion` cũng buộc kiểm định lại.
3. `verify(...)` chỉ trả `ready`, `runtime_missing`, `model_missing`, `model_corrupt`; trạng thái
   `disabled` do `check(settings, manifest)` trả khi `local_ai.enabled` là `false`, vì `verify`
   không nhận cấu hình. `Verification` có thêm `asset` (file hỏng đầu tiên) chỉ để ghi log;
   `/ready` không trả trường này. Mã khi sẵn sàng là `LOCAL_AI_READY`.
4. `Supervisor.model(role, *, deadline=None)`: chờ `/health` tới `min(startup_timeout, deadline)`.
   Hết hạn của task thì báo `AI_TIMEOUT` và giết ngay, không chờ 5 s. Thêm `Supervisor.stop()`:
   sau khi gọi, không mô hình nào được khởi động nữa, người gọi nhận `AI_INTERRUPTED`.
5. Mã lỗi mới `AI_INPUT_TOO_LONG` (prompt vượt `ai1_context_tokens`; server trả
   `exceed_context_size_error`). Độ dài chưa được đo trước khi nạp mô hình.
6. AI 2 không gọi `/slots/0?action=erase`: bản b11681 từ chối slot action khi thiếu
   `--slot-save-path`. Mỗi request vẫn bắt đầu "nguội" nhờ `-np 1`, `--cache-ram 0`,
   `--no-cache-prompt` và `cache_prompt: false`.
7. Tiến trình mô hình nhận môi trường theo danh sách cho phép (`SYSTEMROOT`, `SYSTEMDRIVE`,
   `WINDIR`, `TEMP`, `TMP`, `PATH` chỉ gồm thư mục runtime), chạy với `cwd` là thư mục runtime và
   nằm trong một Job Object để chết theo API. `/health` gửi không kèm khóa. Sau khi `/health`
   trả 200, phải xác nhận cổng thuộc đúng tiến trình con, rồi mới gửi khóa.
8. Văn bản không tin cậy (trang CV, JD, tiêu chí) được chèn U+2060 vào giữa `<|` và `|>` trước
   khi gửi cho mô hình. Câu trích được khôi phục trước khi định vị trong CV.
9. `VerificationState` thêm `checking` và `prompt_mismatch`. `LocalAIReadiness` kiểm tra rẻ
   (tồn tại, kích thước) trong request; việc băm chạy ở luồng nền, bắt đầu từ lifespan.
   `ggml*.dll` lạ cạnh `llama-server.exe` làm runtime không hợp lệ.
10. Test SQL của 0052 nằm trong `tests/auth/test_ai_proposal_sql.py`: `tests/database` chạy ở
    revision cũ `0017`, nên không test được 0052 ở đó.
11. 0052 viết lại `assessment_write_v1` để ghi `override_reason` và `ai_proposal_id`, vì đây là
    nơi duy nhất INSERT rating; phần chấm điểm và quy tắc căn cứ của 0051 giữ nguyên. Thêm
    `cv.assessment.ai_proposal_id` (lần chấm dựa trên đề xuất nào), `assessment_list_v3` và
    `assessment_record_v3`. Có lý do ghi đè mà mức trùng AI thì bị từ chối (422).
12. Mỗi việc AI có một bí mật 32 byte, chỉ nằm trong bộ nhớ API; DB lưu `runner_id` và SHA-256
    của bí mật. `claim`, `complete`, `fail`, `held` đều cần bí mật đó, nên một kết nối
    `cv_runtime` không giả được đề xuất. Thêm `ai_job_replay_v1` (gửi lại cùng khóa khi AI tắt vẫn
    nhận 202 với việc cũ) và `ai_job_held_v1` (bỏ đầu vào của việc đã rời hàng đợi).
13. Đầu vào đánh giá (trang CV đã ẩn, rubric, JD, dữ kiện) dựng ngay trong giao dịch tạo việc qua
    `ai_assessment_source_v1` và chỉ nằm trong bộ nhớ API. Vì vậy
    `ai_job_interrupt_running_v1(runner)` đánh hỏng cả việc `queued` lẫn `running` của tiến trình
    khác (`AI_INTERRUPTED`). Giả định mỗi database chỉ có một tiến trình API.
14. CV không có chữ thì việc vẫn được tạo nhưng hỏng ngay (202, `state=failed`). Mã mới:
    `AI_CV_TEXT_MISSING`, `AI_CV_TEXT_INVALID`, `AI_INPUT_INVALID`, `AI_RUNNER_FAILED`.
    `reason` của 409 `AI_UNAVAILABLE` có thêm `LOCAL_AI_RUNNER_STOPPED`.
15. Khi parser đã bỏ qua dòng (`omitted_assertion_lines > 0` hoặc chạm giới hạn assertion), mọi
    dòng không chứa trọn một assertion đều bị ẩn trước khi gửi AI 1, để thông tin liên hệ không
    lọt qua. Trong trường hợp này AI 1 mất cả tiêu đề mục (lệch quyết định 3).
16. `ai_job_complete_v1` bỏ các `suggested_review_ids` không còn dùng được và từ chối id ngoài
    phạm vi ứng viên. `latest` trả đề xuất mới nhất của hồ sơ, có thể thuộc việc trước; client
    so `job_id` để biết.
