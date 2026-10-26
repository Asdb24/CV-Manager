# Independent reviewer browser execution

Actual isolated synthetic privacy case. No final phase or delivery gate.

{
  "outcome": "PASS",
  "errors": [],
  "accounting": {
    "groups": [
      {
        "framework": "playwright",
        "suite": "privacy_rows_07.spec.mjs",
        "collection_id": "f3b13ff4ad1d72c4d84ddeb6f0248bea0b10dc3f25461b3325105d7b421654fb",
        "unique_tests": 1,
        "unique_final_statuses": {
          "failed": 0,
          "passed": 1,
          "skipped": 0,
          "xfailed": 0,
          "xpassed": 0
        },
        "attempt_statuses": {
          "failed": 0,
          "passed": 1,
          "skipped": 0,
          "xfailed": 0,
          "xpassed": 0
        },
        "retry_observations": 0,
        "flaky_ids": []
      }
    ],
    "cross_framework_grand_total": null,
    "count_rule": "Distinct identities within matching framework/suite/collection only; observations/readbacks/screenshots are separate."
  },
  "normalized_results": [
    {
      "framework": "playwright",
      "suite": "privacy_rows_07.spec.mjs",
      "test_id": "4aaa63d2540297223fbe-524715965bda7b02dc97:",
      "attempt": 1,
      "status": "passed",
      "collection_id": "f3b13ff4ad1d72c4d84ddeb6f0248bea0b10dc3f25461b3325105d7b421654fb",
      "command": "independent-browser-09-02",
      "command_attempt": 1,
      "evidence": "commands/independent-browser-09-02/attempt-1/artifacts/raw/playwright.json"
    }
  ],
  "commands": [
    {
      "command": "independent-browser-09-02",
      "attempt": 1,
      "exit_code": 0,
      "status": "completed"
    }
  ],
  "coverage": [
    {
      "id": "REVIEWER-VISIBLE-ROW-EXPIRY",
      "commands": [
        "independent-browser-09-02"
      ]
    }
  ]
}
