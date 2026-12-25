# Dataset fact check — what changed, and what still needs a source

`js/data.js` was checked against published sources in December 2026. This note
lists every factual change with the source it rests on, and then the claims
that could **not** be confirmed either way and were deliberately left alone.
The rule for editing a place: source every number, and make the tagline, the
story and the field note agree with one another.

Distances in `nearestCity` are straight-line from the pin, rounded, unless the
value says "by road" (then it is a published road distance). Town positions
for the straight-line figures are gazetteer values and are good to a few
kilometres; only Höfn was re-checked against a published coordinate.

## Pins

| Place | Was | Now | Source |
|---|---|---|---|
| Avenue of the Baobabs | 23.140° S, 43.500° E (335 km south, near Toliara) | 20.250° S, 44.419° E | https://en.wikipedia.org/wiki/Avenue_of_the_Baobabs · https://wondermondo.com/avenue-of-the-baobabs |
| Baltoro Glacier | 35.800° N, 76.500° E (a China cell on the globe's raster) | 35.736° N, 76.381° E | https://en.wikipedia.org/wiki/Baltoro_Glacier |
| Marble Caves | 46.403° S, 72.800° W (30 km off) | 46.659° S, 72.628° W | https://www.livescience.com/planet-earth/geology/marble-caves-chiles-ethereal-turquoise-caverns-with-mineral-ice-cream-on-the-walls |
| Yasuní | 0.500° S, 75.300° W (north of the Napo, outside the park) | 1.083° S, 75.917° W | https://www.keybiodiversityareas.org/site/factsheet/200651 |
| Blue Hole, Dahab | 28.544° N, 34.555° E (4 km out to sea) | 28.572° N, 34.537° E | https://wikiwand.com/en/Blue_Hole_(Red_Sea) |
| Libyan desert glass | 24.779° N, 21.223° E (440 km west of the field) | 25.283° N, 25.550° E | https://www.gonomad.com/885-egypt-the-mystery-of-the-great-sand-sea |
| Medina of Fez | 34.061° N, -4.979° E | 34.061° N, 4.979° W (same point, house format) | — |

## Nearest town or city

| Place | Was | Now | Basis |
|---|---|---|---|
| Marble Caves | Puerto Natales (≈ 110 km) | Puerto Río Tranquilo (≈ 5 km) / Coyhaique (≈ 130 km) | boats leave from Puerto Río Tranquilo: https://chile.travel/en/attractions/general-carrera-lake-and-marble-caves/ ; straight line (the road from Coyhaique is 220–240 km) |
| Cenotes of the Yucatán | Valladolid or Merida (≈ 20–100 km) | Tulum (≈ 35 km) / Valladolid (≈ 95 km) | straight line |
| Baltoro Glacier | Skardu (≈ 100 km) | Skardu (≈ 85 km) | straight line from the moved pin (83 km); the old figure fitted the old pin |
| Libyan desert glass | Sebha (≈ 250 km) | Kufra, Libya (≈ 260 km) | straight line; Sebha is 1,100 km away |
| Danum Valley | Sandakan, Sabah (≈ 1 hour by boat) | Lahad Datu (≈ 80 km by road) | https://en.wikipedia.org/wiki/Danum_Valley_Conservation_Area |
| Hoh Rainforest | Port Angeles, WA (≈ 40 km) | Forks (≈ 30 km) / Port Angeles (≈ 50 km) | straight line; https://www.nps.gov/olym/planyourvisit/visiting-the-hoh.htm |
| Yasuní | Puyo or Quito (≈ 200–350 km) | Coca (≈ 140 km) / Quito (≈ 300 km) | straight line; Coca is the gateway: https://storyteller.travel/yasuni-national-park/ |
| Avenue of the Baobabs | Morondava (≈ 35 km) | Morondava (≈ 15 km by road) | 15–20 km by road (11 km in a straight line): https://wondermondo.com/avenue-of-the-baobabs |
| Perito Moreno | El Calafate (≈ 100 km) | El Calafate (≈ 65 km) | straight line |
| Jökulsárlón | Vík (≈ 50 km) / Reykjavík (≈ 250 km) | Höfn (≈ 55 km) / Reykjavík (≈ 280 km) | straight line; Höfn at https://www.geodatos.net/en/coordinates/iceland/hofn |
| Vatnajökull ice caves | Vík (≈ 50 km) | Höfn (≈ 85 km) | straight line |
| Petra | Wadi Musa (≈ 25 km) | Wadi Musa (≈ 4 km) | the visitor centre is at the edge of the town: https://www.roughguides.com/destinations/middle-east/jordan/petra/wadi-musa-town |
| Tikal | Flores (≈ 90 km) | Flores (≈ 65 km by road) | https://en.wikipedia.org/wiki/Tikal |
| Lofoten | Å (≈ 20 km) / Svolvær (≈ 45 km) | Leknes (≈ 1 km) / Svolvær (≈ 40 km) | straight line (the pin is at Leknes) |
| Sossusvlei | Walvis Bay (≈ 45 km, by 4×4) | Sesriem (≈ 60 km by road) | https://en.wikipedia.org/wiki/Sossusvlei |
| Atacama | Calama (≈ 60 km) | Antofagasta (≈ 130 km) / Calama (≈ 160 km) | straight line |
| Białowieża | Białystok (≈ 100 km) | Białystok (≈ 60 km) | 62 km: https://en.wikipedia.org/wiki/Bia%C5%82owie%C5%BCa_Forest |
| Kakadu | Katherine (≈ 160 km) / Darwin (≈ 300 km) | Jabiru (≈ 55 km) / Darwin (≈ 170 km) | straight line |
| Aletsch | Zermatt (≈ 15 km) | Fiesch (≈ 20 km) / Brig (≈ 25 km) | straight line; https://www.swissinfo.ch/eng/science/an-ice-highway-draws-tourists-and-scientists/8196024 |
| Sigiriya | Dambulla (≈ 5 km) / Anuradhapura (≈ 40 km) | Dambulla (≈ 15 km) / Anuradhapura (≈ 55 km) | https://www.roughguides.com/destinations/asia/sri-lanka/cultural-triangle/sigiriya-around/sigiriya-rock |
| Blue Hole, Dahab | Dahab (itself) / Sharm el-Sheikh (≈ 90 km) | Dahab (≈ 7 km) / Sharm el-Sheikh (≈ 75 km) | straight line |
| Potosí | Itself (the highest large city in the world) | Itself (one of the highest cities in the world) | El Alto is higher and larger: https://en.wikipedia.org/wiki/List_of_highest_large_cities |

## Facts

- **Salar de Uyuni** — "four kilometres above the sea" → 3,656 metres; "drained millions of years ago" → the last lake dried more than 10,000 years ago; "roughly half of the world's lithium reserves" → Bolivia holds about a fifth of known resources, most of it here. https://en.wikipedia.org/wiki/Salar_de_Uyuni
- **Marble Caves** — "South America's largest lake" → second-largest (after Titicaca). https://en.wikivoyage.org/wiki/Puerto_Rio_Tranquilo
- **Ha Long Bay** — World Heritage "since 1992" → 1994; "50,000 people" on floating villages → about 1,600, in the past tense: more than 300 households were resettled ashore (Khe Cá, Hà Phong ward) from May 2014 and the old villages are now mainly visited rather than lived in, and no current resident count was found. https://whc.unesco.org/en/soc/2876 · https://en.wikipedia.org/wiki/H%E1%BA%A1_Long_Bay · https://en.vietnamplus.vn/old-floating-villages-open-to-tourists/122625.vnp
- **Komodo** — "the only home of the komodo dragon" → Komodo, Rinca, Gili Motang and Flores; park area 2,400 → 1,733 km²; the venom sentence rewritten to say what the 2009 study found. https://wikipedia.com/wiki/Komodo_National_Park · https://www.nationalgeographic.com/animals/article/komodo-dragon-venom
- **Cenotes** — "30,000+" → an estimated 6,000 to 10,000. https://www.popsci.com/science/what-is-cenote-why-so-many-mexico/
- **Libyan desert glass** — 29,000 years → about 29 million; tools "30,000 years ago" → knapped in the Pleistocene, and a piece set in a pendant from Tutankhamun's tomb; "Western Sahara" → Great Sand Sea on the Egypt–Libya border (country now "Egypt / Libya"); the story no longer describes dunes made of glass or a certain impact (no crater is known). https://en.wikipedia.org/wiki/Libyan_desert_glass · https://theconversation.com/libyan-deserts-yellow-glass-how-we-discovered-the-origin-of-these-rare-and-mysterious-shards-217565 · https://www.mdpi.com/2076-3263/5/2/95
- **Danum Valley** — 4,500 hectares → 438 km²; "set aside in 1992" → 1980. https://en.wikipedia.org/wiki/Danum_Valley_Conservation_Area
- **Hoh Rainforest** — "over 3 metres … most of it as fog" → about 3.5 metres, nearly all rain; the story's opening no longer has the forest drinking ocean fog. https://www.nps.gov/olym/planyourvisit/visiting-the-hoh.htm
- **Yasuní** — "eastern Amazon" → western; "at least four isolated indigenous groups" → two, the Tagaeri and the Taromenane; tagline hedged to "Perhaps the most biodiverse forest on Earth". https://pmc.ncbi.nlm.nih.gov/articles/PMC2808245 · https://wikipedia.com/wiki/Yasun%C3%AD
- **Avenue of the Baobabs** — region "Mongoly" → Menabe; "Antandroy people" → Sakalava heartland; "a dead riverbed" → the remnant of a cleared forest; heights and ages restated as about 30 metres and a species that can reach 800 years. https://en.wikipedia.org/wiki/Avenue_of_the_Baobabs · https://www.livescience.com/planet-earth/plants/avenue-of-the-baobabs-madagascars-natural-monument-with-dozens-of-mother-of-the-forest-trees · https://theculturetrip.com/africa/madagascar/articles/avenue-of-the-baobabs-where-the-trees-reach-the-sky
- **Perito Moreno** — "the only large glacier on Earth that still advances" (against "roughly in balance" in the story) → stable for decades, thinning and retreating since about 2019. https://www.aber.ac.uk/en/news/archive/2025/08/title-282694-en.html · https://www.eurekalert.org/news-releases/1093825
- **Jökulsárlón** — "so shallow in places" → Iceland's deepest lake (248–284 m in different sources, written as "more than 200 metres"); "created in 1934 when a glacier dammed a river" → appeared in 1934–35 as the glacier retreated. https://wikiwand.com/en/J%C3%B6kuls%C3%A1rl%C3%B3n · https://guidetoiceland.is/travel-iceland/drive/jokulsarlon
- **Vatnajökull ice caves** — best time "Mar–May" → Nov–Mar (operators list October/November to March/April). https://guidetoiceland.is/travel-iceland/drive/vatnajokull · https://adventures.is/blog/all-about-ice-caves-guide-to-ice-caves-in-iceland/
- **Baltoro** — "the longest glacier outside the polar regions" → one of the longest (Fedchenko and Siachen are longer); "down to the Indus" → Braldu, then Shigar, then Indus; "K2 rises 6,000 metres above the glacier" removed; the surveyor "Eduard von Schwanbaur" (untraceable) → Godwin-Austen 1860–61 and Conway 1892. https://en.wikipedia.org/wiki/Baltoro_Glacier · https://en.wikipedia.org/wiki/Braldu_River · https://dsr.nii.ac.jp/toyobunko/VII-1-62/V-7/page/0646.html.en
- **Rapa Nui** — "900 stone heads" against "nearly 1,000" → nearly 1,000; "the 2017 study" → the 2012 experiment and the 2025 study of 962 statues. https://www.nature.com/articles/nature.2012.11613 · https://www.binghamton.edu/news/story/5830/easter-islands-statues-actually-walked-and-physics-backs-it-up
- **Tikal** — "300+ structures, half … buried" against "300 structures still buried" → about 3,000 mapped over 16 km²; "70 metres … the tallest structure built by the Maya" → Temple IV, about 65 metres, among the tallest. https://wikipedia.com/wiki/Tikal · https://artsandculture.google.com/story/TQVh3gXEBa-_Lw
- **Shibuya** — "3,000" against "around 1,000 per cycle", "every 90 seconds", "designed in 1962" → up to 3,000 at busy times, about every two minutes, opened in 1973. https://www.wikiwand.com/en/Shibuya_Crossing
- **Thimphu** — "a rule that says you must smile" removed; "one of the few cities" against "the only capital" → "one of the very few capitals" / "often called the only"; the plastic-bag and cigarette sentence replaced by the sourced story of the removed traffic lights. https://littlebhutan.com/blog/traffic-lights-in-bhutan/ · https://www.jalopnik.com/2029237/country-without-traffic-lights-bhutan/
- **Potosí** — "the largest city in the Americas" and "the highest major city in the world" → one of the largest, one of the highest. https://en.wikipedia.com/wiki/Potosí
- **Fez** — "900-year-old" beside a mosque of 859 → founded in 789, so 1,200 years; "largest car-free urban area" → "believed to be"; "recognised by UNESCO" → Guinness World Records. https://en.wikipedia.org/wiki/Fes_el_Bali · https://atlasobscura.com/places/fes-el-bali · https://www.thecollector.com/historic-fez/
- **Lofoten** — "the place of the herring" → usually traced to Old Norse "lynx foot" (scholars do not fully agree). https://en.wikipedia.org/wiki/Lofoten
- **Białowieża** — "southeastern Poland and northeastern Belarus" → north-eastern Poland and western Belarus; "the only place in Europe where bison roam wild" → the largest free-roaming population, reintroduced. https://whc.unesco.org/en/list/33 · https://worldheritageoutlook.iucn.org/node/963
- **Aletsch** — "drains the Matterhorn, the Mönch and the Dufourspitze … largest glacier in Europe outside the polar regions" → gathers the snowfields of the Bernese Alps at Konkordiaplatz, the largest glacier in the Alps; thickness placed at Konkordiaplatz. https://en.wikipedia.org/wiki/Aletsch_Glacier · https://en.wikipedia.org/wiki/Konkordiaplatz
- **Sigiriya** — "200-metre" against "180-metre" → 200. https://en.wikivoyage.org/wiki/Sigiriya

## Review queue — not confirmed, not changed

Each of these is still in the dataset as it was. Verify or cut.

- **Valley of the Moon (Namibia)** — the whole entry. The name and the German native name point to the Moon Landscape in the Swakop valley near Swakopmund, the story describes boulders from the Brandberg (about 170 km away), and the pin (21.951° S, 15.061° E) is at neither. No source was found for "moonstones", iron cores, or boulders that "melt", nor for a coordinate to move the pin to.
- **Wadi Rum** — "NASA used to rehearse for Mars"; "black basalt"; "over 20,000 inscriptions".
- **Blue Hole, Dahab** — "the 1960s 'Blue Hole' expedition led by Jacques Cousteau" (his well-known Blue Hole expedition was in Belize, 1971); "30 metres across"; the tunnel "opens into a vast cavern" (sources describe a 26-metre tunnel, the Arch, at 52–56 m leading to open sea).
- **Hoh Rainforest** — "3,000-year-old Sitka spruce"; "Mistlands" as a name for the forest; "one of the coldest freshwater systems on the US West Coast"; "May the mistiest" in the best time to visit.
- **Siwa** — "before his Egyptian campaign" (Alexander was already in Egypt in 331 BC); "reached via Dakhla" (Dakhla is 540 km away); the salt trade.
- **Yasuní** — "over 6,000 species of butterflies"; "Dry season (Dec–May)". (Sources found: 596 bird species, 670 tree species in one hectare.)
- **Avenue of the Baobabs** — "up to 120,000 litres of water".
- **Vatnajökull** — "the largest glacier in Europe by volume" (sources agree on largest, mostly by area); "up to 9,000 years old at its core".
- **Angkor Wat** — the "never fully looted" theory; "600 metres of carved narrative".
- **Rapa Nui** — "over 20 metres tall and weighs around 70 tonnes"; "up to 15 kilometres".
- **Petra** — "hidden for over 1,000 years", "abandonment in the 6th century", "30,000 people".
- **Tikal** — "perhaps 90,000 people"; the ball-game "stadium that could hold thousands" and the sacrifices.
- **Shibuya** — "eight directions"; "no one looks at their phone"; the screen "running since 1978"; "the busiest pedestrian crossing on Earth".
- **Thimphu** — Gross National Happiness "replaced GDP … in the 1970s".
- **Potosí** — "100–200 years of structural stability left".
- **Zhangjiajie** — "nearly 3,000 pillars"; "world's tallest glass-floor elevators"; "pillar karst" (the rock is quartzite sandstone, not karst); nearest city "≈ 50 km" (about 25 km straight-line).
- **Kilimanjaro** — "its glaciers are a UNESCO World Heritage Site" (the national park is).
- **Milford Sound** — "over 5 km long"; rain adding "several metres of depth"; "the single most-visited natural site".
- **Lofoten** — "mild enough to hold reindeer".
- **Sossusvlei** — tagline "The tallest dunes on Earth" (the story says "some of the tallest"); "about 900 years ago".
- **Atacama** — "some weather stations have never recorded rain"; NASA "build Mars-landing hardware".
- **Białowieża** — "one of the largest colonies of white storks"; "among the first sites … under international protection".
- **Kakadu** — "65,000 years" for the rock art, wetlands and billabongs together; "one of the wettest … landscapes".
- **Aletsch** — "measured since 1893".
- **Istanbul** — "The only city … on two continents" (the story says "the only major city"; neither holds).
- **Salar de Uyuni** — nearest city "Sucre or La Paz" (Uyuni town is about 120 km from the pin).
- **Perito Moreno** — "60 metres high above the waterline", "up to 200 metres thick", the 5 km width; El Calafate is about 78 km by road in most guides (the value given is straight-line).
- **Fez** — "9,000 streets" (one source says 9,400 alleys); "the oldest continuously operating university in the world" is contested by historians of the university.
- **Pamukkale**, **Erg Chebbi**, **Borobudur** — not checked at all: their figures (190 BC, 35°C; 40 km and 150 m, the 0.1–0.5 mm grain size; 2,600 panels, 72 stupas, 504 statues) are as written.
