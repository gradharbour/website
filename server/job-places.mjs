// Where a job is and how it is done, as the job search under Operations > Jobs found filters it (docs/SCRAPE-STUDIO.md, "The job search"). Pure: no database.
//   jpLands(place, way)                    the countries a place names, as codes: "IE", "GB IE". "EU" and "WW": anywhere in Europe or in the world, never for a job
//                                          in an office. '' when it does not say ("Remote", "Head office")
//   jpWay({ mode, type, place, title, text }) 'remote', 'hybrid' or 'office', and '' when neither the job system nor the advert says it
//   jpTerms(type, title)                   the kind of contract, as codes in one order: "full perm", "part contract", "intern"
// A place is free text of thousands of employers. What names a country counts before a state, a state before a code, and a code before a town: "Dublin, Ohio",
// "Newbridge, Edinburgh, United Kingdom" and "Perth, WA" are not in Ireland, Ireland and the USA.

const JP_IRISH = 'dublin|cork|galway|limerick|waterford|kilkenny|sligo|athlone|letterkenny|dundalk|drogheda|kildare|wicklow|meath|louth|wexford|carlow|laois|offaly|westmeath|longford|roscommon|mayo|donegal|leitrim|cavan|monaghan|clare|tipperary|kerry'
  + '|tralee|killarney|ennis|shannon|naas|maynooth|leixlip|celbridge|newbridge|bray|greystones|navan|ashbourne|swords|tullamore|portlaoise|mullingar|clonmel|castlebar|ballina|westport|tuam|cobh|mallow|ringaskiddy|little island'
  + '|carrigtwohill|midleton|bandon|thurles|nenagh|enniscorthy|new ross|arklow|gorey|balbriggan|skerries|malahide';
const JP_DUBLIN = 'dublin|sandyford|dun laoghaire|dún laoghaire|swords|blanchardstown|tallaght|ballsbridge|cherrywood|leopardstown|citywest|clondalkin|sandymount|ringsend|smithfield|docklands|grand canal|ifsc|ballymount|damastown|ballycoolin'
  + '|santry|dundrum|stillorgan|blackrock|clonskeagh|finglas|parkwest|park west|malahide|balbriggan|skerries|lucan';
// Every country by its names and its code of three letters. Read once, when the first place is looked at.
const JP_NAMES = 'IE Ireland,Republic of Ireland,Eire,IRL|GB United Kingdom,UK,U K,Great Britain,Britain,England,Scotland,Wales,Northern Ireland,GBR|US United States,United States of America,U S,U S A,USA|CA Canada|AU Australia,AUS|NZ New Zealand,NZL|DE Germany,Deutschland,DEU|FR France,FRA'
  + '|ES Spain,Espana,ESP|PT Portugal,PRT|IT Italy,Italia,ITA|NL Netherlands,The Netherlands,Holland,Nederland,NLD|BE Belgium,Belgie,Belgique|LU Luxembourg,LUX|CH Switzerland,Schweiz,Suisse,CHE|AT Austria,Osterreich|LI Liechtenstein|DK Denmark,Danmark,DNK|SE Sweden,Sverige,SWE|NO Norway,Norge,NOR'
  + '|FI Finland,Suomi|IS Iceland,ISL|EE Estonia|LV Latvia,LVA|LT Lithuania,LTU|PL Poland,Polska|CZ Czechia,Czech Republic,CZE|SK Slovakia,SVK|HU Hungary,HUN|RO Romania,ROU|BG Bulgaria,BGR|GR Greece,Hellas,GRC|CY Cyprus,CYP|MT Malta,MLT|HR Croatia,Hrvatska,HRV|SI Slovenia,SVN|RS Serbia,Srbija,SRB'
  + '|BA Bosnia and Herzegovina,Bosnia & Herzegovina,Bosnia,BIH|ME Montenegro,MNE|MK North Macedonia,Macedonia,MKD|AL Albania|XK Kosovo|MD Moldova,MDA|UA Ukraine,UKR|BY Belarus|RU Russia,Russian Federation,RUS|TR Turkey,Turkiye,TUR|GE Georgia,Tbilisi,T bilisi|AM Armenia|AZ Azerbaijan|MC Monaco|AD Andorra|SM San Marino'
  + '|VA Vatican City|GI Gibraltar|JE Jersey|GG Guernsey|IM Isle of Man|FO Faroe Islands|GL Greenland|IL Israel,ISR|PS Palestine|JO Jordan|LB Lebanon|SY Syria|IQ Iraq|IR Iran|KW Kuwait|SA Saudi Arabia,KSA|BH Bahrain|QA Qatar,QAT|AE United Arab Emirates,UAE,U A E|OM Oman|YE Yemen|EG Egypt,EGY|MA Morocco|DZ Algeria|TN Tunisia'
  + '|LY Libya|SD Sudan|ET Ethiopia|KE Kenya|UG Uganda|TZ Tanzania|RW Rwanda|NG Nigeria|GH Ghana|CI Ivory Coast,Cote d Ivoire|SN Senegal|CM Cameroon|CD Democratic Republic of the Congo|CG Congo|AO Angola|ZM Zambia|ZW Zimbabwe|MZ Mozambique|MG Madagascar|MU Mauritius|BW Botswana|NA Namibia|ZA South Africa,ZAF|BJ Benin|TG Togo'
  + '|ML Mali|BF Burkina Faso|NE Niger|SL Sierra Leone|LR Liberia|GM Gambia|MW Malawi|SO Somalia|SC Seychelles|IN India,IND|PK Pakistan|BD Bangladesh|LK Sri Lanka|NP Nepal|BT Bhutan|MV Maldives|AF Afghanistan|KZ Kazakhstan|UZ Uzbekistan|KG Kyrgyzstan|TJ Tajikistan|TM Turkmenistan|MN Mongolia|CN China,CHN|HK Hong Kong,HKG'
  + '|MO Macau,Macao|TW Taiwan,TWN|JP Japan,JPN|KR South Korea,Korea,Republic of Korea,KOR|SG Singapore,SGP|MY Malaysia,MYS|ID Indonesia,IDN|TH Thailand,THA|VN Vietnam,Viet Nam,VNM|PH Philippines,The Philippines,PHL|KH Cambodia|LA Laos|MM Myanmar,Burma|BN Brunei|TL Timor Leste|PG Papua New Guinea|FJ Fiji'
  + '|MX Mexico,MEX|GT Guatemala|BZ Belize|HN Honduras|SV El Salvador|NI Nicaragua|CR Costa Rica|PA Panama|CU Cuba|DO Dominican Republic|HT Haiti|JM Jamaica|TT Trinidad and Tobago,Trinidad & Tobago|BB Barbados|BS Bahamas,The Bahamas|PR Puerto Rico|BM Bermuda|KY Cayman Islands|CO Colombia|VE Venezuela|EC Ecuador|PE Peru|BO Bolivia'
  + '|BR Brazil,Brasil,BRA|PY Paraguay|UY Uruguay|AR Argentina|CL Chile|GY Guyana|SR Suriname';
