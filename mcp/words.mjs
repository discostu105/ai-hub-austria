// Language knowledge for the search: what to ignore, which words mean the same, how places are called in English.
// All words are folded and stemmed when they are loaded, so any spelling works here.

export const STOPWORDS = `der die das den dem des ein eine einen einer eines und oder in im an am auf aus bei beim für mit nach von vom zu zum zur
über um wo wie was wann wer welche welcher welches ist sind es gibt ich man mir kann können finde finden suche suchen abfragen abrufen
prüfen zeige alle nächste nächsten nähe aktuell aktuelle aktuellen heute jetzt morgen österreich österreichische österreichischen österreichs
the a an of for in on at by to from with and or is are does do when where what which how who i me my can find get show list all near next
current currently today now tomorrow latest look lookup check query search via using use name austria austrian österreichweit
nummer nummern number numbers
api apis schnittstelle daten data dienst service services information informationen info je pro per`.split(/\s+/);

// Words that say how somebody wants the data, not what it is about. They only break ties.
export const WEAK = ['standort', 'standorte', 'location', 'locations', 'liste', 'übersicht', 'download', 'herunterladen', 'datei', 'file', 'files', 'koordinaten', 'coordinates', 'anzahl', 'tabelle', 'table',
  'karte', 'karten', 'landkarte', 'map', 'maps', 'kostenlos', 'offen', 'open', 'open data', 'vollständig', 'komplett', 'neueste', 'newest', 'csv', 'json', 'geojson', 'shapefile', 'gpkg', 'xml', 'wfs', 'wms'];

