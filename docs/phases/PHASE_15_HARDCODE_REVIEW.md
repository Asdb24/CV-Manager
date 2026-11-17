# Phase 15 configuration and authority review

| Item | Source and use |
| --- | --- |
| Document access | Existing authenticated installation, active candidate scope and consent, and Phase 14 protected root. The API accepts the candidate revision and document identifier as selectors. The database derives scope, realm and actor from the session. |
| Active work and timeout | Validated runtime worker limits and available temporary capacity determine the claim cap. The database applies the current consent deadline. The child also receives only the time remaining for the request. |
| Parser and layout | `contracts/pdf-extraction-manifest.json` and the frozen dependency lock record the exact parser profile. The subprocess validates the definition received from its parent against its installed code. |
| Coverage ceilings | The parser retains canonical pages and source assertions within the strict PDF processing budgets and configured limits. Fixed protocol limits for serialized output, assertion count and assertion line length bound the stored shape. |
| Numbers and dates | Twelve months per year defines the exact conversion for explicit years. Day and week quantities retain their source units. A complete pair of ISO dates yields elapsed calendar days. Missing or ambiguous endpoints remain uncertain. No reference date is inferred. |
| Occupations | The single normalization pipeline uses a versioned data table for aliases and headings. Six synthetic groups exercise that same code path. |
| Persistence | All document and result identifiers follow guarded SQL parameters. The extraction, attempts, and their database indexes follow privacy-scope erasure. The process receives no credentials and creates no scratch PDF. |
| Test-side writes | The Unicode PDF builder writes to memory. The corrupt-duplicate probe changes only a synthetic file under the current disposable fixture. The updated guard records exact call and source fingerprints. The migration-ledger dependency changes only to verify the new forward revision. |

Main traced the staff routes through the storage adapter, subprocess and finish transaction. The extraction uses no model or network endpoint. No public operation, configuration contract or local AI contract changed.
