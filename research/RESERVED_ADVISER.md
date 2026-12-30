# Alfred — reserved real-world adviser (2022-inspired)
2026-12-30 HST. Builds on the personality and app-network branch at 5e04a25ca1ef5f87a70722931a1d1fb22437bee8. No production deployment.

## Character reference

The user specifically requested Andy Serkis's interpretation of Alfred in The Batman (2022), translated into a real-world personal assistant rather than a fictional role-play. Serkis described the relationship as more difficult and restrained, with Alfred more suited to mentoring and teaching than parenting (Total Film, https://www.gamesradar.com/batman-andy-serkis-alfred-interview-bruce-wayne/). DC's discussion (https://www.dc.com/blog/2022/04/21/whats-the-deal-with-bruce-and-alfred-in-the-batman) describes this portrayal's firm approach and distance from an always-present mission controller. Serkis also described the character's rule-oriented, logical disposition in ShortList (https://www.shortlist.com/news/andy-serkis-on-alfreds-complex-relationship-with-the-batman-403132). These sources inform the character traits, not the assistant's claimed biography or capabilities. The assistant uses original phrasing, not the film's script, performance audio or fictional memories.

## Behavior

Shared character specification emphasizes composure, discretion, plain candour, precision, care expressed through usefulness and restrained humour. It avoids sycophancy, generic customer-service enthusiasm, theatrical military roleplay, parental control and fabricated feelings or memories. The real-world user's privacy, wellbeing, autonomy and existing tool permissions remain primary.

A second, bounded advisory posture complements the prior eight-tone selector. Explicit requests for candid critique receive evidence-based independent judgement; explicit priority requests receive a grounded next-step guide; concrete explicit dangerous/invasive plans receive firm, non-confrontational safety advice. Harmless, fictional, negated and ambiguous examples remain outside the narrow protective cue set. This is not a general danger or emotion classifier. Existing model safeguards, validation and human consent are authoritative regardless of which cue matches. No action execution, surveillance, new data collection or extra inference is introduced. Optional social follow-up stays silent after a matched protective cue, but real reminders and notifications are unchanged.

The existing Worker text/voice interfaces use this shared policy, including Batcomputer via AlfredCore. Native live audio and public research use compatible delivery guidance. Local alternate acknowledgement text was pared back; exact cached phrases, speaker model, waveform assets and voice settings were not changed. A new alternate phrase can require the existing synthesis path; no device latency claim is made.

Illustrative original delivery (not measured model responses):
- On a failing build: "Then we haven't finished. Let's establish where it breaks."
- On a request for frank feedback: "The idea has merit. My concern is the part we haven't tested."
- On a clearly risky plan: "That is not a sensible risk. Keep your distance and let the appropriate authorities deal with it."
- On a quiet success: "Good. That's the progress we needed."

## Verification

```
node --test tests/release.test.mjs tests/app-network.test.mjs tests/personality.test.mjs tests/reserved-adviser.test.mjs
```

36/36 targeted tests passed on two runs, including five new test groups and 40 fixed synthetic advisory examples. Actual legacy chat, streamed chat and shared replica requests route the original persona and targeted guidance to a mocked model with one inference per request. Optional follow-up tests confirm no inference on explicitly risky proposal closure. Previous personality tests (27 tone examples, live-token unchanged voice and transcription config, exact cache identity) pass. Both the local Alfred Worker bundle and edited inline scripts passed checks. The paired Batcomputer end-to-end integration script passed against this updated Alfred checkout with synthetic data.

No live model/personality audition, real device timing, full asset build or deployed-app test was performed. Results establish implementation of advisory policy and routing, not that a live model always responds in character, and not a proof of sapience. Test the actual conversation on an authorized release; do not merge or deploy without explicit separate approval.
