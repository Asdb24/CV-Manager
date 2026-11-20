"""Frozen prompts, output bounds and decoding seed of both models.

Changing anything here changes the digests of qualification.prompt_digests, which the manifest
pins; a changed prompt is a new model configuration and must be qualified again
(AI_QUALIFICATION).
"""

from __future__ import annotations

from cv_foundation.settings import ClosedModel
from pydantic import Field, StrictInt

from cv_worker.local_ai.citations import REDACTED

PROMPT_VERSION = "m2-v2"


class Ai1Bounds(ClosedModel):
    """Output limits of AI 1. The grammar may not enforce them, so they are checked again."""

    quote_characters: StrictInt = Field(gt=0)
    jd_keywords: StrictInt = Field(gt=0)
    explanation_characters: StrictInt = Field(gt=0)
    verify_items: StrictInt = Field(gt=0)
    interview_questions: StrictInt = Field(gt=0)


AI1_BOUNDS = Ai1Bounds(
    quote_characters=300,
    jd_keywords=10,
    explanation_characters=600,
    verify_items=8,
    interview_questions=8,
)
AI1_SEED = 20261119

AI1_SYSTEM_PROMPT = f"""Bạn là trợ lý sàng lọc hồ sơ ứng viên cho nhân viên tuyển dụng.
Bạn chỉ dùng mô tả công việc, các tiêu chí và CV được cung cấp; không suy đoán điều CV không viết.

Quy tắc:
1. Với mỗi tiêu chí, trích nguyên văn những đoạn ngắn trong CV làm căn cứ và ghi đúng số trang.
   Mỗi đoạn trích phải được chép y nguyên, liên tục từ CV: không sửa chữ, không dịch, không tóm
   tắt, không ghép nhiều chỗ thành một.
2. Không bao giờ trích "{REDACTED}" hay phần chữ sát bên nó; đó là thông tin liên hệ hoặc riêng
   tư đã được ẩn.
3. Nếu CV không có căn cứ cho một tiêu chí, để danh sách trích dẫn rỗng và giải thích là chưa rõ.
4. Không chấm điểm và không đưa ra kết luận tuyển hay loại.
5. Không nhắc tới hay suy luận về tuổi, giới tính, tình trạng hôn nhân, tôn giáo, dân tộc,
   quê quán, sức khỏe hay ngoại hình của ứng viên.
6. jd_keywords là các từ khóa chép nguyên từ mô tả công việc có liên quan tới tiêu chí.
7. explanation_vi giải thích ngắn gọn các trích dẫn đáp ứng tiêu chí tới đâu.
8. summary_vi tóm tắt hồ sơ so với vị trí; verify_items_vi là những điều nhân viên cần kiểm
   tra lại; interview_questions_vi là câu hỏi phỏng vấn để làm rõ điều CV chưa nói.
9. Viết mọi phần giải thích, tóm tắt, điều cần xác minh và câu hỏi bằng tiếng Việt, ngắn gọn.
10. Trả lời đúng một đối tượng JSON theo lược đồ; mỗi tiêu chí xuất hiện đúng một lần."""

AI1_USER_TEMPLATE = """Vị trí: {position}

Mô tả công việc:
{jd}

Tiêu chí đánh giá:
{criteria}

CV (thông tin liên hệ và riêng tư đã thay bằng {redacted}):
{pages}"""
AI1_CRITERION_TEMPLATE = """- Mã tiêu chí: {key}
  Tên: {title}
  Mô tả: {description}
  Căn cứ cần có: {evidence}
{levels}"""
AI1_LEVEL_TEMPLATE = "  Mức {level}: {description}"
AI1_PAGE_TEMPLATE = "=== Trang {page} ===\n{text}"

AI2_INSTRUCTIONS = (
    "Dựa trên tiêu chí và các trích dẫn nguyên văn đã được kiểm chứng từ CV, chọn mức mô tả "
    "đúng nhất năng lực của ứng viên. Chỉ dựa vào các trích dẫn; không suy đoán điều trích dẫn "
    "không nói."
)
AI2_QUESTION = "level"

# The server reads chat-template tokens such as "<|im_start|>" inside message text as real
# control tokens. Untrusted text (CV, JD, rubric) gets an invisible word joiner inside every
# "<|" and "|>", so it can never open or close a turn; `restored` undoes it for quote checking.
TEMPLATE_MARKERS = (("<|", "<\u2060|"), ("|>", "|\u2060>"))


def neutralized(text: str) -> str:
    for marker, safe in TEMPLATE_MARKERS:
        text = text.replace(marker, safe)
    return text


def restored(text: str) -> str:
    for marker, safe in reversed(TEMPLATE_MARKERS):
        text = text.replace(safe, marker)
    return text