// Words for the same thing, German and English.
export const SAME = [
  ['wetter', 'weather', 'witterung', 'meteorologie', 'meteorology'],
  ['vorhersage', 'prognose', 'forecast', 'prediction', 'predictions'],
  ['temperatur', 'temperature', 'temperatures', 'temperaturen'],
  ['regen', 'regnet', 'niederschlag', 'rain', 'raining', 'precipitation'],
  ['schnee', 'snow'], ['wind', 'winds'], ['klima', 'climate'],
  ['warnung', 'warnungen', 'warning', 'warnings', 'alert', 'alerts', 'unwetterwarnung'],
  ['unwetter', 'severe', 'storm', 'sturm', 'gewitter'],
  ['lawine', 'lawinen', 'avalanche', 'avalanches'], ['erdbeben', 'earthquake', 'earthquakes', 'seismic', 'quake'],
  ['hochwasser', 'flood', 'floods', 'flooding', 'überschwemmung', 'überflutung', 'überflutungsfläche', 'überflutungsflächen', 'flood zone', 'flood zones'],
  ['gefahrenzone', 'gefahrenzonen', 'gefahrenzonenplan', 'hazard', 'hazards', 'hazard zone', 'hazard zones'], ['lärm', 'umgebungslärm', 'lärmkarte', 'lärmkarten', 'lärmbelastung', 'noise'],
  ['pegel', 'wasserstand', 'wasserstände', 'pegelstand', 'pegelstände'], ['wasser', 'water'], ['fluss', 'flüsse', 'river', 'rivers', 'donau', 'danube'],
  ['luft', 'air'], ['luftgüte', 'luftqualität', 'schadstoffe', 'pollution'], ['umwelt', 'environment', 'environmental'],
  ['pollen', 'allergie', 'allergy', 'hayfever'], ['gesundheit', 'health'], ['krankenhaus', 'spital', 'hospital', 'hospitals', 'krankenhäuser'],
  ['apotheke', 'apotheken', 'pharmacy', 'pharmacies'], ['arzt', 'ärzte', 'doctor', 'doctors'],
  ['firma', 'firmen', 'unternehmen', 'betrieb', 'betriebe', 'company', 'companies', 'business', 'businesses', 'enterprise', 'gmbh'],
  ['firmenbuch', 'handelsregister', 'unternehmensregister'], ['uid', 'umsatzsteuer', 'ust', 'mehrwertsteuer', 'vat', 'vies'],
  ['bankleitzahl', 'bankleitzahlen', 'blz', 'iban', 'bic', 'bank code'], ['bank', 'banken', 'banks', 'kreditinstitut', 'kreditinstitute'],
  ['id austria', 'handysignatur', 'bürgerkarte', 'eid', 'digital identity'], ['wiener linien', 'wienerlinien'],
  ['autobahn', 'autobahnen', 'schnellstraße', 'motorway', 'highway'], ['stau', 'staus', 'verkehrsmeldung', 'verkehrsmeldungen', 'traffic jam', 'congestion'],
  ['feiertag', 'feiertage', 'holiday', 'holidays', 'public holiday', 'public holidays'], ['schulferien', 'ferien', 'school holidays'],
  ['medikament', 'medikamente', 'arzneimittel', 'arzneispezialität', 'arzneispezialitäten', 'medicine', 'medicines', 'drug', 'drugs'],
  ['insolvenz', 'insolvenzen', 'konkurs', 'insolvency', 'bankruptcy'], ['ausschreibung', 'ausschreibungen', 'vergabe', 'auftragsvergabe', 'tender', 'tenders', 'procurement'], ['register', 'registry', 'verzeichnis', 'directory'],
  ['gewerbe', 'gewerbeberechtigung', 'gewerbeschein', 'trade', 'gewerberegister'], ['lizenz', 'licence', 'license'],
  ['jahresabschluss', 'jahresabschlüsse', 'bilanz', 'bilanzen', 'balance sheet', 'financial statements'],
  ['strom', 'elektrizität', 'electricity', 'power', 'elektrische energie'],
  ['solar', 'photovoltaik', 'pv', 'solarpotenzial', 'solarpotential', 'solarkataster', 'solardach', 'solar power', 'solar energy', 'photovoltaics', 'sonnenenergie'], ['energie', 'energy'],
  ['preis', 'preise', 'price', 'prices', 'kosten', 'cost'], ['strompreis', 'strompreise'],
  ['erzeugung', 'generation', 'produktion', 'production'], ['verbrauch', 'consumption', 'load', 'last', 'endverbrauch', 'endenergieverbrauch'],
  ['treibstoff', 'sprit', 'benzin', 'diesel', 'fuel', 'petrol', 'gasoline', 'tanken'], ['tankstelle', 'tankstellen', 'gas station', 'gas stations'],
  ['laden', 'charging', 'ladestation', 'ladesäule', 'ladesäulen', 'ladestelle', 'ladestellen', 'ladepunkt', 'charger', 'chargers'],
  ['e-mobilität', 'elektroauto', 'e-auto', 'electric car', 'electric cars', 'ev'],
  ['öffi', 'öffis', 'öpnv', 'nahverkehr', 'public transport', 'public transit', 'transit'],
  ['ubahn', 'u-bahn', 'subway', 'metro', 'underground'], ['straßenbahn', 'bim', 'tram', 'trams', 'streetcar'], ['bus', 'busse', 'buses'],
  ['zug', 'züge', 'bahn', 'eisenbahn', 'train', 'trains', 'railway', 'rail', 'zugverbindung'],
  ['fahrplan', 'fahrpläne', 'timetable', 'timetables', 'schedule', 'schedules', 'fahrplanauskunft', 'gtfs'],
  ['abfahrt', 'abfahrten', 'departure', 'departures', 'leave', 'leaves'], ['echtzeit', 'realtime', 'real-time', 'live'],
  ['haltestelle', 'haltestellen', 'station', 'stations', 'stop', 'stops'], ['störung', 'störungen', 'disruption', 'disruptions', 'outage'],
  ['verbindung', 'verbindungen', 'connection', 'connections', 'route', 'routing'], ['mobilität', 'mobility'],
  ['verkehr', 'traffic'], ['unfall', 'unfälle', 'accident', 'accidents', 'crash', 'crashes'], ['rad', 'fahrrad', 'bike', 'bicycle', 'cycling', 'radweg', 'radwege', 'radverkehr', 'radroute', 'radrouten', 'cycle path', 'cycle paths', 'bike lane', 'bike lanes'],
  ['pendler', 'pendeln', 'pendlerstrom', 'pendlerströme', 'commuter', 'commuters', 'commuting'], ['verkehrszählung', 'verkehrszählungen', 'verkehrszählstelle', 'verkehrszählstellen', 'dauerzählstelle', 'dauerzählstellen', 'traffic count', 'traffic counts'], ['parken', 'parking'],
  ['recht', 'gesetz', 'gesetze', 'law', 'laws', 'legal', 'legislation', 'statute', 'gesetzestext', 'rechtsvorschrift', 'paragraph'],
  ['judikatur', 'rechtsprechung', 'urteil', 'urteile', 'entscheidung', 'entscheidungen', 'case law', 'court', 'courts', 'gericht', 'gerichte', 'decision', 'decisions', 'ruling', 'judgment'],
  ['parlament', 'nationalrat', 'bundesrat', 'parliament', 'abgeordnete', 'abgeordneter', 'mp', 'mps'],
  ['abstimmung', 'abstimmungen', 'vote', 'votes', 'voting'], ['wahl', 'wahlen', 'election', 'elections'], ['politik', 'politics', 'political'],
  ['flächenwidmung', 'widmung', 'zoning', 'bebauungsplan', 'land use', 'flächenwidmungsplan'], ['raumordnung', 'spatial planning', 'raumplanung'],
  ['grundstück', 'grundstücke', 'parzelle', 'grundstücksgrenze', 'grundstücksgrenzen', 'parcel', 'parcels', 'plot', 'land parcel'], ['kataster', 'cadastre', 'cadastral', 'cadaster'],
  ['adresse', 'adressen', 'address', 'addresses', 'adressregister', 'geocoding', 'geocoder'], ['postleitzahl', 'postleitzahlen', 'plz', 'postal code', 'postal codes', 'postcode', 'zip'],
  ['grenze', 'grenzen', 'boundary', 'boundaries', 'border', 'borders', 'verwaltungsgrenze', 'verwaltungsgrenzen'],
  ['gemeinde', 'gemeinden', 'municipality', 'municipalities', 'municipal'], ['stadt', 'städte', 'city', 'cities'], ['bezirk', 'bezirke', 'district', 'districts'],
  ['karte', 'karten', 'landkarte', 'map', 'maps'], ['kachel', 'kacheln', 'tile', 'tiles', 'wmts', 'basemap', 'grundkarte'],
  ['geodaten', 'gis', 'geodata', 'spatial', 'geospatial'], ['orthofoto', 'orthofotos', 'luftbild', 'luftbilder', 'aerial', 'imagery', 'orthophoto', 'satellite'],
  ['höhe', 'höhenmodell', 'elevation', 'gelände', 'terrain', 'geländemodell', 'geländehöhe', 'höhenraster'], ['baum', 'bäume', 'baumkataster', 'tree', 'trees'],
  ['trinkbrunnen', 'drinking fountain', 'drinking fountains', 'trinkwasser', 'drinking water'], ['bad', 'bäder', 'badestelle', 'schwimmbad', 'swimming', 'pool', 'pools'],
  ['statistik', 'statistiken', 'statistics', 'statistical', 'stats'], ['bevölkerung', 'einwohner', 'bevölkerungszahl', 'bevölkerungszahlen', 'einwohnerzahl', 'einwohnerzahlen', 'population', 'inhabitants', 'demografie', 'demographics'],
  ['arbeitsmarkt', 'arbeitslosigkeit', 'arbeitslose', 'unemployment', 'labour market', 'labor market', 'jobs', 'employment'],
  ['wirtschaft', 'economy', 'economic'], ['zins', 'zinsen', 'zinssatz', 'zinssätze', 'interest rate', 'interest rates'], ['wechselkurs', 'wechselkurse', 'exchange rate', 'exchange rates'],
  ['inflation', 'verbraucherpreise', 'vpi', 'cpi', 'teuerung'],
  ['budget', 'haushalt', 'gemeindefinanzen', 'gemeindebudget', 'rechnungsabschluss', 'spending'], ['finanzen', 'finance', 'finances'], ['steuer', 'steuern', 'tax', 'taxes'],
  ['förderung', 'förderungen', 'grant', 'grants', 'funding', 'subsidy', 'subsidies'],
  ['schule', 'schulen', 'school', 'schools'],
  ['kindergarten', 'kindergärten', 'kinderbetreuung', 'kinderbetreuungseinrichtung', 'kinderbetreuungseinrichtungen', 'krabbelstube', 'krabbelstuben', 'kinderkrippe', 'hort', 'kindergartens', 'childcare', 'daycare', 'nursery'],
  ['immobilie', 'immobilien', 'real estate', 'property', 'properties', 'housing'], ['miete', 'mieten', 'mietpreis', 'mietpreise', 'rental price', 'rental prices'], ['wohnung', 'wohnungen', 'flat', 'flats', 'apartment', 'apartments', 'dwelling', 'dwellings'],
  ['landwirtschaft', 'agriculture', 'agricultural', 'agrar', 'farming'], ['feldstück', 'feldstücke', 'schläge', 'acker', 'äcker', 'ackerfläche', 'ackerflächen', 'felder', 'crop', 'crops', 'invekos'],
  ['toilette', 'toiletten', 'wc', 'toilet', 'toilets', 'restroom'], ['denkmal', 'denkmäler', 'denkmalschutz', 'denkmalgeschützt', 'denkmalgeschützte', 'monument', 'monuments', 'listed building', 'listed buildings'],
  ['ausländer', 'foreigner', 'foreigners'], ['staatsangehörigkeit', 'nationalität', 'nationalitäten', 'nationality', 'citizenship'],
  ['zählsprengel', 'census tract', 'census tracts'], ['rasterzelle', 'rasterzellen', 'rasterdaten', 'population grid', 'grid cell', 'grid cells'], ['universität', 'uni', 'hochschule', 'hochschulen', 'university', 'universities'], ['student', 'studierende', 'studenten', 'students'],
  ['lehrveranstaltung', 'lehrveranstaltungen', 'course', 'courses', 'lecture', 'lectures', 'kurse'], ['bildung', 'education'], ['stundenplan', 'class schedule'],
  ['forschung', 'research', 'wissenschaft', 'science', 'scientific'], ['museum', 'museen', 'museums'], ['sammlung', 'sammlungen', 'collection', 'collections'], ['kultur', 'culture', 'cultural'], ['kulturerbe', 'cultural heritage'],
  ['feuerwehr', 'fire brigade', 'fire department', 'firefighters'], ['einsatz', 'einsätze', 'feuerwehreinsatz', 'feuerwehreinsätze', 'incident', 'incidents', 'emergency'], ['polizei', 'police'], ['sicherheit', 'safety', 'security'],
  ['medien', 'media'], ['transparenz', 'transparency'], ['telekommunikation', 'telecom', 'telecommunications'], ['breitband', 'glasfaser', 'broadband', 'fibre', 'fiber', 'breitbandatlas'], ['katalog', 'catalog', 'catalogue'], ['datensatz', 'datensätze', 'dataset', 'datasets'],
  ['fußball', 'football', 'soccer'], ['kennzeichen', 'nummerntafel', 'licence plate', 'license plate', 'number plate'],
  ['ki', 'ai', 'llm'], ['agent', 'agenten', 'agents'], ['sprachmodell', 'language model'], ['anonymisierung', 'anonymization'], ['signatur', 'signature', 'signieren'], ['rechnung', 'rechnungen', 'invoice', 'invoices'],
];

