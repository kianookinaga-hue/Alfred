# Self-directed learning — initial research implementation

This is a research branch based on event-driven executive reviews. New application
activity gives the model an opportunity to choose a read-only review, choose a
public documentation study from available knowledge gaps, or idle. There is no
independent research timer. Existing routine maintenance remains unchanged.

## Learning cycle

1. The owner-private Durable Object reads the persistent knowledge notebook. The
   initial curriculum contains three unanswered technical topics relevant to
   Alfred (HTTP success, rate limits, background job lifetime).
2. The existing model receives only the allowlisted gap questions, counts, and
   status. It chooses a study independently, or another review/idle. The model
   cannot supply a URL, modify its curriculum, or authorize further actions.
3. Before accessing the internet, the application checks containment and claims
   a bounded research attempt (at most two per rolling 24 hours; existing
   executive limit remains six opportunities per rolling 24 hours). There is
   no retry timer or recursive research.
4. Fetch exactly two curated public HTML/plain-text documents from distinct
   official documentation hosts. No redirects, cookies, credentials, arbitrary
   URL generation, private search, metadata search service, or Wikipedia.
   Each request is capped at 6.5 seconds and 512 KiB. Only public page content
   reaches the excerpt extractor.
5. Select short literal source excerpts containing topic markers. Require both
   documents to have a matching excerpt before recording anything. Verify the
   candidate excerpt is a substring of normalized fetched text. This is source
   presence/traceability, not proof of semantic entailment or independent
   corroboration. No generated interpretation is treated as a verified fact.
6. Persist the topic, question, retrieval time, exact source URLs, and
   matching excerpts transactionally with the executive result. Completed
   topics leave the candidate list; incomplete studies remain gaps. No
   automatic prompt injection, model-weight update or code modification.
7. The owner can ask “Alfred, what have you learned on your own?” or “Show me
   your research notebook,” or ask "What did you learn about rate limits?" to retrieve a specific completed study, or read the authenticated GET /api/learning-status
   endpoint for evidence. The report distinguishes empty and completed notebooks.

The selected source URLs were checked against their public documentation pages
during development. Actual production fetches may still fail (e.g. rate limits,
redirection, source page changes, page-size limits, or Cloudflare timeout).
The extractor is conservative and may reject relevant material with unexpected
formatting. Finite curated gaps are intentional: free-form topic generation
and unrestricted web crawling are outside this stage. More varied question
generation and independent tests of retained knowledge are future research;
this implementation cannot establish sapience, free will or consciousness.

## Verify before release

Run `node --test tests/curiosity-core.test.mjs tests/event-executive.test.mjs`,
`npm run build` (dry-run) and the normal release suite. Unit tests use simulated
source responses, selection, storage and incident security. Real Worker/provider
latency, public source retrieval, and actual model choice quality need staging
tests before production deployment.
