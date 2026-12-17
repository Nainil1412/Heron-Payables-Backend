# Practical: Heron Payables

## Background

Heron Payables is a B2B product that finance teams use to process the invoices their suppliers send them. Clerks upload supplier invoices as PDFs, the system reads them, approval rules that each finance team sets up decide who must approve each invoice, and finance admins schedule and record payment. Partner systems, such as accounting and banking software, connect through a public API and webhooks.

Many companies share one deployment, and each company is an **organisation** in the system. Organisations will use this with real supplier and financial data.

This practical is larger than a typical take-home. Plan your time, and tell us in your Notes what you prioritised and what you left out.

## Users

Every user belongs to one organisation and has one role:
- **Clerk**: uploads invoices, checks and corrects what was read from them, manages suppliers, and submits invoices for approval. Clerks see every invoice in their organisation.
- **Approver**: approves, rejects or puts on hold the invoices waiting for their approval. Approvers see the invoices waiting for them and the ones they have already decided.
- **Admin**: everything a Clerk can do, plus the organisation's settings, users, approval rules, exchange rates, API keys and webhooks. Admins schedule and record payments and can also approve invoices when a rule asks for an Admin.

## What to build

1. **Sign-in.** Users sign in with email and password. Each user has a timezone.

2. **Suppliers.** Clerks and Admins keep a list of suppliers, each with a name and a bank account number (IBAN) that payments go to. Clerks can enter or change a supplier's bank account but can't see it once saved. Only Admins can view it, when they pay.

3. **Invoices.** A Clerk uploads a supplier invoice (PDF only, up to 10 MB), which creates an invoice in the Received state. Files are stored in S3-compatible object storage.

4. **Invoice reading.** Invoices are text-based PDFs, such as the ones accounting software emails out. After upload, each invoice is read automatically: extract its text and find the supplier name, invoice number, invoice date, payment terms, currency, subtotal, tax and total. Suggest a category: Software, Utilities, Professional services, Office supplies, Travel or Other. Each value gets a confidence score from 0 to 1 showing how sure your extraction is of it. Users can see the processing status of each invoice and correct the values, and the Clerk links the invoice to a supplier from the list.

   Invoices don't share one layout, but many look like this:
   ```
   INVOICE
   Brightwave Software Ltd
   Invoice number: BW-10442
   Invoice date: 2026-10-05
   Payment terms: 2/10 Net 30

   Annual licence, 25 seats      9,000.00
   Support plan                  1,000.00
   Subtotal                     10,000.00
   VAT (20%)                     2,000.00
   Total due                GBP 12,000.00
   ```
   Expect variation: other labels such as "Inv. no.", "Date of issue", "Terms" or "Amount payable"; dates written like "5 Oct 2026"; currency symbols such as £, € or $ instead of codes; and values that are missing altogether. You don't need to handle every layout in the world. Tell us in your Notes what yours copes with.

   Extraction must run locally inside your Docker Compose setup, with no external services or API keys. Scanned documents and photos are out of scope, so you don't need OCR.

5. **Workflow.** An invoice moves through these states:
   - **Received**: uploaded; the Clerk checks the values and submits it for approval.
   - **Pending approval**: waiting for the approvals the rules require (see 6).
   - **On hold**: an approver has a question, with a comment. The Clerk fixes the invoice and submits it again, and the rules are checked again.
   - **Rejected**: with a reason. This is final.
   - **Approved**: every required approval has been given, by different people.
   - **Scheduled**: an Admin has chosen a payment date. It can be changed.
   - **Paid**: an Admin, or a partner system through the API, records the payment with a payment reference. This is final.

   Nobody can approve an invoice they submitted for approval. Admins can reassign a pending invoice's approvals to a different approver, for example when someone is on holiday.

6. **Approval rules.** Admins set up their organisation's approval rules in the app, without code changes. Each rule has:
   - **Conditions** on the invoice's amount (in the organisation's base currency), original currency, category or supplier. The operators are equals, does not equal, greater than, less than and is one of. A rule's conditions are combined with either AND or OR.
   - **One outcome**: either *require N approvals* (1 to 3) from a group (all Approvers, all Admins, or named users), with a priority of Low, Normal, High or Urgent; or *reject automatically* with a reason.

   Rules are checked when an invoice is submitted for approval, in the order the Admin puts them in, and the first rule that matches decides. If none match, the invoice needs one approval from any Approver, at Normal priority. Admins can add, edit, reorder, turn off and delete rules. Each invoice shows which rule decided its approvals.

7. **Currencies.** Each organisation has a base currency. Admins keep a table of exchange rates to the base currency by date. When an invoice is submitted for approval, its total is converted to the base currency using the latest rate entered on or before the invoice date; rules and reports use that converted amount. If there is no such rate, submission is refused with a clear message.

