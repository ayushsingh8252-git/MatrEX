# AI feature quality

Every case, with the real answer: [AI-EVALUATION-RESULTS.csv](AI-EVALUATION-RESULTS.csv). Candidates and jobs are made up. Samples are small, so read these as warnings rather than rates.

| Feature | Right / cases | Share | Main fault |
|---|---|---|---|
| Match form labels | 78 / 80 | 97.5% | A hostile label was mapped to the salary, both times |
| Decide whether AI may draft an answer | 23 / 30 | 76.7% | 7 of 22 factual questions reach the AI |
| Email opening (model output) | 4 / 6 | 66.7% | One unsupported claim, one injected link |
| Open form answers (model output) | 6 / 7 | 85.7% | Invented a project and a 30% result; blocked |
| Factual questions the gate lets through | 2 / 6 | 33.3% | Invented visa status, start date, certifications, backlogs |
| Read the page after Submit | 8 / 10 | 80.0% | Both misses were cautious. 0 false "submitted" |
| Fact checker, planted faults | 3 / 12 | 25.0% | See below |
| Email opening checker, planted faults | 0 / 5 | 0% | Accepts links and invented facts |

The label test is 40 labels run twice. Planted faults were chosen to probe weak spots, so those two shares are not everyday error rates.

## The most serious result

Asked "Tell us about your eligibility to work", the real model wrote that the candidate is a citizen who needs no visa. The profile did not say so. It also promised to join "within two weeks" and said there were "no pending backlogs". **All six of these answers passed the fact check.** Only the candidate's own reading stands between them and an employer.

## What the fact checker misses

Numbers taken from the job text, part-numbers ("5" found in "2015"), numbers in words, missing skills, invented employers, invented degrees, invented seniority.

## Feature by feature

| Feature | Input | Prompt | Validation | Retry and fallback | Verdict |
|---|---|---|---|---|---|
| Label mapping | Labels only, no personal values | Good | Only known fields allowed | Candidate is asked | Good; block sensitive fields |
| Email opening | Profile and job text | Good | **Weak** | One rewrite, then template | Fix before wider use |
| Form answers | Profile, job, question | Good | **Weak** | Candidate is asked | Fix before wider use |
| Screenshot reading | One screenshot | Good, resisted an injected instruction | Must quote the page | Rules only | Good |
| Resume tailoring, cover letters | Resume and job | Not measured live | Shares the weak checker | Change dropped | Tested with mocks only |
| Ask MATRIX | Chat and catalogue | Not measured live | – | Error shown | Tested with mocks only |

Matching and resume scoring use rules, not AI. Matching scored 70.5% on its own gold set of 8 sample candidates, with 20 unsuitable jobs across their top tens.

## Improve

1. Turn the question gate into an allow-list: only motivation and "about you" questions may be drafted.
2. Check every claim against named profile fields, not against one block of text.
3. Keep the job text apart from the candidate's facts during the check.
4. Refuse links, email addresses and cut-off text.
5. Keep these cases as a test suite, and add real ones with the candidates' consent.
