# Fixtures of tools/cams_check.js: where each file comes from

Small trimmed samples of the open sources the camera builder reads (server/cams/, server/CAMS.md), downloaded once on
16.12.2026 (UTC times below) with the User-Agent `catrec-cams/0.31.0` and nothing else about the client. The checks
never touch the network: these files are served by fake servers on 127.0.0.1. Every coordinate in them is a public
camera position (or a toll plaza) from the open data itself; the handwritten files move such positions along the same
road by at most 100 m. OpenStreetMap's `user`, `uid` and `changeset` are removed from every file.

| file | source and request | licence | downloaded (UTC) | how it was trimmed |
|---|---|---|---|---|
| `osm/rs_belgrade.json` | Overpass `https://ovp.dresel.systems/api/interpreter` (overpass-api.de answered 502), data of 2026-12-15T21:21:14Z: `node["highway"="speed_camera"](44.808,20.448,44.822,20.475)->.c;.c out meta;way(bn.c)["highway"];out geom;rel["type"="enforcement"]["enforcement"~"maxspeed\|average_speed\|traffic_signals"](same bbox);out geom meta;` | ODbL 1.0, © OpenStreetMap contributors | 2026-12-16 22:14 | minified; 11 cameras, their 11 roads, no relation in the box |
| `osm/hr_zagreb.json` | Overpass `https://overpass-api.de/api/interpreter`, data of 2026-12-16T22:14:10Z, the same query on (45.770,15.930,45.800,15.990) | ODbL 1.0 | 2026-12-16 22:15 | minified, user/uid/changeset removed; 2 cameras, 2 roads, 4 maxspeed relations (two of them duplicates) |
| `osm/avg_section.json` | Overpass `https://ovp.dresel.systems/api/interpreter`, data of 2026-12-15T21:21:14Z: `rel(12539701);out geom meta;node(r)["highway"="speed_camera"]->.c;.c out meta;way(bn.c)["highway"];out geom;` (an average-speed section in Prague, CZ) | ODbL 1.0 | 2026-12-16 22:16 | minified |
| `osm/hu_toll.json` | Overpass `https://overpass-api.de/api/interpreter`, data of 2026-12-16T22:16:08Z: `rel["type"="enforcement"]["enforcement"="toll"](47.30,18.80,47.60,19.30);out geom meta 2;node["highway"="speed_camera"](47.45,19.00,47.55,19.10);out meta 1;` | ODbL 1.0 | 2026-12-16 22:17 | minified, user/uid/changeset removed |
| `osm/rs_tolls.json` | Overpass `https://ovp.dresel.systems/api/interpreter`, data of 2026-12-15T21:21:14Z: `area["ISO3166-1"="RS"]["admin_level"="2"]->.a;.a out ids;nwr["barrier"="toll_booth"](area.a);out center tags;` | ODbL 1.0 | 2026-12-16 22:18 | tags cut to `barrier`, `name`, `name:sr-Latn`; 156 plazas (154 nodes, 2 ways) and the area |
| `osm/rules.json` | handwritten in the Overpass format (scratch script `mkrules.js`): one case per rule of `server/cams/osm.js`, on the camera positions and road geometry of `rs_belgrade.json` and `avg_section.json`, moved along the same road by at most 100 m; ids made up (7..9 × 10^8); one camera carries a `name` with `<script>` for the page's escaping check | from ODbL data | 2026-12-16 | — |
| `pl_canard/sample.csv` | `https://api.dane.gov.pl/resources/3020728,dane-dotyczace-urzadzen-rejestrujacych-w-tym-ich-lokalizacji-stan-na-30062026-r/file` (GITD CANARD, dataset 4364, state of 30.06.2026, 748 rows) | CC0 1.0 | 2026-12-16 22:09 | the header and 12 rows: 6 point devices, 3 sections (OPP), 2 red lights, 1 railway crossing; bytes kept as they were (cp1250, CRLF, `;`, decimal comma) |
| `pl_canard/api_resources.json` | `https://api.dane.gov.pl/1.4/datasets/4364/resources?per_page=5&sort=-created&page=1` | CC0 1.0 (the portal's metadata) | 2026-12-16 22:08 | each resource cut to title, format, created, modified, link, download_url, file_size |
| `fr_radars/sample.csv` | `https://static.data.gouv.fr/resources/liste-des-radars-fixes-en-france/20251230-134204/jeu-de-donnees-liste-des-radars-fixes-en-france-12-2025.csv` (about 3 300 rows) | Licence Ouverte 2.0 (Etalab) | 2026-12-16 22:09 | the header and 16 rows (3 ETD, 3 ETF, 2 each of ETT, ETU, ETFR, ETVM, ETPN); Latin-1, CRLF kept |
| `fr_radars/api_dataset.json` | `https://www.data.gouv.fr/api/1/datasets/liste-des-radars-fixes-en-france/` | Licence Ouverte 2.0 | 2026-12-16 22:08 | id, title, license, page and the resources (id, title, format, url, last_modified, created_at, filesize) |
| `no_nvdb/162_page1.json` | `https://nvdbapiles.atlas.vegvesen.no/vegobjekter/api/v4/vegobjekter/162?inkluder=egenskaper,lokasjon,geometri&srid=4326&antall=3` with `X-Client: catrec-cams` | NLOD 2.0 (Statens vegvesen) | 2026-12-16 22:08 | `lokasjon` cut to kommuner and fylker |
| `no_nvdb/162_page2.json` | the `neste` page of the one above (`start=78774538:2&antall=3`) | NLOD 2.0 | 2026-12-16 22:09 | 2 of its 3 objects kept and `returnert` set to 2, so that it is the last page; `lokasjon` cut |
| `no_nvdb/823.json` | `https://nvdbapiles.atlas.vegvesen.no/vegobjekter/api/v4/vegobjekter/823?inkluder=egenskaper,lokasjon,geometri&srid=4326&antall=2` | NLOD 2.0 | 2026-12-16 22:08 | `lokasjon` cut |
| `lu_radar/sample.geojson` | `https://data.geoportail.lu/radar` (resource of data.public.lu dataset "PCH : Emplacement des radars fixes", 39 features) | CC0 1.0 | 2026-12-16 22:09 | 6 of the 33 points and 2 of the 6 lines |
| `be_bxl/speedcameras.geojson` | `https://data.mobility.brussels/geoserver/bm_security/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=bm_security:speedcameras&outputFormat=application/json&srsName=EPSG:4326&count=6` | CC0 (Bruxelles Mobilité) | 2026-12-16 22:08 | as downloaded (`count=6`) |
| `be_bxl/controletrajet.geojson` | the same WFS, `typeNames=bm_security:controletrajet`, `count=3` | CC0 | 2026-12-16 22:08 | as downloaded |
| `it_bz/speedchecks.geojson` | `https://geoservices2.civis.bz.it/geoserver/pczs-Traffic/ows?service=WFS&version=2.0.0&request=GetFeature&typeNames=pczs-Traffic:TrafficReport-SpeedChecks&outputFormat=application/json&srsName=EPSG:4326&count=5` | CC0 1.0 (Provincia autonoma di Bolzano) | 2026-12-16 22:08 | as downloaded: the layer was empty that day (0 features) |
| `it_bz/speedchecks_hand.geojson` | handwritten in the layer's schema (its WFS `DescribeFeatureType`, downloaded 2026-12-16 22:09): two features on the public position of OpenStreetMap node 3237951774 (`highway=speed_camera`, Bolzano; checked by Overpass that day) and a point 60 m along the same street, one feature without geometry; the texts made up | from CC0 / ODbL data | 2026-12-16 | — |
| `fi_vayla/signs.json` | `https://avoinapi.vaylapilvi.fi/vaylatiedot/ogc/features/v1/collections/tiestotiedot:liikennemerkit/items?f=json&filter-lang=cql2-text&filter=toiminnalliset_ominaisuudet_nimi%20LIKE%20'%25valvonta%25'&limit=6` (1 359 signs matched) | CC BY 4.0 (Väylävirasto) | 2026-12-16 22:08 | as downloaded (`limit=6`) |

Added on 17.12.2026 for the fixes after the data review (D-1, D-3, D-5, D-7, D-9), trimmed from live answers downloaded
that day (08:26-08:45 UTC, User-Agent `catrec-cams/0.31.0`, nothing else about the client; the builder's own query or
the same query on a bbox, through `https://ovp.dresel.systems/api/interpreter`; `bounds` removed, `user`, `uid` and
`changeset` removed right after download):

| file | source and request | licence | downloaded (UTC) | how it was trimmed |
|---|---|---|---|---|
| `osm/hr_pairs.json` | Overpass, the builder's HR query (data of 2026-12-16T21:21:18Z) | ODbL 1.0 | 2026-12-17 08:45 | the area; camera node 2521418628 (Solin, GATSO058) with its 5 maxspeed relations (3310701, 21398001, 21398002, 21399266, 21399267: from on both sides) and its road; camera node 9959070544 with the 12 m average_speed relation 14585198 (Barban) and its road |
| `osm/rs_more.json` | Overpass, the builder's RS query (data of 2026-12-16) | ODbL 1.0 | 2026-12-17 08:26 | the area; camera nodes 13324057247, 13324057248 (`enforcement=traffic_signals`, no relation) and their roads; the corridor relation 10230666 (A1, 17 `to`, 16 `device`) |
| `osm/be_vilvoorde.json` | Overpass, the builder's query on (50.76,4.24,50.92,4.49) (Brussels) | ODbL 1.0 | 2026-12-17 08:32 | camera node 12538967173 and the 8 m average_speed relation 18621628 (from + device, no to) |
| `osm/lu_pairs.json` | Overpass, the builder's LU query | ODbL 1.0 | 2026-12-17 08:32 | the area and 3 camera nodes named «LuxRadar 05 / 16 / 19» (4462102024, 61840762, 3983710664) |
| `lu_radar/pairs.geojson` | `https://data.geoportail.lu/radar` | CC0 1.0 | 2026-12-17 08:28 | the 3 points of the same radars (ID 5, 16, 19), 32-71 m from those OSM nodes |
| `no_nvdb/823_multi.json` | `https://nvdbapiles.atlas.vegvesen.no/vegobjekter/api/v4/vegobjekter/823?inkluder=egenskaper,lokasjon,geometri&srid=4326&antall=1000` with `X-Client: catrec-cams` (88 objects, all of them) | NLOD 2.0 | 2026-12-17 08:29 | 7 objects: 1015215349 Lærdalstunnelen (MULTILINESTRING, 3 parts in order), 1015221364 Bømlafjordtunnelen (2 parts in reverse order), 373983116-118 and 373983119-120 (Eiksund S2 and S3, cut into pieces of 7 m to 2.3 km); `lokasjon` removed; `metadata` set to one page |

All files together: about 140 KB; the largest, `osm/rs_tolls.json`, 24 KB.

`../cams_car/europe_fixtures.json.gz` (for tools/cams_car_check.js): the `europe` pack that `tools/cams_check.js` §8 (`fullBuild`) builds from the fixtures above on 11a9eee's server code, gzip as served, 5 013 bytes, sha256 `903d2ad7…6f119b70`: 177 rows of 11 countries (zones of FR and FI, the RS toll sections, South Tyrol's two mobile rows with `it_bz` in its sources, NO without mobile zones); built twice, the same bytes; ODbL 1.0 and the licences of its sources, as in the pack's own `lic`.

The built-in camera base (tools/cams_base.js, apps/cat_clusters/cams/base.json) is made from these whole answers:

| file | source and request | licence | downloaded (UTC) | how it was cut |
|---|---|---|---|---|
| `base/osm_<CC>.json.gz` for RS HR ME AL XK SI BG RO GR HU | Overpass `https://ovp.dresel.systems/api/interpreter`, the builder's own query per country (server/cams/osm.js query(); RS with the toll booths), data of 2026-12-16T21:21:18Z | ODbL 1.0, © OpenStreetMap contributors | 2026-12-17 08:26-08:45 | `user`, `uid`, `changeset`, `bounds` and any tag whose value holds an e-mail address removed; road geometry kept only for the roads of forward/backward cameras (what query() of 0.31.1 asks); minified, gzip -9 (`tools/cams_base.js import`) |
