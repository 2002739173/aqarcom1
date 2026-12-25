# Property search and map integration

This guide explains the existing property service in `../services/property.service.js`. It does not introduce new endpoints or change runtime behavior.

## Search flow

`GET /api/v1/properties` builds a filter that always includes `status: active`. City, district, purpose and currency are exact matches. Multiple property types are combined with `$in`. Price, area and room bounds are inclusive and may be supplied independently. Text search escapes regular-expression metacharacters and matches title, description, district or address without case sensitivity.

For example, `GET /api/v1/properties?city=Damascus&currency=USD&minPrice=100&maxPrice=500&sort=price_asc&page=1&limit=20` requests active listings matching all those filters. Use the city spelling stored in the database. Price sorting compares stored numeric prices; it does not convert currencies, so specify a currency when comparing prices. The default ordering is newest first. Price ordering uses creation time as a secondary key. The total count is calculated independently of page size.

## Geographic queries

For `sort=nearest`, supply both latitude and longitude. The service constructs a GeoJSON point in `[longitude, latitude]` order and uses `$geoNear`. Optional `radiusKm` is converted to meters. A second aggregation counts matching listings without pagination. Returned distances are rounded to whole meters.

Example: `GET /api/v1/properties?sort=nearest&latitude=33.5&longitude=36.3&radiusKm=5`.

`GET /api/v1/properties/map?swLat=33&swLng=36&neLat=34&neLng=37` uses `$geoWithin` with a bounding box. Map results are lightweight pins rather than full listing details. The service defaults to 300 pins when no limit is supplied. Do not treat map results as a complete paginated search.

## Visibility and presentation

Public search and map queries exclude hidden and deleted listings. Detail access to non-active listings is restricted to their owner or an administrator. Visitor responses omit owner phone and WhatsApp and set `contactLocked` to true. Signed-in search results include the viewer's favorite flags; map pins do not carry these flags. The response exposes flat latitude and longitude and constructs image URLs from the configured public base URL.

## Manual verification checklist

Use an isolated development database with known listings, not production data. Compare ascending and descending price results in one currency; verify inclusive range boundaries and pagination totals; search for literal punctuation; compare visitor and authenticated contact fields; verify hidden listings are absent; compare nearest results at known coordinates and radius; and check map pins inside and outside the requested bounds. These are suggested manual checks, not a report of executed tests. Geographic behavior requires a MongoDB instance supporting the relevant spatial queries.