// Words that stand for several countries.
const JP_GROUPS = 'GB IE UKI,UK&I,UK I|DE AT CH DACH,D A CH|BE NL LU Benelux|SE NO DK FI Nordics,Nordic,Scandinavia|EE LV LT Baltics,Baltic States|ES PT Iberia|AU NZ ANZ|US CA North America';
// States and regions. They count before a code and before a town.
const JP_STATES = 'US Alabama,Alaska,Arizona,Arkansas,California,Colorado,Connecticut,Delaware,Florida,Hawaii,Idaho,Illinois,Indiana,Iowa,Kansas,Kentucky,Louisiana,Maine,Maryland,Massachusetts,Michigan,Minnesota,Mississippi,Missouri,Montana,Nebraska,Nevada,New Hampshire,New Jersey,New Mexico,New York,'
  + 'North Carolina,North Dakota,Ohio,Oklahoma,Oregon,Pennsylvania,Rhode Island,South Carolina,South Dakota,Tennessee,Texas,Utah,Vermont,Virginia,Washington,Washington State,West Virginia,Wisconsin,Wyoming,District of Columbia,D C,Bay Area,Silicon Valley,West Coast,East Coast,New England,Midwest'
  + '|CA Ontario,Quebec,British Columbia,Alberta,Manitoba,Saskatchewan,Nova Scotia,New Brunswick,Newfoundland,Prince Edward Island|AU New South Wales,Queensland,Tasmania,Australian Capital Territory|DE Bavaria,Bayern,Hessen,Hesse,Saxony,Sachsen,Nordrhein Westfalen,North Rhine Westphalia,Baden Wurttemberg,Brandenburg,Niedersachsen,Lower Saxony'
  + '|IN Karnataka,Maharashtra,Tamil Nadu,Telangana,Haryana,Uttar Pradesh,Kerala,Gujarat,West Bengal,Andhra Pradesh,Punjab,Rajasthan|FR Ile de France,Occitanie,Provence,Normandy|IT Lombardy,Lombardia,Lazio,Emilia Romagna,Tuscany,Piedmont,Veneto,Sicily|ES Catalonia,Cataluna,Andalusia,Andalucia,Community of Madrid,Balearic Islands,Canary Islands'
  + '|NL Noord Holland,North Holland,Zuid Holland,South Holland,Noord Brabant,North Brabant,Gelderland,Limburg|BE Flanders,Vlaanderen,Wallonia,Flemish Region|GB County Antrim,Co Antrim,County Down,Co Down,County Armagh,Co Armagh,County Tyrone,Co Tyrone,County Fermanagh,Co Fermanagh,County Londonderry,County Derry,Co Derry,Co Londonderry';
// Counties of England and Scotland. They count before a town ("Longford, Gloucestershire") and after a code ("Norfolk, VA").
const JP_COUNTIES = 'GB Tyne and Wear,West Midlands,East Midlands,Yorkshire,North Yorkshire,South Yorkshire,West Yorkshire,Lancashire,Greater Manchester,Merseyside,Cheshire,Derbyshire,Nottinghamshire,Leicestershire,Lincolnshire'
  + ',Northamptonshire,Warwickshire,Worcestershire,Gloucestershire,Oxfordshire,Buckinghamshire,Berkshire,Bedfordshire,Hertfordshire,Cambridgeshire,Norfolk,Suffolk,Essex,Kent,East Sussex,West Sussex,Sussex,Surrey'
  + ',Hampshire,Wiltshire,Dorset,Somerset,Devon,Cornwall,Cumbria,County Durham,Northumberland,Shropshire,Staffordshire,Aberdeenshire,Lanarkshire,Ayrshire,Fife';
