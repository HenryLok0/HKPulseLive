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
service days are respected, and the fleet rebalances every 15
simulated minutes as headways change. At 08:00 roughly 7,300 public
transport vehicles are in service (bus ~4,700, minibus ~2,100,
MTR ~278, LRT ~110, tram ~83, ferry ~75); by 03:00 only overnight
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

