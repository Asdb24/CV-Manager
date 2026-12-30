"""What staff read of a candidate's public GitHub account, and AI 1's summary of it.

Staff ask for it with a button; only then does the API contact GitHub, and it sends
only the account name that the CV itself links to and the names of the public repositories GitHub
lists for that account. The answer is shown and never stored. It is not
verified to be the candidate's own work, never scores anything and never reaches an assessment.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import ConfigDict, Field, StrictBool, StrictInt, StrictStr

from cv_foundation.settings import ClosedModel

ACCOUNT_PATTERN = r"^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}\Z"


class GithubRequest(ClosedModel):
    """The account to read. It must be one the CV links to."""

    # Lookahead keeps the 39-char cap and no-`--` rule in `ACCOUNT_PATTERN` alone.
    model_config = ConfigDict(regex_engine="python-re")
    account: Annotated[StrictStr, Field(pattern=ACCOUNT_PATTERN)]
    # Set on the scoring screen: AI 1 then also looks for work that relates to each criterion of
    # this application's rubric.
    application_id: UUID | None = None


class GithubProject(ClosedModel):
    name: StrictStr
    url: StrictStr
    description: StrictStr | None
    language: StrictStr | None
    stars: Annotated[StrictInt, Field(ge=0)]
    # A copy of someone else's repository, and one its owner has closed to changes.
    fork: StrictBool
    archived: StrictBool
    pushed_at: datetime | None


class GithubContribution(ClosedModel):
    """Merged pull requests the account wrote in one repository of someone else."""

    # "owner/name", as GitHub writes it. A `GithubProject.name` never holds a slash.
    repository: StrictStr
    # GitHub's own list of these pull requests.
    url: StrictStr
    merged_pull_requests: Annotated[StrictInt, Field(ge=1)]
    # Titles of the latest ones, newest first.
    titles: list[StrictStr]
    last_merged_at: datetime | None


class GithubContributions(ClosedModel):
    # The repository with the most merged pull requests first.
    repositories: list[GithubContribution]
    # GitHub holds more merged pull requests than were read: every count is "at least".
    partial: StrictBool


class GithubProfile(ClosedModel):
    account: StrictStr
    url: StrictStr
    display_name: StrictStr | None
    bio: StrictStr | None
    created_at: datetime
    # Every public repository, also those not in `projects`.
    public_repositories: Annotated[StrictInt, Field(ge=0)]
    # Own repositories first, forks last; the latest work first in each.
    projects: list[GithubProject]
    # Null when GitHub would not answer this part; the rest of the profile still stands.
    contributions: GithubContributions | None
    # Languages of the repositories GitHub returned, forks not counted, most used first.
    languages: list[StrictStr]
    fetched_at: datetime


class GithubReport(ClosedModel):
    """The profile, and the task that summarises it: `summary_id` is null when there is nothing
    to summarise or the local AI cannot run now, and `summary_message` then says why."""

    profile: GithubProfile
    summary_id: UUID | None
    summary_message: StrictStr | None


class GithubSummaryItem(ClosedModel):
    """One statement of AI 1. `quote` stands word for word in the project's own text."""

    project: StrictStr
    text_vi: StrictStr
    quote: StrictStr


class GithubCriterionMatch(ClosedModel):
    """Public work AI 1 thinks relates to one criterion. It proposes no level and no score."""

    criterion_key: StrictStr
    # A `GithubProject.name` or a `GithubContribution.repository` of the same report.
    source: StrictStr
    # Stands word for word in that source's own text.
    quote: StrictStr


class GithubSummary(ClosedModel):
    prompt_version: StrictStr
    items: list[GithubSummaryItem]
    # Statements left out because their quote is not in the project's text.
    dropped: Annotated[StrictInt, Field(ge=0)]
    # Null when the request named no application, or when this part of the AI's work failed.
    matches: list[GithubCriterionMatch] | None = None


class GithubSummaryState(ClosedModel):
    state: Literal["queued", "running", "completed", "failed", "expired"]
    queue_ahead: Annotated[StrictInt, Field(ge=0)]
    result: GithubSummary | None
    error_code: StrictStr | None
    message: StrictStr | None
