"""Versioned aliases and section headings shared by all occupations."""

ONTOLOGY_VERSION = "pdf-ontology-v3"

SECTIONS = {
    "contact": (
        "liên hệ",
        "thông tin cá nhân",
        "contact",
        "personal information",
        "contact information",
        "references",
        "reference",
        "referees",
        "người tham chiếu",
        "người liên hệ",
        "thông tin tham chiếu",
        "người giới thiệu",
    ),
    "skills": ("kỹ năng", "chuyên môn", "skills", "technical skills", "competencies"),
    "work": ("kinh nghiệm", "kinh nghiệm làm việc", "experience", "work experience", "employment"),
    "education": ("học vấn", "đào tạo", "education", "qualifications"),
    "projects": ("dự án", "dự án tiêu biểu", "projects", "selected projects"),
    # Not "khóa học" alone: a heading may carry its content ("Khóa học: Excel, 2020 – 2021"),
    # and that common label under education would move the rest of the CV out of education.
    "certifications": ("chứng chỉ", "chứng chỉ và khóa học", "certifications"),
}

# Headings read only when they are the whole line. With content after a colon the same words
# are a field among personal details ("Trình độ học vấn: Cử nhân"), and opening a section there
# would show the unlabelled personal lines after it.
STANDALONE_HEADINGS = {
    "skills": ("kỹ năng chuyên môn", "kỹ năng nghề nghiệp", "kỹ năng mềm", "soft skills"),
    "work": (
        "quá trình công tác",
        "quá trình làm việc",
        "lịch sử làm việc",
        "kinh nghiệm chuyên môn",
        "kinh nghiệm công tác",
        "kinh nghiệm nghề nghiệp",
        "professional experience",
        "work history",
        "employment history",
        "career history",
    ),
    "education": (
        "trình độ học vấn",
        "trình độ chuyên môn",
        "quá trình học tập",
        "quá trình đào tạo",
        "bằng cấp",
        "academic background",
        "educational background",
    ),
    "projects": ("dự án cá nhân", "dự án học tập", "personal projects", "academic projects"),
    "certifications": ("certificates",),
}

# Headings read only without a colon or in capitals: in sentence case with a colon the same words
# label a part of a job ("Mục tiêu:", "Hoạt động:").
TITLE_HEADINGS = {
    # The evidence contract has no section of its own for activities. Like projects they are
    # things done beside a job, so their dates are neither work nor schooling.
    "projects": (
        "hoạt động",
        "hoạt động khác",
        "hoạt động ngoại khóa",
        "hoạt động ngoại khoá",
        "hoạt động xã hội",
        "activities",
        "extracurricular activities",
    ),
    # Statements about the candidate and personal interests: they end the section before them
    # and open none.
    "": (
        "mục tiêu",
        "mục tiêu nghề nghiệp",
        "tóm tắt",
        "giới thiệu",
        "giới thiệu bản thân",
        "summary",
        "professional summary",
        "profile",
        "about me",
        "objective",
        "career objective",
        "sở thích",
        "interests",
        "hobbies",
        "thông tin thêm",
        "additional information",
    ),
}

SKILLS = {
    "python": ("Python",),
    "sql": ("SQL", "PostgreSQL"),
    "network_administration": ("quản trị mạng", "network administration"),
    "financial_reporting": ("báo cáo tài chính", "financial reporting"),
    "account_reconciliation": ("đối soát", "account reconciliation"),
    "customer_relationship_management": ("CRM", "customer relationship management"),
    "business_development": ("phát triển kinh doanh", "business development"),
    "recruitment": ("tuyển dụng", "recruitment", "talent acquisition"),
    "payroll": ("tính lương", "payroll"),
    "search_optimization": ("SEO", "search engine optimization"),
    "campaign_management": ("quản lý chiến dịch", "campaign management"),
    "computer_aided_design": ("CAD", "AutoCAD"),
    "quality_control": ("kiểm soát chất lượng", "quality control"),
}
