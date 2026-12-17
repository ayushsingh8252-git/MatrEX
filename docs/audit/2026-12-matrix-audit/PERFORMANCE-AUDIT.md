# Performance audit

Local Docker on a Windows laptop with 3.5 GB for all containers, so treat these as relative figures. The database held about 190 open jobs.

## API: 200 requests each, 10 at a time, 0 errors

| Endpoint | Average | 95th percentile |
|---|---|---|
| Applications | 13.5 ms | 18.6 ms |
| One run | 17.4 ms | 35.7 ms |
| Matches | 28.6 ms | 54.6 ms |
| Jobs | 32.8 ms | 87.4 ms |
| Companies | 38.8 ms | 49.5 ms |
| Data download | 74.5 ms | 126.4 ms |

API memory after the test: 17 MB.

## Slow steps

| Step | Time |
|---|---|
| Fill a 46-field form | 2.1–7.9 s |
| Read a screenshot (Gemini) | 6.1 s average, 18.3 s slowest |
| Write an email opening, whole step | 4.2–4.8 s |
| Send an application email | 10.7 s |
| Crawl 38 sources | 591 s and 728 s |

## Browser worker

- 135–150 MB idle, about 380 MB while filling.
- Chromium crashed several times under the memory limit. The worker restarted and work was handed back.
- One task at a time. At one minute each that is at most about 60 forms an hour (an estimate, not a measurement).

## Frontend

Build takes about 3 s. The largest files are 432 kB (Dashboard) and 418 kB (main), uncompressed. Load the charts on demand.

## Not measured

Many users at once, large job tables, the production server, page speed in a real browser.
