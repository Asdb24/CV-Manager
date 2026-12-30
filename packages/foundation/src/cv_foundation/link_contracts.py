"""Links found in an admitted candidate PDF, derived on read.

These mirror `cv_worker.cv_links` (foundation never imports the worker); a contract test keeps
the kinds and fields equal. Links are never stored, never logged and never reach the AI.
"""

from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StrictInt, StrictStr

from cv_foundation.settings import ClosedModel

CvLinkKind = Literal["github", "linkedin", "web"]


class CvLinkItem(ClosedModel):
    kind: CvLinkKind
    url: StrictStr
    page: Annotated[StrictInt, Field(ge=1)]
    account: StrictStr | None


class CvLinksReport(ClosedModel):
    document_id: UUID
    links: list[CvLinkItem]
    omitted: Annotated[StrictInt, Field(ge=0)]
    unread_pages: Annotated[StrictInt, Field(ge=0)]
