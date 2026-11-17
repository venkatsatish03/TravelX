# Indian Railways fares: Mail/Express (reference for rail-fares.ts)

**Source:** Railway Board, TAG-25 "Fares" (official), https://indianrailways.gov.in/railwayboard/uploads/directorate/coaching/TAG_2025/Fares.pdf. Extracted on 10 Nov 2026. The official site was under maintenance at the time; the tables were read from the PDF and checked for gaps and monotonic order.

**Files:**
- `IR-FARES-SL.csv`: "Base Fare of Mail Express Trains", Sleeper column, 1–2500 km (190 slabs).
- `IR-FARES-AC.csv`: "Base Fare of AC Classes Mail/Express", 3A, 2A peak/lean and 1A peak/lean, 1–2500 km (131 slabs).

Fares in the CSVs are **base fares in whole rupees**. The code keeps them in rupees. Only the Dec 2025 revision (+2 paise/km) is applied in paise internally, so the sum stays exact before rounding up to the next ₹5.

## From the PDF (confirmed)

| Item | SL | 3A | 2A | 1A |
| --- | --- | --- | --- | --- |
| Minimum distance charged (km) | 200 | 300 | 300 | 300 |
| Base fare at minimum distance (₹) | 124 | 440 | 625 peak / 605 lean | 1059 peak / 998 lean |
| Reservation fee (₹) | 20 | 40 | 50 | 60 |
| Superfast charge (₹) | 30 | 45 | 45 | 75 |

The PDF says the fares exclude the reservation fee, superfast charge, catering and GST, which are levied on top.

Trains with **separate tables** (do not price from these CSVs): Rajdhani, Duronto, Shatabdi, Vande Bharat, Tejas, Gatimaan, Humsafar, Jan Shatabdi, Garib Rath, Antyodaya, Mahamana, Yuva, Amrit Bharat, Vande Metro.

## Not in the PDF (provisional; confirm against IRCTC)

1. **Fare revision of 26 Dec 2025:** +2 paise per km on Mail/Express SL, 3A, 2A and 1A. Reservation and superfast charges are unchanged. It may or may not already be in the TAG-25 tables.
2. **GST:** 5% on AC classes, none on SL. Assumed to apply to base + reservation + superfast.
3. **Rounding:** assumed to be up to the next ₹5.
4. **2A and 1A:** use the **Peak** column unless lean-season dates are added later.

## Calculation

```
km      = max(RailRadar distance, class minimum)
base    = slab fare for km (+ 0.02 × km if the Dec 2025 revision isn't in the table)
fare    = base + reservation + (superfast ? superfast charge : 0)
fare    = AC class ? fare × 1.05 : fare
fare    = round up to next ₹5
```

## Check

Train 12760 (Superfast), Hyderabad Deccan → Chennai Egmore, about 790 km (use RailRadar's real distance). Compute 3A and 1A with and without the Dec 2025 revision and compare with the fare IRCTC shows. Keep whichever version matches within ₹5–10.
