"""Versioned aliases and section headings shared by all occupations."""

ONTOLOGY_VERSION = "pdf-ontology-v2"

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
