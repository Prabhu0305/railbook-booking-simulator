# DATA CARD - Hotel booking demand (REAL data)

> **This is real booking data**, published by the hotels' data owners through a peer-reviewed data paper. Hotel and guest identities were removed by the authors before publication.

## 1. Source and licence

| Item | Value |
|---|---|
| File | `hotel_bookings.csv` (119,390 rows, 32 columns), unmodified copy of the TidyTuesday 2020-02-11 mirror of the published dataset |
| Original | N. Antonio, A. de Almeida, L. Nunes. *Hotel booking demand datasets*. Data in Brief 22 (2019) 41-49. https://doi.org/10.1016/j.dib.2018.11.126 |
| Mirror used for download | https://raw.githubusercontent.com/rfordatascience/tidytuesday/master/data/2020/2020-02-11/hotels.csv |
| Licence | Open-access article under Creative Commons Attribution 4.0 (CC BY 4.0). Confirm on the publisher page and cite the article in any report. |
| Hotels | H1 = a resort hotel (40,060 bookings), H2 = a city hotel (79,330 bookings), both in Portugal |
| Period | Bookings due to arrive between 2015-07-01 and 2017-08-31, including bookings that were cancelled |

## 2. What each booking contains (real fields used by the simulator)

| Field(s) | Use |
|---|---|
| `arrival_date_*`, `lead_time` | arrival date; **booking date = arrival - lead_time** (the request time, day resolution) |
| `stays_in_weekend_nights` + `stays_in_week_nights` | nights; checkout = arrival + nights |
| `is_canceled`, `reservation_status`, `reservation_status_date` | real outcome: `Check-Out` (stayed), `Canceled` (with the real cancellation date), `No-Show` |
| `deposit_type` | payment: `No Deposit`, `Non Refund` (prepaid, kept on cancellation), `Refundable` |
| `adr` | average daily rate (price per night) as recorded by the hotel; treated as EUR (hotels are in Portugal; the paper does not state the currency) |
| `days_in_waiting_list` | real number of days the booking waited before confirmation |
| `customer_type`, `market_segment`, `distribution_channel`, `is_repeated_guest`, `country`, `adults`/`children`/`babies`, `reserved_room_type`, `meal` | user groups for fairness and trace analysis |

## 3. Cleaning (done when the server loads the file)

| Rule | Rows removed |
|---|---|
| zero nights (`stays_in_weekend_nights + stays_in_week_nights = 0`) | 715 |
| zero guests (after removing zero-night rows) | 110 |
| negative `adr` | 1 |
| **Bookings used** | **118,564** |

`children = NA` (4 rows) is read as 0.

## 4. Derived values (not in the source)

| Value | How | Why |
|---|---|---|
| Room capacity | peak number of rooms occupied on any night by guests who stayed: **City 226, Resort 187** | room counts are not published (hotels anonymised); this is a lower bound on the real capacity |
| Room release on cancellation | the real `reservation_status_date` (capped at the arrival day); no-shows release on the arrival day | |
| Bid price (Revenue threshold policy) | median `adr` of that hotel's bookings arriving in the same month | |
| Same-day order | requests made on the same day are replayed in a seeded random order | booking dates have no time of day |

## 5. How the simulator uses it

Every booking whose stay overlaps the chosen arrival month is replayed as a request on its real booking date. A policy accepts or rejects it against the rooms promised for its nights; real cancellations and no-shows then release rooms on their real dates; guests who really stayed need a physical room at check-in (under overbooking some may be *walked*). At the derived capacity, FCFS reproduces the historical outcome almost exactly (for example City Hotel, May 2017: 2,326 simulated stays vs 2,328 real), which is a check that the replay is faithful.

Policies: FCFS; FCFS + waitlist; overbooking (+N%); deposit priority, revenue threshold (bid price) and minimum stay (each applied only when the stay is above the "nearly full" occupancy threshold).

Assumptions of the simulator (not of the data): one room per booking; a non-refundable booking that cancels or does not show pays its full price; walking a guest costs a configurable number of nights of its price; rejected requests do not re-book elsewhere in the hotel.

## 6. Limitations (state these in the report)

- **Demand is censored**: the data contains only bookings the hotels accepted. Requests the hotels refused when full were never recorded, so true demand is at least this high.
- Booking dates have **day resolution**, so the hotel simulation works in days, not seconds; it has no web queue, worker pool or payment-gateway timing like the train simulation.
- **No payment-failure data**: payment is represented by the real deposit type and the real cancellation/no-show outcome.
- Capacity is **derived**, and the hotels' real room counts may be larger.
- Two hotels in one country over two years; results should not be generalised to all hotels.
- **Known oddity:** bookings with `deposit_type = Non Refund` have a cancellation rate of about 95% (No Deposit: about 24-40%), the opposite of what prepayment would suggest. It is present in the published data and has been discussed by its users; it may reflect how the hotels recorded group or tour-operator allocations. Treat conclusions about deposit policies with care and mention this in the report.