// Towns as adverts name them alone. One that several countries have stands with the one it nearly always means.
const JP_TOWNS = 'GB London,Greater London,Birmingham,Manchester,Leeds,Bristol,Edinburgh,Glasgow,Liverpool,Cambridge,Oxford,Cardiff,Sheffield,Nottingham,Reading,Brighton,Newcastle,Newcastle upon Tyne,Milton Keynes,Belfast,Derry,Londonderry,Lisburn,Newry,Craigavon,Coleraine,Bangor,Omagh,Enniskillen,Ballymena,Newtownabbey,'
  + 'Aberdeen,Dundee,Inverness,Stirling,Perth and Kinross,Livingston,Swansea,Newport,Wrexham,Leicester,Coventry,Wolverhampton,Derby,Stoke on Trent,Southampton,Portsmouth,Plymouth,Exeter,Bath,Bournemouth,Swindon,Gloucester,Cheltenham,York,Hull,Bradford,Huddersfield,Doncaster,Middlesbrough,Sunderland,Durham,Preston,Blackpool,Bolton,'
  + 'Stockport,Warrington,Chester,Crewe,Peterborough,Norwich,Ipswich,Colchester,Chelmsford,Southend,Luton,Watford,Slough,Maidenhead,Windsor,Guildford,Woking,Crawley,Basingstoke,Farnborough,Croydon,Uxbridge,Northampton,Telford,Harrogate,Wakefield,Barnsley,Rotherham,Salford,Bracknell,Staines,Bedford,Lincoln,Hereford,Worcester,Stafford,Carlisle,Lancaster,Bury,Oldham,Wigan,Solihull,Dudley,Walsall,Grimsby,Darlington,Gateshead,Dartford,Maidstone,Canterbury,Eastbourne,Winchester,Salisbury,Taunton,Truro,Poole,Hemel Hempstead,St Albans,Stevenage,Letchworth'
  + '|US New York City,NYC,San Francisco,SF,South San Francisco,Los Angeles,Chicago,Boston,Seattle,Austin,Denver,Atlanta,Dallas,Houston,Miami,Philadelphia,Phoenix,San Diego,San Jose,Portland,Minneapolis,Detroit,Charlotte,Raleigh,Nashville,Salt Lake City,Palo Alto,Mountain View,Menlo Park,Sunnyvale,Santa Clara,'
  + 'Redwood City,San Mateo,Oakland,Berkeley,Santa Monica,Irvine,Sacramento,Pittsburgh,Cleveland,Columbus,Cincinnati,Indianapolis,Milwaukee,Kansas City,St Louis,Saint Louis,New Orleans,Tampa,Orlando,Jacksonville,Fort Worth,Fort Lauderdale,San Antonio,Las Vegas,Baltimore,Arlington,McLean,Reston,Tysons,Bethesda,Princeton,Jersey City,'
  + 'Brooklyn,Manhattan,Boulder,Ann Arbor,Scottsdale,Tempe,Plano,Bellevue,Redmond,Honolulu,Anchorage,Richmond,Omaha,Boise,Tucson,Albuquerque,Louisville,Memphis,Buffalo,Rochester,Hartford,Providence,Stamford,Lehi,Provo,Alpharetta,Burlingame,Foster City,Pleasanton,Cupertino|CA Toronto,Vancouver,Montreal,Ottawa,Calgary,Edmonton,'
  + 'Winnipeg,Halifax,Waterloo,Kitchener,Mississauga,Quebec City,Hamilton,Markham,Burnaby,Saskatoon,Regina,St John s|AU Sydney,Melbourne,Brisbane,Perth,Adelaide,Canberra,Gold Coast,Hobart|NZ Auckland,Wellington,Christchurch,Dunedin|DE Berlin,Munich,Munchen,Muenchen,Hamburg,Frankfurt,Frankfurt am Main,Cologne,Koln,Koeln,Stuttgart,'
  + 'Dusseldorf,Duesseldorf,Dortmund,Essen,Leipzig,Dresden,Hannover,Hanover,Nuremberg,Nurnberg,Bremen,Bonn,Karlsruhe,Mannheim,Augsburg,Aachen,Heidelberg,Potsdam,Darmstadt,Walldorf,Wiesbaden,Mainz,Kiel,Munster,Ulm,Freiburg,Regensburg,Ingolstadt,Wurzburg,Erlangen,Erfurt,Jena,Kassel,Bielefeld,Paderborn,Bochum,Duisburg,Wuppertal,Tubingen,Chemnitz,Halle,Magdeburg,Baden Baden|FR Paris,Lyon,Marseille,Toulouse,Nice,Nantes,Lille,Bordeaux,Montpellier,Strasbourg,Rennes,Grenoble,Sophia Antipolis,'
  + 'Aix en Provence,Annecy,Angers,Dijon,Reims,Rouen,Nancy,Metz,Tours,Orleans,Caen,Brest,Avignon,Clermont Ferrand,Toulon,Nimes,Cannes,La Defense|ES Madrid,Barcelona,Valencia,Malaga,Seville,Sevilla,Bilbao,Zaragoza,Alicante,Palma,Palma de Mallorca,Murcia,Granada,San Sebastian,Vigo|PT Lisbon,Lisboa,Porto,Oporto,Braga,Coimbra,Aveiro,Faro,Sines|IT Milan,Milano,Rome,Roma,Turin,Torino,Bologna,Florence,Firenze,'
  + 'Naples,Napoli,Venice,Venezia,Verona,Genoa,Genova,Padua,Padova,Vicenza,Modena,Parma,Bergamo,Brescia,Bolzano,Trento,Trieste,Perugia,Palermo,Catania,Bari|NL Amsterdam,Rotterdam,Utrecht,Eindhoven,The Hague,Den Haag,Delft,Leiden,Groningen,Haarlem,Schiphol,Hoofddorp,Amersfoort,Breda,Tilburg,Nijmegen,Arnhem,Maastricht,Almere,Den Bosch,s Hertogenbosch|BE Brussels,Bruxelles,Brussel,Antwerp,Antwerpen,Ghent,Gent,'
  + 'Leuven,Bruges,Liege,Mechelen,Namur,Mons,Zaventem,Diegem|CH Zurich,Zuerich,Geneva,Geneve,Basel,Bern,Lausanne,Zug,Lugano,Lucerne,Winterthur|AT Vienna,Wien,Graz,Linz,Salzburg,Innsbruck,Villach|DK Copenhagen,Kobenhavn,Aarhus,Odense,Aalborg|SE Stockholm,Gothenburg,Goteborg,Malmo,Uppsala,Lund,Linkoping|NO Oslo,Bergen,Trondheim,Stavanger,Kristiansand|FI Helsinki,'
  + 'Espoo,Tampere,Turku,Oulu,Vaasa|IS Reykjavik|EE Tallinn,Tartu|LV Riga|LT Vilnius,Kaunas,Klaipeda|PL Warsaw,Warszawa,Krakow,Cracow,Wroclaw,Gdansk,Gdynia,Poznan,Katowice,Lodz,Lublin,Rzeszow,Szczecin|CZ Prague,Praha,Brno,Ostrava,Olomouc|SK Bratislava,Kosice|HU Budapest,Debrecen,Szeged|RO Bucharest,Bucuresti,Cluj,Cluj Napoca,Timisoara,Iasi,Brasov,Sibiu,'
  + 'Oradea|BG Sofia,Plovdiv,Varna|GR Athens,Thessaloniki,Patras,Heraklion|CY Nicosia,Limassol,Larnaca|MT Valletta,Sliema,St Julian s,Birkirkara|HR Zagreb,Split,Rijeka,Osijek|SI Ljubljana,Maribor|RS Belgrade,Beograd,Novi Sad,Nis|BA Sarajevo,Banja Luka,Mostar|ME Podgorica|MK Skopje|AL Tirana|XK Pristina|MD Chisinau|UA Kyiv,Kiev,Lviv,Kharkiv,Odesa,Odessa,'
  + 'Dnipro,Ternopil,Vinnytsia,Zakarpattia,Uzhhorod|BY Minsk|RU Moscow,Saint Petersburg|TR Istanbul,Ankara,Izmir,Antalya,Bursa|GE Batumi|AM Yerevan|AZ Baku|IL Tel Aviv,Tel Aviv Yafo,Jerusalem,Haifa,Herzliya,Raanana,Petah Tikva,Ramat Gan,Netanya,Beer Sheva|JO Amman|LB Beirut|IQ Baghdad|KW Kuwait City|SA Riyadh,Jeddah,Dammam,Khobar|BH Manama|QA Doha|AE Dubai,'
  + 'Abu Dhabi,Sharjah|OM Muscat|EG Cairo,Alexandria,Giza|MA Casablanca,Rabat,Marrakech,Tangier,Agadir,Fes|DZ Algiers,Oran,Constantine,Annaba|TN Tunis,Sousse,Sfax|ET Addis Ababa|KE Nairobi,Mombasa|UG Kampala|TZ Dar es Salaam|RW Kigali|NG Lagos,Abuja|GH Accra,Kumasi|CI Abidjan|SN Dakar|ZA Johannesburg,Cape Town,Pretoria,Durban,Sandton,Stellenbosch|MU Port Louis'
  + '|IN Bengaluru,Bangalore,Mumbai,Delhi,New Delhi,Delhi NCR,Hyderabad,Pune,Chennai,Gurgaon,Gurugram,Noida,Kolkata,Ahmedabad,Jaipur,Kochi,Coimbatore,Indore,Chandigarh,Mohali|PK Karachi,Lahore,Islamabad|BD Dhaka|LK Colombo|NP Kathmandu|KZ Almaty,Astana|UZ Tashkent|CN Beijing,Shanghai,Shenzhen,Guangzhou,Hangzhou,Chengdu,Suzhou,Dongguan,Foshan,Nanjing,Wuhan|TW Taipei,Hsinchu,'
  + 'Taichung,Kaohsiung|JP Tokyo,Osaka,Kyoto,Fukuoka,Nagoya,Yokohama|KR Seoul,Busan,Pangyo|MY Kuala Lumpur,Penang,Cyberjaya,Petaling Jaya,Johor Bahru|ID Jakarta,Bandung,Bali,Surabaya|TH Bangkok,Chiang Mai,Phuket|VN Hanoi,Ho Chi Minh City,Ho Chi Minh,Saigon,Da Nang|PH Manila,Metro Manila,Makati,Taguig,Cebu,Cebu City,Quezon City,Pasig|KH Phnom Penh'
  + '|MX Mexico City,Ciudad de Mexico,CDMX,Guadalajara,Monterrey,Tijuana,Queretaro,Merida|GT Guatemala City|CR San Jose Costa Rica,Heredia|PA Panama City|DO Santo Domingo|CO Bogota,Medellin,Cali,Barranquilla|VE Caracas|EC Quito,Guayaquil|PE Lima|BO La Paz|BR Sao Paulo,Rio de Janeiro,Belo Horizonte,Curitiba,Porto Alegre,Brasilia,Florianopolis,Recife,'
  + 'Campinas|PY Asuncion|UY Montevideo|AR Buenos Aires,Cordoba,Rosario,Mendoza|CL Santiago,Santiago de Chile';
