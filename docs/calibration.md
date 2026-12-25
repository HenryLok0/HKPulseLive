# Calibration and modelling detail

## Activity-by-hour calibration

Activity shares are calibrated against target curves for all 17
categories x 24 hours (weekday and weekend), derived from Hong Kong
sleep surveys (late bedtimes: at 23:00 most adults are still awake at
home; sleep peaks 03:00-05:00), Census/GHS labour structure, school
hours, MTR/bus patronage-by-hour profiles and retail/catering hours.
There is no official HK time-use table at this granularity, so the
targets in `js/data.js` (`ACTIVITY_TARGETS`) are labelled estimates.
`tests/validate-activity.mjs` asserts checkpoint hours
(00/03/06/08/10/13/18/20/23) stay within tolerance bands. The
calibration panel shows simulated vs target for the current hour.

### Northbound day trips and outbound travel (modelled estimates)

Two categories were added on 2026-12-24: 北上消費 (northbound
mainland day trips) and 外遊 (multi-day outbound travel). Sources:
Immigration Department border figures as reported in the press put
Hong Kong resident northbound trips at about 95 million in 2024
(about 260k per day as trips, including cross-border workers and
students), with ordinary Saturdays around 360k-400k resident
departures; resident air departures were about 11.7 million in
2025. The modelled present-across-the-border share at midday is
therefore lower than the raw trip rate: about 0.7% on a weekday,
about 3.6% at weekends and higher on public holidays and over
Christmas/New Year for northbound day trips (out in the morning via
Lo Wu / Lok Ma Chau / Shenzhen Bay / Heung Yuen Wai / HZMB / West
Kowloon, back in the evening), and about 2% of residents abroad on
a typical day for outbound travel, higher in holiday seasons.
These are labelled estimates, not measurements. Citizens in either
state are anchored at the real crossing point and labelled as
departed; outbound citizens are absent from the Hong Kong map but
still count in the activity distribution. Household members share
trip timing. Tourists never take either activity.

## Realistic fleet quantities, layered simulation

Every route-direction runs a realistic fleet size:
vehicles = (one-way run time + terminus layover) / headway for the
current period (peak/off-peak/evening/late), from Transport
Department GTFS and operator headways; MTR per-line frequencies are
labelled estimates from published service levels (e.g. Tsuen Wan
Line ~14 trains per direction at peak). First/last service and
service days are respected. Ferry fleets are counted per
direction pair (round-trip cycle / headway) with a short modelled
3-minute turnaround, because published journey times already
absorb berthing slack; single-vessel shuttles such as
Sai Wan Ho-Kwun Tong (15-minute crossing, 30-minute headway,
departures offset by 15 minutes at each end) therefore show
exactly one vessel. The fleet rebalances every 15
simulated minutes as headways change. At 08:00 roughly 7,300 public
transport vehicles are in service (bus ~4,700, minibus ~2,100,
MTR ~278, LRT ~110, tram ~83, ferry ~51); by 03:00 only overnight
routes remain (~46).

Bus/minibus vehicles spawn lightweight (schedule mathematics along
the route, aggregate loads, bucketed updates) and are promoted to
full road geometry before they are drawn at street zoom, clicked,
searched or boarded, so no vehicle is ever seen on a stop-to-stop
chord. Territory zoom draws load-weighted density; street zoom
draws individual vehicles. `tests/validate-fleet.mjs` checks named
cases (Tsuen Wan Line peak, frequent bus, sparse minibus, overnight)
and tick performance.

## People/vehicle fairness

10,000 simulated citizens represent ~7.53M people (one dot ~753
people at the standard tier), while vehicles run at full scheduled
count. Fairness is represented mass, not marker count: citizen
markers are weighted by represented population, vehicle prominence
by passengers aboard, and the calibration panel shows citizens,
represented population, vehicles in service, represented passengers
aboard and travelling share side by side. The 「平衡顯示」 toggle
(default on) keeps people density dominant; turning it off shows
every vehicle marker prominently for comparison.

## Cantonese UI labels

The Cantonese (zh-HK) UI is swept for stray English: Tram is 電車
(电车 in Simplified Chinese, Tram in English), ETA is 預計到站，
AQHI is 空氣質素健康指數， FPS is 幀率， speeds are 公里／小時.
Deliberately kept: proper names and abbreviations Hongkongers
genuinely use (DSE, OT, 紅Van, 3D, HK$, IFC, DATA.GOV.HK, GTFS, OSM,
route numbers, and API in the developer-docs link).
`tests/validate-i18n.mjs` scans for leftover English outside the
allowlist.

## Monthly income (modelled estimates)

Citizen monthly income is a labelled modelled estimate, not real
earnings. Benchmarks are the Census and Statistics Department Annual
Earnings and Hours Survey, May-June 2025: overall median monthly wage
HK$21,200 (General Household Survey median employment earnings
HK$22,300 in Q2 2025, used as the overall benchmark); AEHS combined
managers/professionals/associate professionals HK$32,700, split in
GHS 2025 occupation medians as managers about HK$48,000,
professionals about HK$46,000, associate professionals about
HK$27,000, clerical support about HK$19,500, services and sales
about HK$17,000 and craft about HK$21,000; elementary occupations
HK$14,900 in AEHS;
industry medians include retail HK$15,000, food and beverage
HK$15,800, construction HK$26,300, land transport HK$22,200,
financing/insurance HK$34,000 and education/public administration
(excluding Government) HK$34,100. That survey excludes government
employees and live-in domestic helpers. No official title-level wage
table is published, so each of the 100 job-title medians in
`JOB_INCOME_MEDIANS` (js/data.js) is a derived estimate anchored to
its occupation-group and industry medians, and each citizen varies
around the title median with an age curve from the same survey
(15-24 HK$15,200; 25-34 HK$22,900; 35-44 HK$25,000; 45-54 HK$21,500;
55+ HK$17,000). Foreign domestic helpers use a HK$5,600 median above
the HK$5,100 Minimum Allowable Wage floor (Labour Department,
contracts from 30 Sep 2025). Students show allowance/part-time,
retirees pension/allowance, household carers no personal income and
tourists no local income. The calibration panel compares simulated
medians by occupation group against the survey benchmarks;
`tests/validate-jobs.mjs` guards title coverage, the helper floor and
the overall median.