8. **Payment terms.** Terms are written as "Net 30" (due 30 days after the invoice date) or "2/10 Net 30" (as Net 30, with a 2% discount if paid within 10 days of the invoice date). An invoice with no terms uses the organisation's default terms.
   - The **due date** is the invoice date plus the net days. If it falls on a Saturday or Sunday, it moves to the following Monday.
   - The **discount** applies when the scheduled payment date is no later than the invoice date plus the discount days (that deadline does not move for weekends). The amount to pay is then the total less the discount, rounded to the cent.
   - An unpaid invoice is **overdue** once the date in the organisation's timezone is after its due date.

9. **Invoice list.** Users can filter invoices by state, approver, supplier and date range, sort them, and page through them. Overdue invoices are marked. Each invoice has a detail view with its values, document, approvals and history.

10. **Live updates.** When an invoice changes, everyone looking at the list or at that invoice sees the change without reloading. The detail page shows who else is viewing the invoice right now. If a user saves changes to an invoice that someone else has changed since they opened it, don't overwrite the other person's changes: tell the user and let them reload.

11. **Public API.** Admins create API keys for partner systems, choosing read-only or read-write access, and can revoke them. With a key, a partner can:
    - list invoices (filtered by state and by "changed since") and get one invoice;
    - create an invoice by uploading a PDF, with an optional external reference;
    - record payment of a Scheduled invoice, with a payment reference.

    Lists use cursor-based pagination. Each key is limited to a request rate you choose and document; past it, the API answers 429. Publish an OpenAPI description of the API.

12. **Webhooks.** Admins can register URLs to be notified of the events `invoice.status_changed`, `invoice.approved` and `invoice.paid`, for example to update an accounting system.

13. **Email notifications.**
    - Approvers are emailed when an invoice needs their approval.
    - The Clerk who submitted an invoice is emailed when it is rejected or put on hold.
    - All Admins are emailed when a supplier's bank account is changed.

14. **Reports.** For Admins:
    - an aged payables report: unpaid approved and scheduled invoices, totalled in the base currency by "not yet due", 1–30, 31–60, 61–90 and over 90 days overdue;
    - spend by category per month, in the base currency;
    - average days from received to paid.

    Reports can be filtered by date range. Any filtered invoice list can be exported to CSV; organisations can have hundreds of thousands of invoices, so the export may take a while, and the user downloads the file when it is ready.

15. **Audit history.** Admins can see who changed what, and when: on each invoice, on approval rules, on API keys and on supplier bank details. Changes made through the public API show which key made them.

16. **Organisation settings.** Timezone, base currency and default payment terms.

## If you have time

These are optional. Pick any, or something else you think matters:
- previewing which existing invoices a draft rule would match before saving it;
- a webhook delivery log, with a way to send a delivery again;
- an admin view of processing failures;
- a metrics endpoint;
- comments on invoices with @mentions.

## What we provide

This brief and a `samples/` folder with three example invoices as text-based PDFs. They are a starting point, not a test set: make more of your own to cover the variations described above. A word processor or a browser's print-to-PDF will produce text-based PDFs.

## Technical requirements

- The backend uses Node.js, TypeScript, Express and MySQL 8. The frontend uses React and TypeScript. Use any other libraries you like, and add Redis if you need it.
- Everything runs with Docker Compose. That includes the API, the frontend, MySQL, S3-compatible storage (MinIO or LocalStack), a local SMTP catcher such as Mailpit, and anything else you add.
- In production we run several copies of the API behind a load balancer, plus one or more background workers. Your Compose setup must do the same: **at least two API containers behind one entry point** (for example nginx), so we can test the app that way.
- The load balancer needs a liveness endpoint and a readiness endpoint.
- Write the code so it could run on AWS in production: use the AWS SDK for storage, and keep all configuration in environment variables.
- Provide a seed command that creates **two organisations, each with at least one user of every role**, plus suppliers, exchange rates, a few approval rules and enough invoices in different states to make the app meaningful to explore.
- Provide a second command that loads **200,000 invoices** into the first organisation, so we can try the app at a realistic size. It should finish in under 10 minutes.

## How we will run it

We will run **exactly the commands in your README**, in order, on a clean Ubuntu 24.04 (x86_64) machine that has only Docker Engine 27 and Docker Compose v2 installed. Nothing else is installed: no Node and no make.

If the application does not start this way, the submission is not evaluated. Please test it from a fresh clone before you submit.

## What to submit

Submit a GitHub repository and give us access by the deadline in your invitation. The README must include:
- the setup, seed and large-data commands;
- the demo login for each seeded user, and how to get an API key for each organisation;
- where to find the OpenAPI description;
- how to run your tests;
- a **Notes** section, where you can tell us anything you want about your work.

## AI tools

Use any AI tools you like; we expect you to. If you want, you can include your AI session transcripts or prompts in the repo.