// Two capitals behind a comma, in brackets or beside a dash. The states of the USA, Canada and Australia, and which country else has the same two letters.
const JP_US_CODES = new Set('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(' '));
const JP_MORE_CODES = { ON: 'CA', BC: 'CA', AB: 'CA', QC: 'CA', MB: 'CA', NS: 'CA', NB: 'CA', NSW: 'AU', VIC: 'AU', QLD: 'AU', ACT: 'AU', TAS: 'AU', WA: 'AU', SA: 'AU', UK: 'GB', EL: 'GR' };
const JP_CODE = /(?:^|[,(/]\s*|\s[-–—]\s*)([A-Z]{2,3})(?=\s*(?:$|[),/]|\d|\s[-–—]\s))|^([A-Z]{2})-(?=\p{Lu})/gu;
const JP_NO_CODE = /^(?:IN|ON|AT|CO|NO|SO|TO)-/; // "IN-Office", "ON-Site", "CO-DUBLIN"
const JP_FOLD = { ł: 'l', ø: 'o', đ: 'd', ß: 'ss', æ: 'ae', œ: 'oe', ı: 'i' };
const JP_VERSION = 1; // one more when a rule here changes: the jobs that are here already are worked out again (srRework, studio-run.mjs)
const jpWords = (text) => jfWords(String(text || '').replace(/[łøđßæœı]/gi, (one) => JP_FOLD[one.toLowerCase()])).trim();

let jpMap = null, jpLongest = 1;
const jpCodes = new Set(); // every country we know, by its two letters
// Towns nobody means another one with in Europe: "Amsterdam / Dublin, Netherlands" names both, "Newbridge, United Kingdom" is not in Ireland.
const JP_BIG = new Set('dublin london paris berlin munich amsterdam madrid barcelona lisbon milan stockholm copenhagen oslo helsinki warsaw prague vienna zurich brussels budapest athens bucharest belgrade'.split(' '));
const JP_OVERSEAS = new Set(['US', 'CA', 'AU', 'NZ', 'ZA']);
function jpRead() {
  jpMap = new Map();
  const add = (list, level, one = 1) => { for (const line of list.split('|')) {
    const parts = line.split(' '), codes = parts.slice(0, one || parts.findIndex((part) => !/^[A-Z]{2}$/.test(part)));
    for (const name of parts.slice(codes.length).join(' ').split(',')) {
      const words = jpWords(name);
      if (!jpMap.has(words)) jpMap.set(words, { level, codes });
      jpLongest = Math.max(jpLongest, words.split(' ').length);
    }
    if (!level) for (const code of codes) jpCodes.add(code);
  } };
  add(JP_NAMES, 0);
  add(JP_GROUPS, 0, 0);
  add(JP_STATES, 1);
  add('IE Leinster,Munster,Connacht,Connaught', 0); // before the town of the same name: some adverts put them in the United Kingdom
  add(`IE ${JP_IRISH.replace(/\|/g, ',')},${JP_DUBLIN.replace(/\|/g, ',')}`, 4);
  add(JP_COUNTIES, 3);
  add(JP_TOWNS, 4);
  jpMap.set('us', { level: 0, codes: [], us: true }); // only in capitals: "about us" is no country
  jpMap.set('georgia', { level: 0, codes: [], georgia: true });
  for (const name of ['latin america', 'south america', 'central america', 'the americas', 'americas']) jpMap.set(name, { level: 9, codes: [] });
}

// What one place of a list says, "Dublin 2, Ireland" or "Austin, TX": the countries it names, those of its states, of its codes, of its counties and of its towns.
function jpFind(part) {
  const words = jpWords(part).split(' '), found = [[], [], [], [], []], put = (level, codes) => { for (const code of codes) if (!found[level].includes(code)) found[level].push(code); };
  const big = [];
  let georgia = -1;
  for (let at = 0; at < words.length;) {
    let hit = null, n = Math.min(jpLongest, words.length - at);
    for (; n > 0; n--) if ((hit = jpMap.get(n === 1 ? words[at] : words.slice(at, at + n).join(' ')))) break;
    if (hit?.us ? /\bUS\b/.test(part) : hit?.level < 9) put(hit.level, hit.us ? ['US'] : hit.codes);
    if (hit && JP_BIG.has(words[at])) big.push(...hit.codes);
    if (hit?.georgia) georgia = at;
    at += hit ? n : 1;
  }
  // Georgia is a state when another town or the USA stands before it ("Atlanta, Georgia"), and a country alone.
  if (georgia >= 0) put(georgia > 0 && /[,(-]\s*Georgia/i.test(part) && !/\b(?:remote|t'?bilisi|batumi)\b/i.test(part) || found[0].includes('US') || /georgia,? (?:US|USA|United States)\b/i.test(part) ? 1 : 0, [found[0].includes('US') || georgia > 0 && !/\b(?:remote|t'?bilisi|batumi)\b/i.test(part) ? 'US' : 'GE']);
  if (big.length && found[0].length && !found[0].some((code) => JP_OVERSEAS.has(code))) put(0, big);
  const near = [...found[3], ...found[4]], doubt = [];
  for (const [, listed, first] of part.matchAll(JP_CODE)) {
    const code = listed || first;
    if (first && JP_NO_CODE.test(part)) continue;
    const may = [...new Set([JP_US_CODES.has(code) ? 'US' : '', JP_MORE_CODES[code] || '', jpCodes.has(code) ? code : ''].filter(Boolean))];
    if (may.length === 1) put(2, may); else if (may.length) doubt.push(may);
  }
  // Letters of two countries: the one a town or another code beside it says, else the state of the USA.
  for (const may of doubt) put(2, [may.find((one) => near.includes(one) || found[2].includes(one)) || may[0]]);
  return found;
}
const jpOne = (part) => { if (!jpMap) jpRead(); return jpFind(part).find((codes) => codes.length) || []; }; // the countries it is in
const JP_EUROPE = '(?:europe(?:an (?:union|economic area))?|emea|eu|eea)', JP_WORLD = /\b(?:world\s?-?wide|anywhere|everywhere|global(?:ly)?)\b/i;
// Europe beside the word remote, or alone: "Remote - EMEA, Ireland". In "Europe, Estonia, Tallinn" it only says where Estonia is.
const JP_ALL_EUROPE = new RegExp(`\\b(?:remote(?:ly)?|home|anywhere)\\b\\W{0,4}(?:(?:in|within|across|from)\\s+)?(?:the\\s+)?${JP_EUROPE}\\b|\\b${JP_EUROPE}\\b\\W{0,4}(?:remote|home|only)\\b`, 'i');
const JP_CUT = /[/;|•·\n]|(?<!,\s*)\bor\b/i; // one place from the next, and "Bend, OR" is one
const JP_IN_EUROPE = new RegExp(`\\b${JP_EUROPE}\\b`, 'i');
const JP_EUROPE_TOO = new RegExp(`(?:^|,)\\s*${JP_EUROPE}\\s*(?:,|$)`, 'i'); // "New York, Toronto, EMEA"
function jpLands(place, way = '') {
  const lands = new Set();
  for (const part of String(place || '').slice(0, 1000).split(JP_CUT)) {
    if (!part.trim()) continue;
    const found = jpOne(part);
    for (const code of found) lands.add(code);
    if (['office', 'hybrid'].includes(way) && !/\bremote\b/i.test(part)) continue;
    if (JP_ALL_EUROPE.test(part) || (!found.length && JP_IN_EUROPE.test(part)) || (found.length > 1 && JP_EUROPE_TOO.test(part))) lands.add('EU');
    else if (!found.length && JP_WORLD.test(part)) lands.add('WW');
  }
  return [...lands].sort().join(' ');
}
// "Germany" and "DE": 'DE'. '' for a town, for Europe and for a part of a country.
function jpLandOf(name) {
  if (!jpMap) jpRead();
  if (jpCodes.has(String(name || '').trim())) return String(name).trim();
  const words = jpWords(name), hit = jpMap.get(words);
  return hit?.us ? 'US' : hit?.georgia ? 'GE' : hit && !hit.level && hit.codes.length === 1 && !/^(?:england|scotland|wales|northern ireland|leinster|munster|conna(?:cht|ught)|tbilisi)$/.test(words) ? hit.codes[0] : '';
}
const jpNameOf = (code) => (new RegExp(`(?:^|\\|)${code} ([^,|]+)`).exec(JP_NAMES)?.[1] ?? '');

// ---------- Does a place fit what somebody typed? ----------
// ssFits(place, ['Ireland', 'Remote in Europe']): true, false, or null when the place does not say where ("Remote", "2 Locations").
// Words that say how, not where, or the whole world: alone they leave the place unknown.
const SP_VAGUE = /\b(?:remote(?:ly)?|distributed|hybrid|on-?\s?site|office|in|or|and|the|fully|home|based|work(?:ing)?|from|wfh|tele(?:work(?:ing)?|commut(?:e|ing))|flexible|multiple|various|several|any|only|within|locations?|cities|countries|anywhere|everywhere|global(?:ly)?|world(?:-?\s?wide)?|international(?:ly)?|field|tbc|tbd|n\/?a|see|description|with|travel|time\s?zones?|hours?|hrs?|utc|gmt|\d+)\b|[\W_]+/gi;
const spVague = (place) => !String(place || '').replace(SP_VAGUE, '');
const SP_EUROPE = '(?:\\b(?:western|northern|north[- ]west(?:ern)?) )?\\beurope(?:an (?:union|economic area))?\\b|\\beu\\b|\\bemea\\b|\\beea\\b|\\bces?t\\b';
// Whole areas that are not in Europe: "USA, Europe" is a list of two, "Germany, Europe" is one place.
const SP_ABROAD = /^(?:usa?|u\.s\.a?\.?|united states(?: of america)?|canada|(?:north|south|latin|central) america|(?:the )?americas|latam|apac|asia(?:[- ]pacific)?|africa|mena|middle east|australia|oceania|israel|india)$/i;
// Does this text name Europe as a whole, alone or beside other areas ("EMEA only", "Europe, USA")?
const spWide = (part) => part.split(/&|\+|\band\b/i).some((one) => {
  const bits = one.split(',').map((bit) => bit.replace(SP_VAGUE, ' ').trim()).filter(Boolean), whole = bits.map((bit) => !bit.replace(new RegExp(SP_EUROPE, 'gi'), '').trim());
  return whole.some(Boolean) && (whole[0] || bits.every((bit, i) => whole[i] || SP_ABROAD.test(bit)));
});
const spWords = (words) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${words})(?![\\p{L}\\p{N}_])`, 'iu');
const SP_AREAS = { dublin: spWords(JP_DUBLIN), cork: spWords('cork|cobh|mallow|ringaskiddy|little island|carrigtwohill|midleton|bandon'), 'northern ireland': spWords('northern ireland|belfast|derry|londonderry|lisburn|newry|antrim|armagh|craigavon|coleraine|bangor|omagh|enniskillen'),
  'remote in europe': new RegExp(SP_EUROPE, 'i') };
const SP_SAME = { 'remote europe': 'remote in europe', 'remote emea': 'remote in europe', emea: 'remote in europe', europe: 'remote in europe', any: 'anywhere', worldwide: 'anywhere', everywhere: 'anywhere' };
const spKey = (word) => { const key = String(word || '').toLowerCase().split(/\s+/).filter(Boolean).join(' '); return SP_SAME[key] || key; };
const spQuote = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const spCache = new Map();
const spWord = (text, word) => { let pattern = spCache.get(word); if (!pattern) { if (spCache.size > 300) spCache.clear(); spCache.set(word, pattern = spWords(spQuote(word))); } return pattern.test(text); };
// Does one place ("Dublin 2, Ireland") match one wanted word? A country by all that says it is there, a town by its name when the place is not in another
// country: "Dublin, Ohio" is not Dublin. "Naas, Co. Kildare" needs the town.
function spOne(part, word) {
  const key = spKey(word), land = jpLandOf(word), here = jpOne(part);
  if (land) return here.includes(land);
  if (key === 'remote in europe') return SP_AREAS[key].test(part);
  const [town = '', ...more] = key.split(',').map((one) => one.trim().replace(/^co(?:unty\s|\.)\s*/, '')).filter(Boolean), asked = jpOne(more.length ? String(word) : town);
  return Boolean(town) && (SP_AREAS[town] ? SP_AREAS[town].test(part) : spWord(part, town)) && (!asked.length || !here.length || asked.some((code) => here.includes(code)));
}
const ssEverywhere = (want) => !want?.some((word) => String(word).trim()) || want.some((word) => spKey(word) === 'anywhere');
function ssFits(place, want = []) {
  if (ssEverywhere(want)) return true;
  const parts = String(place || '').split(JP_CUT).map((one) => one.trim()).filter((one) => one && !spVague(one));
  if (!parts.length) return null;
  if (parts.some((part) => want.some((word) => spOne(part, word)))) return true;
  // "Remote, Europe" names no country a person must be in: unknown when a country there is wanted.
  return parts.some(spWide) && !want.every((word) => JP_OVERSEAS.has(jpLandOf(word))) ? null : false;
}
// Dublin + IE: "Dublin, Ireland". A town's name alone can mean the wrong continent. "London, UK" already says it.
function ssWithCountry(place, country) {
  if (!jpMap) jpRead();
  const letters = String(country || '').toUpperCase(), code = jpCodes.has(letters) ? letters : jpLandOf(country), name = code ? jpNameOf(code) : ssOne(country), said = ssOne(place), [names, , codes] = said ? jpFind(said) : [[], [], []];
  return !name || said.toLowerCase().includes(name.toLowerCase()) || names.includes(code) || codes.includes(code) ? said : [said, name].filter(Boolean).join(', ');
}

// ---------- From home, hybrid or in an office ----------
// What the job system says counts first, then the place and the title, then the advert. The sentences were tried on the lists of employers whose system says
// it too (5,300 adverts, December 2026): each of them is right in 92 of 100 or more. "Work from home" and "work from anywhere" are not here: too often they
// are a benefit for some weeks a year.
const JP_ALONE = /(?:^|[-–—(,|/:[]\s*)(?:fully |100% )?(remote|hybrid|on-?\s?site)(?=\s*(?:$|[-–—),|/:\]]| (?:in|within|from)\b))/i; // in a title: "Engineer (Remote)", not "Remote Sensing Engineer"
const JP_DAYS = '(?:\\d|one|two|three|four)(?:\\s*(?:-|–|to|or)\\s*(?:\\d|two|three|four|five))?\\+?';
const JP_OFFICE = '(?:in[- ](?:the |our |a |an |your )?(?:[\\w.]+ ){0,3}office|in[- ]person|on[- ]?site|at (?:the|our) (?:[\\w.]+ ){0,2}(?:office|hq))';
const JP_JOB = '(?:role|position|job|opportunity)';
const JP_SAYS = {
  hybrid: [/#li-?hybrid\b/i, /\bhybrid[- ](?:work(?:ing)?|role|position|job|model|schedule|polic(?:y|ies)|arrangement|basis|set-?up|environment|team|approach|opportunity|office|format|structure|pattern)\b/i,
    new RegExp(`\\b(?:${JP_JOB}|location|working model|workplace(?: type)?|work (?:style|arrangement|mode|type|location))\\b[^.\\n]{0,40}\\bhybrid\\b`, 'i'),
    new RegExp(`\\b${JP_DAYS}\\s+days?\\b[^.\\n]{0,60}\\b${JP_OFFICE}\\b`, 'i'), new RegExp(`\\b${JP_OFFICE}\\b[^.\\n]{0,40}\\b${JP_DAYS}\\s+days?\\b[^.\\n]{0,20}\\b(?:a|per|each|every)\\s+week\\b`, 'i')],
  remote: [/#li-?remote\b/i, /\b(?:fully|100%|completely|entirely)[- ]remote\b/i, new RegExp(`\\bremote ${JP_JOB}\\b`, 'i'), new RegExp(`\\bthis (?:is|${JP_JOB})\\b[^.\\n]{0,40}\\bremote\\b`, 'i'), /\bremote[- ]first\b/i],
  office: [/#li-?(?:on-?site|inoffice)\b/i, new RegExp(`\\b(?:on-?site|in-office|office-based|in-person) ${JP_JOB}\\b`, 'i'), /\b(?:not (?:a |an |currently )?(?:fully )?remote|no remote|remote (?:work )?is not)\b/i,
    new RegExp(`\\b(?:5|five)\\s+days?\\b[^.\\n]{0,40}\\b${JP_OFFICE}\\b`, 'i')],
};
const jpSaid = (text) => { const line = jfWords(text); return / hybrid /.test(line) ? 'hybrid' : FIT_REMOTE.test(line) ? 'remote' : / (?:office|on site|onsite|in person) /.test(line) ? 'office' : ''; };
function jpWay({ mode, type, place, title, text = '' }) {
  const alone = JP_ALONE.exec(title || '')?.[1].toLowerCase(), said = jpSaid(mode) || /\b(?:remote|hybrid)\b/i.exec(type || '')?.[0].toLowerCase() || jpSaid(String(place || '').replace(/\boffice\b(?![- ]based)/gi, ' ')) || (alone ? { r: 'remote', h: 'hybrid', o: 'office' }[alone[0]] : '');
  if (said || !text) return said;
  const says = (way) => JP_SAYS[way].some((words) => words.test(text)), not = JP_SAYS.office[2].test(text), hybrid = says('hybrid'), remote = !not && says('remote');
  return hybrid !== remote ? (hybrid ? 'hybrid' : 'remote') : hybrid ? '' : says('office') ? 'office' : ''; // both: nobody can tell
}

// ---------- What kind of contract ----------
// Employers write it in a hundred ways ("Employee: Full Time", "Fulltime Permanent", "fixed_term / part time"), and some put the name of an office there.
// In a title only what cannot be a part of the job counts: "Engineer (6 Month Contract)", never "Contracts Manager" or "Internal Auditor".
const JP_TERMS = [
  ['full', /\bfull[\s-]*time\b|\bfull ?(?:or|and|&|\/) ?part\b/i, /\bfull[\s-]*time\b|\bfull ?(?:or|and|&|\/) ?part\b/i],
  ['part', /\bpart[\s-]*time\b/i, /\bpart[\s-]*time\b/i],
  ['perm', /\bpermanent\b|\bregular\b/i, /\bpermanent\b/i],
  ['contract', /\bcontract(?:or)?\b|\bfreelanc\w*|\bfixed[\s-]*term\b|\btemp(?:orary)?\b|\bcontingent\b|\blocum\b|\b(?:day|daily) ?rate\b|\bspecifi(?:ed|c) purpose\b|\binterim\b/i,
    /\bfixed[\s-]*term\b|\bftc\b|\bfreelance\b|\btemporary\b(?! works)|\blocum\b|\b(?:maternity|parental) (?:leave )?cover\b|\bmonths?[\s-]+contract\b|\bcontract(?:or)?\s*(?:$|[)\]|,–-])|[([|–-]\s*contract\b/i],
  ['intern', /\bintern(?:s|ship)?\b|\bplacement\b|\bworking student\b|\bapprentice(?:ship)?\b|\btrainee\b/i, /\bintern(?:s|ship)?\b|\bplacement\b|\bworking student\b|\bapprentice(?:ship)?\b/i],
];
function jpTerms(type, title) {
  const said = String(type || '').replace(/_/g, ' '), name = String(title || ''), found = JP_TERMS.filter(([, words, near]) => words.test(said) || near.test(name)).map(([code]) => code);
  // "Cleaner - Part Time" is part time, whatever the job system has as its standard.
  return found.filter((code) => code !== 'full' || !JP_TERMS[1][2].test(name) || JP_TERMS[0][2].test(name)).join(' ');
}
