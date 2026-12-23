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
# are a field ("Kinh nghiệm chuyên môn: 5 năm kế toán thuế").
STANDALONE_HEADINGS = {
    "contact": (
        "thông tin liên hệ",
        "thông tin liên lạc",
        "contact details",
        "personal details",
        "người tham khảo",
        "tham khảo",
        "thông tin tham khảo",
        "tham chiếu",
        "người tham chiếu",
        "thông tin tham chiếu",
        "người giới thiệu",
        "người liên hệ",
        "người xác nhận",
        "người bảo lãnh",
        "người bảo chứng",
        "thông tin người tham khảo",
        "thông tin người tham chiếu",
        "liên hệ tham khảo",
        "professional references",
        "character references",
        "academic references",
        "academic referee",
        "academic referees",
        "referee",
        "người liên hệ khẩn cấp",
        "liên hệ khẩn cấp",
        "emergency contact",
        "thông tin gia đình",
        "thông tin về gia đình",
        "thành phần gia đình",
        "quan hệ gia đình",
        "quan hệ nhân thân",
        "hoàn cảnh gia đình",
        "thân nhân",
        "family background",
        "thông tin bản thân",
        "lý lịch cá nhân",
        "personal data",
        "personal particulars",
    ),
    "skills": (
        "kỹ năng chuyên môn",
        "kỹ năng nghề nghiệp",
        "kỹ năng tin học",
        "kỹ năng vi tính",
        "computer skills",
        "key skills",
        "top skills",
        "core skills",
        "expertise",
    ),
    "work": (
        "quá trình công tác",
        "quá trình làm việc",
        "quá trình hành nghề",
        "quá trình hoạt động",
        "quá trình thực tập",
        "tóm tắt kinh nghiệm làm việc",
        "relevant work experience",
        "professional work experience",
        "công việc đã làm",
        "lịch sử làm việc",
        "lịch sử công việc",
        "kinh nghiệm chuyên môn",
        "kinh nghiệm công tác",
        "kinh nghiệm nghề nghiệp",
        "kinh nghiệm thực tế",
        "kinh nghiệm thực tập",
        "kinh nghiệm việc làm",
        "experiences",
        "professional experience",
        "professional experiences",
        "working experience",
        "working experiences",
        "work experiences",
        "relevant experience",
        "internship experience",
        "work history",
        "working history",
        "employment history",
        "career history",
    ),
    "education": (
        "học tập",
        "quá trình học tập",
        "quá trình học vấn",
        "quá trình đào tạo",
        "học vấn và bằng cấp",
        "education background",
        "education and training",
        "education & training",
        "academic background",
        "educational background",
    ),
    "projects": (
        "dự án học tập",
        "dự án tốt nghiệp",
        "đồ án tốt nghiệp",
        "academic projects",
        "graduation project",
    ),
    "certifications": ("certificates",),
}

# The same words also label a field of a personal form ("Trình độ học vấn" over "Cử nhân") or a
# part of a job ("Mục tiêu:", "Hoạt động:"). They are a heading in capitals, or in sentence case
# without a colon when the CV writes its other headings that way.
LABEL_HEADINGS = {
    "contact": ("gia đình", "family", "thông tin chung"),
    "skills": ("kỹ năng mềm", "soft skills"),
    # Their lines name a certificate or a level: "IELTS 7.0", "MOS Excel", "Tiếng Anh B1".
    "certifications": (
        "ngoại ngữ",
        "trình độ ngoại ngữ",
        "languages",
        "tin học",
        "trình độ tin học",
    ),
    "work": ("internship", "internships"),
    "education": (
        "trình độ",
        "trình độ học vấn",
        "trình độ chuyên môn",
        "trình độ đào tạo",
        "bằng cấp",
        "academic",
    ),
    # The evidence contract has no section of its own for activities and awards. Like projects
    # they stand beside a job, so their dates are neither work nor schooling.
    "projects": (
        "dự án cá nhân",
        "personal projects",
        "hoạt động",
        "hoạt động khác",
        "hoạt động ngoại khóa",
        "hoạt động ngoại khoá",
        "hoạt động xã hội",
        "activities",
        "extracurricular activities",
        "tình nguyện",
        "hoạt động tình nguyện",
        "volunteering",
        "volunteer experience",
        "giải thưởng",
        "học bổng",
        "awards",
        "thành viên hiệp hội",
    ),
    # Personal interests end the section before them and open none.
    "": ("sở thích", "interests", "hobbies", "thông tin thêm", "additional information"),
}

# A CV opens with these statements about the candidate, which end the block before them and open
# no section. Once a career section has started, the words label a part of a job unless they
# stand in capitals without a colon.
INTRODUCTIONS = (
    "mục tiêu",
    "mục tiêu nghề nghiệp",
    "tóm tắt",
    "giới thiệu",
    "giới thiệu bản thân",
    "giới thiệu chung",
    "tóm tắt bản thân",
    "sơ lược bản thân",
    "summary",
    "professional summary",
    "career summary",
    "executive summary",
    "profile",
    "professional profile",
    "personal profile",
    "about me",
    "objective",
    "career objective",
)

# Section headings that also title a part of a job ("Dự án:" over the projects of one employer).
# Once the jobs have begun they are a heading only when they look like the ones before them.
JOB_PART_HEADINGS = frozenset(
    {
        "liên hệ",
        "contact",
        "người liên hệ",
        "tham khảo",
        "reference",
        "kỹ năng",
        "chuyên môn",
        "skills",
        "đào tạo",
        "dự án",
        "projects",
        "chứng chỉ",
    }
)

# What a CV calls itself on its first lines.
DOCUMENT_TITLES = (
    "curriculum vitae",
    "resume",
    "résumé",
    "sơ yếu lý lịch",
    "hồ sơ ứng viên",
    "hồ sơ năng lực",
    "hồ sơ xin việc",
    "đơn xin việc",
    "thông tin ứng viên",
)

# Every line that reads as a heading alone.
HEADING_TITLES = frozenset(
    [
        title
        for headings in (SECTIONS, STANDALONE_HEADINGS, LABEL_HEADINGS)
        for titles in headings.values()
        for title in titles
    ]
    + [*INTRODUCTIONS]
)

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