## District and neighbourhood population

Home district sampling is proportional to the Census and Statistics
Department 2025 land-based non-institutional population by District
Council district (thousands): Central and Western 229, Wan Chai 161,
Eastern 503, Southern 252, Yau Tsim Mong 297, Sham Shui Po 430,
Kowloon City 422, Wong Tai Sin 402, Kwun Tong 663, Kwai Tsing 485,
Tsuen Wan 299, Tuen Mun 539, Yuen Long 675, North 336, Tai Po 327,
Sha Tin 687, Sai Kung 501, Islands 196 (total 7,404k).

Within a district, each citizen's home samples every residential place
in that district (public/HOS/private estates, residential buildings,
village houses) weighted by the place's housing-capacity weight from
the open-data registry -- a sampled quantity, not a per-building census
count. Before 2026-12-25 homes sampled only the nearest 220 places to
the district centre, which clustered every district at its centre and
emptied peripheries (seed 42, 10,000 citizens: Shau Kei Wan 426 homes
within 1 km, Chai Wan 0; 2021 census area populations are Shau Kei Wan
57,412 and Chai Wan 95,973 on Centamap area boundaries). After the fix
the same sample gives Shau Kei Wan 142 and Chai Wan 130 within 1 km.
`tests/validate-invariants.mjs` asserts district home counts within
3.5 binomial standard deviations (+10) of population expectation, mean
home distance from district centre above 0.85 km, and the Chai
Wan/Shau Kei Wan neighbourhood guard above.

## Itinerary feasibility and theme-park staff

Citizen day plans are segment schedules with explicit travel legs:
the itinerary card shows the commute/wait leg itself, and a
destination row only starts once the modelled travel time has
elapsed. Travel time is door-to-door by planned mode; island trips
(Cheung Chau, Lamma, Mui Wo, Peng Chau, Discovery Bay) route by
ferry via the Central/Aberdeen piers -- there is no direct
Cheung Chau-Lamma ferry, so that hop models at about two hours
including sailing waits and the hub transfer (crossing times from
published ferry timetables; waits are modelled estimates).
Tourists follow one main attraction per day with a realistic dwell
(theme parks and islands about 5-6 hours), lunch where they already
are, at most one nearby reachable second stop, and one dinner.
Special-purpose registry places (cemeteries, border/marshalling
yards, prisons, sewage/landfill, container terminals) are excluded
from leisure/outing/shopping picks and down-weighted elsewhere, and
leisure picks respect typical opening hours by place type
(modelled estimates). Night-shift workers eat a main meal before
the shift, one staggered mid-shift break, and at most a light
post-shift breakfast. Hong Kong Disneyland cast members and Ocean
Park staff are explicit job titles (retail role, weights rebalanced
inside the role) whose workplace is the park itself, on
weekend-heavy retail-pattern shifts around park hours.
`tests/validate-details.mjs` guards itinerary teleports,
special-purpose leisure places, duplicate main meals, island ferry
times and night-shift meals; `tests/validate-jobs.mjs` guards the
theme-park staff titles and workplaces.

## City vitality flows (2026-12-25)

Encounter notes (neighbours, colleagues, classmates) derive from
simulated proximity plus shared household/workplace/neighbourhood;
they are flavour, not tracked meetings. Wet-market and cha chaan
teng queues, after-school tutoring and school-gate pickup,
night-market supper, dawn wholesale/bakery logistics, New Year's
Eve harbour countdown crowds and instant rain/heat reactions are
modelled estimates calibrated to Hong Kong daily rhythms (school
hours, meal peaks, market opening), not measured counts. Shares
are small and only replace idle/leisure time so activity targets
hold.

## Depth layer (2026-12-25, model estimates)

Citizen emotion and relationship-web labels, income-and-payday spending
rhythm, congestion reroute/retime shares, neighbourhood shop open/close
rhythm, weather/festival plan changes and incident reaction chains are
transparent model estimates calibrated to Hong Kong daily rhythms, not
measurements. Incident and weather inputs come from the live feeds
described in `docs/open-data.md`; the reaction shares themselves are
modelled. Small shares of idle/commuting time only, so activity
distribution targets are unchanged.


## Special-situation travel (modelled estimate)

Black rainstorm, typhoon signal No. 8+ and major incidents do not
teleport citizens home. On a live replan, far-from-home citizens
either shelter in place or take a real trip on existing transport
(mode choice reroutes off suspended lines, closed tunnels and
suspended ferries), released in staggered quarter-hour cohorts over
about 90 minutes so activity shares stay balanced between shelter,
commute/wait and home. Cohort shares are modelled estimates, not
observed egress counts. Vehicle cards show aggregate load plus a
representative sample (max 6) of simulated citizens actually aboard,
with name and destination; citizens are fictional.