// Wider or neighbouring topics. A hit found this way counts less than half.
export const RELATED = {
  regen: ['wetter', 'vorhersage'], schnee: ['wetter', 'lawine'], wind: ['wetter'], temperatur: ['wetter', 'klima'], vorhersage: ['wetter'], unwetter: ['wetter', 'warnung'],
  ubahn: ['öffi', 'abfahrt', 'echtzeit'], 'straßenbahn': ['öffi', 'abfahrt'], bus: ['öffi', 'abfahrt'], haltestelle: ['öffi', 'abfahrt'], abfahrt: ['öffi', 'echtzeit'],
  autobahn: ['verkehr'], stau: ['verkehr'], bankleitzahl: ['bank'], insolvenz: ['firma'], uid: ['firma', 'steuer'],
  zug: ['fahrplan'], verbindung: ['fahrplan'], fahrplan: ['öffi'], 'störung': ['echtzeit'],
  strompreis: ['energie'], tankstelle: ['treibstoff'], treibstoff: ['tankstelle'], laden: ['e-mobilität'], 'e-mobilität': ['laden'],
  firmenbuch: ['firma'], jahresabschluss: ['firmenbuch', 'firma'], gewerbe: ['firma'], firma: ['firmenbuch'],
  parlament: ['politik'], abstimmung: ['parlament', 'politik'], wahl: ['politik'],
  'flächenwidmung': ['raumordnung'], 'grundstück': ['kataster'], kataster: ['grundstück'], adresse: ['kataster'], orthofoto: ['karte'],
  zins: ['finanzen', 'wirtschaft'], wechselkurs: ['finanzen', 'wirtschaft'], inflation: ['statistik', 'wirtschaft'], arbeitsmarkt: ['wirtschaft'],
  schule: ['bildung'], 'universität': ['bildung'], museum: ['kultur'], fluss: ['wasser'], pegel: ['wasser', 'hochwasser'], hochwasser: ['pegel'],
  internet: ['breitband', 'telekommunikation'], breitband: ['telekommunikation'], 'lärm': ['umwelt'], 'überflutung': ['gefahrenzone'], gefahrenzone: ['hochwasser'], solar: ['energie'],
  pendler: ['arbeitsmarkt'], landwirtschaft: ['feldstück'], 'feldstück': ['landwirtschaft'], immobilie: ['wohnung', 'grundstück'], kindergarten: ['bildung'], 'verkehrszählung': ['verkehr'],
  feuerwehr: ['einsatz'], unfall: ['verkehr'], budget: ['finanzen'],
};

// Names of places in other spellings. The right side is the name used in the field region.
export const PLACE_NAMES = {
  vienna: 'Wien', 'upper austria': 'Oberösterreich', 'lower austria': 'Niederösterreich', carinthia: 'Kärnten', styria: 'Steiermark', tyrol: 'Tirol',
  oö: 'Oberösterreich', nö: 'Niederösterreich', 'sankt pölten': 'St. Pölten', 'st pölten': 'St. Pölten',
};

// Somebody who writes one of these looks for software, so projects are no longer ranked behind APIs.
export const SOFTWARE = ['mcp', 'server', 'app', 'apps', 'projekt', 'project', 'projekte', 'projects', 'library', 'bibliothek', 'github', 'python', 'javascript', 'home assistant', 'dashboard', 'alexa', 'skill', 'plugin', 'open source', 'sprachmodell', 'llm', 'ki', 'ai', 'agent', 'agenten'];
