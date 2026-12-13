# Projects to try a verification on

Two small projects whose tests need an installed dependency. Each can be checked as it is, from
this repository, at any commit that contains it:

| Folder                 | `runtime` | Installed first                 | Then runs  |
| ---------------------- | --------- | ------------------------------- | ---------- |
| [`npm-deps`](npm-deps) | `npm`     | `ms`, from `package-lock.json`  | `npm test` |
| [`pip-deps`](pip-deps) | `pytest`  | `packaging`, from requirements  | `pytest`   |

```sh
curl -s https://arlcoin.io/api/v1/verifications -H 'content-type: application/json' -d '{
  "repository": "https://github.com/armanalabsai/arlcoin.io",
  "commit": "main",
  "runtime": "npm",
  "directory": "examples/verify/npm-deps"
}'
```

`commit` takes the full commit id, or a branch, a tag or a short id: that is pinned to the full
commit it names at that moment, and the answer shows it under `resolved`.

The same form is at <https://arlcoin.io/verify>. How the check works:
[verification service](../../docs/verification-service.md#one-call-do-the-tests-pass-at-this-commit).
