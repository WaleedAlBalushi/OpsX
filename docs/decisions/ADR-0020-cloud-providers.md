# ADR-0020: Infrastructure › Cloud and provider adapters

Status: accepted (2 Dec 2026). Built for AWS.

1. The menu says **Infrastructure › Cloud**. Above the page are a provider selector, an account selector and *Add cloud
   provider*. The account choice is in the address (`?account=`) and remembered in the browser, like the customer choice.
2. `server/src/cloud/cloud.controller.ts` lists providers, what each supports and their accounts (`/api/cloud/*`). AWS is the
   only one built. Azure and Google Cloud are named as "not available yet": no accounts, no pages, no numbers.
3. **AWS pages keep their `/aws/...` addresses** (about 266 links in 36 files, plus emails). `/cloud` opens AWS.
4. **The `aws_*` tables stay.** A shared resource model is designed when a second provider brings real data.
5. Resources and Cost combine every account, and say so. Overview, Security and Accounts show the selected one.
