# Schema annotation: fields this project uses

The project reads two MySQL tables through a read-only user. Only the fields below are used. Field meanings are summarized in my own words from how the code uses them; the full field catalogs come from the program materials and are not reproduced here.

## `rets_property` (active listings)

Always filtered with `L_Status = 'Active'`.

| Field | Meaning | How it is used |
|---|---|---|
| `L_ListingID` | Listing identifier | Key for paging, "more like #2", and looking cards up again by id |
| `L_Status` | Listing status | Every active query requires `Active` |
| `L_Address`, `L_City`, `L_Zip` | Street address, city, ZIP | Cards, city filter, ZIP-first comparable sales |
| `L_SystemPrice` | Current asking price | Price filters, sorting (cheapest first), price checks |
| `L_Keyword2` | Bedroom count | Bedroom filters and similarity |
| `LM_Dec_3` | Bathroom count | Bath filters, cards |
| `LM_Int2_3` | Living area in sq ft | Size filters, price-per-sq-ft comparisons |
| `L_Type_` | Property type label | Cards, type filters |
| `L_Class` | Listing class | Separates residential from other classes |
| `PoolPrivateYN`, `ViewYN` | Pool / view flags (Y/N) | Feature filters and card flags |
| `AssociationFee` | Monthly HOA fee | Card flag and affordability context |
| `PhotoCount` | Number of photos | Card detail |
| `L_Remarks` | Free-text listing description | Semantic search and similarity only. It is never displayed or logged |

## `california_sold` (closed sales)

| Field | Meaning | How it is used |
|---|---|---|
| `ClosePrice` | Final sale price | Median price, trend, price-to-comps |
| `ListPrice` | Last list price before close | List-to-close ratio |
| `CloseDate` | Closing date, stored as text | Compared as `YYYY-MM-DD` strings; grouped by `LEFT(CloseDate, 7)` for monthly trends |
| `DaysOnMarket` | Days from listing to contract | Median and average days on market |
| `LivingArea` | Living area in sq ft | Price per sq ft |
| `PropertyType`, `PropertySubType` | Broad type and subtype | Residential filter; comps must match subtype |
| `City`, `PostalCode` | Location | City-level reports; ZIP-first comps with city fallback |
| `BedroomsTotal`, `BathroomsTotalInteger` | Beds and baths | Comparable matching |
| `AssociationFee`, `PoolPrivateYN`, `ViewYN` | Fee and feature flags | Sold-search filters |

## Usage notes and cautions

- **Medians in SQL.** Medians are computed by the database, not averaged client-side, so one outlier sale does not skew a report.
- **Date coverage.** The sold data covers about seven months, so there is no year-over-year comparison. Reports state the date range and sale count, and mark partial months.
- **Comparable sales.** Comps use the listing's ZIP first and fall back to the city when there are fewer than 10. Results are labeled as rough estimates, not appraisals.
- **Text dates.** `CloseDate` is text, so date math is done on strings in `YYYY-MM-DD` form.
- **Untrusted text.** `L_Remarks` can contain anything, so it feeds ranking only and is never shown to users or placed in email.
- **Row limits.** Queries return at most 50 rows to the user; the candidate set used to rank semantic matches stays internal and is never displayed or exported.
- **No personal data.** No agent or owner contact fields are read.
