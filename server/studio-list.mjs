// Scrape Studio inside GradHarbour: the employers it starts with (docs/SCRAPE-STUDIO.md). Public job lists only: "name on the board" or "name on the board=name
// of the employer", * for an employer the team picked, ~ for a recruitment agency. All of them were read once on 30 December 2026 and had an open job in
// Ireland then, or were picked. The table scrape_sources takes a new SO_VERSION in once and keeps what the team changed since.
const SO_VERSION = '2026-12-30 Canonical by its own list';
// Boards of an earlier version that gave way to another board of the same employer: they are switched off.
const SO_GONE = ['greenhouse:canonical_managed_posts']; // each job of the other board, once more for every town
const SO_LIST = {
  greenhouse: '*stripe|*intercom|*datadog|*okta|*twilio|*cloudflare|*mongodb=MongoDB|*dropbox|*gitlab=GitLab|*airbnb|*pinterest|*toast|*samsara|*squarespace|*elastic|*asana|*databricks|*fivetran|*pagerduty=PagerDuty|*zscaler|'
    + '*coinbase|~pulse=Pulse Healthcare|~liquidpersonnel=Liquid Personnel|canonical|andurilindustries=Anduril Industries|keepersecurity=Keeper Security|krollbondratingagency=KBRA|sumup=SumUp|'
    + 'anthropic|gongio=Gong.io|castaigroupinc=Cast AI|spacexglobal=SpaceX|perryellisinternationaldistribution=Perry Ellis International|greenfields|jensenhughes=Jensen Hughes|telnyx54=Telnyx|verve|mewssystems=Mews|'
    + 'sonyinteractiveentertainmentglobal=PlayStation|huntress=Huntress Labs|virtu=Virtu Financial|stepstone=StepStone Group|summittherapeutics=Summit Therapeutics|prepaypower=PrepayPower|sonymusicentertainment=Sony Music|'
    + 'tines|intersystems=InterSystems|biermanautismcenters=Bierman Autism Centers|monzo|kaseya|indiecampers=Indie Campers|eositsolutions=EOS IT Solutions|globalizationpartners=G-P|vectranetworks=Vectra|cargurus=CarGurus|'
    + 'grafanalabs=Grafana Labs|scopely|nitrosoftwareinc=Nitro|hellofresh=HelloFresh|fanaticsfbg=Fanatics Betting & Gaming|cloudbeds|sonderaustralia=Sonder.io|wehrtyou=Hudson River Trading|riotgames=Riot Games|'
    + 'eudiacounsel=Eudia Counsel|amach|alphasense=AlphaSense|ripple|aloyoga=ALO|portwest|150bond=150Bond|2k=2K|cambridgemobiletelematics=Cambridge Mobile Telematics|coreweaveu=CoreWeave Europe|failte=Failte GH|'
    + 'genevatrading=Geneva Trading|inizio|launchdarkly=LaunchDarkly|poppulo|renttherunway=Rent the Runway|smartling|taketwo=Take-Two Interactive Software|typeform|goal=GOAL|qualtrics|supermetricsoy=Supermetrics|asm=ASM|'
    + 'geotab|greenhouse|reddit|klaviyo|mcft=MCFT|ogilvy|solarwinds=SolarWinds|kimchi|armada|atlasxhm=Atlas HXM|ag1=AG1|concentric|dotmatics|globalfishingwatch=Global Fishing Watch|nearform|prove|'
    + 'revloncorporate=Revlon Corporate|shoparoundthecorner=Shop Around the Corner|smartbear=SmartBear|sonatus|wilsonhartnell=Wilson Hartnell|wrike|codeblack=CodeBlack|staged=KKR|tigera|wizinc=Wiz|flexport|'
    + 'learnupon=LearnUpon|~mthreerecruitingportal=Mthree|tenableinc=Tenable|theknotworldwide=The Knot Worldwide|firstglobalmanagementservicesinc=First Global Management Services|lyft|sonicwall=SonicWall|'
    + 'hubspotjobs=HubSpot|esw=ESW|interpetrolsa=Interpetrol Group|~mthree|affinidi|alertmedia=AlertMedia|artisanpartners=Artisan Partners|buildkite|cityswift=CitySwift|consumeredge=Consumer Edge|ruelala=RUE GILT GROUPE|'
    + 'dojo|entersekt|figma|forwardnetworks=Forward Networks|honeycomb=Honeycomb.io|illumiallc=Illumia|kensingtontours=Kensington|kidango|lastpass=LastPass|legendcareerseu=Legend Biotech EU|newrelic=New Relic|numerix|'
    + 'qualio|range|surmodics|~sustainabletalent=Sustainable Talent|verkada|block|boku|datavant2=Datavant|druva|fairmarkit|nds=NDS company|openspace=OpenSpace|pantheon=Pantheon Systems|ridgeline|trolley|'
    + 'zoominfo=ZoomInfo Technologies|transportationequipmentnetwork=Transportation Equipment Network',
  ashby: '*vanta|*harvey|*notion|*ramp|*wayflyer|*linear|*openai=OpenAI|*cohere|*mistral.ai=Mistral AI|bjakcareer=Bjak|n8n=n8n|doit|Perplexity|Payward|SearchApi|The-Flex|kraken.com=Kraken|axelera=Axelera AI|Ashby|'
    + 'clickup=ClickUp|ElevenLabs|10xteam=10x Team|Kota|netgear=NETGEAR|paddle|cubic3=Cubic³|equal1|anyone-ai=Anyone AI|M-KOPA=M-KOPA|overstory|resend|seccl|actcareers=Act|oyster|blp-digital=BLP Digital|coder|Crusoe|'
    + 'edgetier.com=EdgeTier|mimica|taktile|workhuman|block-labs|mento|roompricegenie=RoomPriceGenie|maneuver-marketing|volta|innatera=Innatera Nanosystems|paradox|percona|qumulo|trading212|trulioo|whippy|gen-digital|'
    + 'InscribeAI=Inscribe|legora|primer.io|attio|Deepgram|maintainx=MaintainX|nooks|omni|quora|sitecore|whoop|cytora.com=Cytora|solidroad|~emagine=emagine|fmjobs=FirstMate|higgsfieldai=Higgsfield|lemfi=LemFi|wonderful|'
    + 'airwallex|adaption|AeroVect|chainalysis-careers=Chainalysis|clickhouse=ClickHouse|hopper|ideals|lilt-production=LILT|padlet|platform-engineering=Platform Engineering Masters|semperis|ethyca|scrunch|trm-labs=TRM Labs|'
    + 'biorender-inc=BioRender|paymentology|prudentia-sciences|truelayer=TrueLayer|galliant|~true-talent-solutions-partners|camunda|beyondsoft|voize=voize|~Clera|astronomer|cinder|curvionblue=Curvion Blue|docker|'
    + 'duck-duck-go=DuckDuckGo|everai=EverAI|everfield|fieldguide|Junction|Keyrock|mazedesign=Maze|phrase|quantcast|reedsy|sanity|secfix|surveymonkey=SurveyMonkey|synthesia|taxwire|upguard=UpGuard|xbowcareers=XBOW|'
    + 'zerorisk=ZeroRisk Labs|abusix|aios=AIOS|chalk|constructor|Escape=Escape Technologies|goteleport=Teleport|goodmaven=Good Maven|~onhires=OnHires|fossa=FOSSA|fybrus|Protex AI',
  lever: '*palantir|*spotify|tsmg=TSMG|websummit=Web Summit|cagents=CAI|dnb=Dun & Bradstreet|weloglobal=Welo Global|cartrawler=CarTrawler|watchguard=WatchGuard Technologies|cfgi=CFGI|larian=Larian Studios|ajax=Ajax Systems|'
    + 'matchgroup=Match Group|gettyimages=Getty Images|global-cxm=Global Commissioning|laminarprojects=Laminar Projects|aleph|alimentiv-2=Alimentiv|mulberry|wepclinical=WEP Clinical|BTSE|megaport|moonpay=MoonPay|'
    + 'rws=RWS TrainAI|scholarrock=Scholar Rock|sysdig|zartis|Yassir|activecampaign=ActiveCampaign|Clearer=Clearer.io',
  workable: '*davy|*al-goodbody=A&L Goodbody|*culligan-water-ireland=Culligan Ireland|*cpm-ireland=CPM Ireland|*sky-handling-partner|*winthrop-technologies|*interpath-advisory|*cel-critical-power=CEL - Critical Power|'
    + '*john-paul-4=John Paul Construction|*calor-careers=Calor|*solance|*civic|*treatwell|*nucleo-consulting|~aureol-global-connections|designer-group-1=Designer Group|kepak=Kepak Group|'
    + '~job-bridge-global-1=Job Bridge Global|~gearup2success-1=GearUp2Success|msl-engineering=MSL Engineering|glenveagh-properties-plc=Glenveagh Properties|toloka-ai=Mindrift|tekenable=TEKenable|fenergocareers=Fenergo|'
    + '~g-mass=G MASS|kurtgeiger=Kurt Geiger|u-value-insulation|greenvolt|msr-fsr=MSR-FSR|max-accelerate=MaxAccelerate|charlotte-tilbury|~crossbordertalents=Cross Border Talents|trinnylondon=Trinny London|learnosity|'
    + '~nobox-hr-outsourcing-solutions=Nobox Aviation Recruitment|evolution-security1=Evolution Security|atc-driving-forward=ATC Computer Transport & Logistics|~mercier-consultancy-group|~next-job-abroad|'
    + 'apm-monaco=APM Monaco|manna-1=Manna|hsi-1=HSI|aqmetrics=AQMetrics|envirogen-group-uk-limited=Envirogen|action1|abi-hiring=Abi Global Health|~crewlinkltd=Crewlink|~huzzle|islacare=Isla|amax-1=AMAX|'
    + 'fuseenergy=Fuse Energy|newcode=Newcode.ai|control-risks-6=Control Risks|storytoys|valsoft-corp=Valsoft Corporation|abm-careers=ABM UK|keywords-intl1=Keywords Studios|~uptalent-dot-i-o=Uptalent.io|sonalake|'
    + 'cache=Cache Ventures|cxg=CXG|emerging-travel-group|~avomind|freedom-leisure|datavisor-jobs=DataVisor|1global=1GLOBAL|tetrascience=TetraScience|seeq|opus2=Opus 2|decentralized-masters|zyte|weybourne-group=Weybourne|'
    + 'supportyourapp=SupportYourApp|hadley-designs|pearlabyss-europe=Pearl Abyss Europe|arpu-telecommunication-services|yapily|trocaire=Trócaire|exotec|clinigen|leap-legal-software=LEAP Legal Software|betterhomes|'
    + 'toposophy=TOPOSOPHY|excelya',
  personio: '*fmi=FMI|*output-sports|*elgin-energy|*screen-ireland|*medmark|*orchard-care-group=Orchard Care|*spectrum-life|football-association-of-ireland=Football Association of Ireland|mko=MKO|open|'
    + 'csconsulting=CS Consulting Group Civil & Structural Engineers|lindalgroup|cafico-international|meiragtx=MeiraGTx|principal33|exaktera|dilloneustace=Dillon Eustace|bounce-insights|dm-financial|gdg|keelvar|desotec|'
    + 'cluid=Clúid|ilias-solutions|md7-international-communications|prewave|teamwork=Teamwork.com|sungrow-emea=Sungrow Europe|umotif=uMotif',
  amazon: '*IRL=Amazon|*GBR=Amazon (United Kingdom)',
  tiktok: '*CT_37=TikTok',
  recruitee: 'sparcareers=SPAR|macecareers=MACE Ireland|londiscareers=LONDIS Ireland|eurosparcareers=EUROSPAR Ireland|~jobs.startmonday.ie=Start Monday|affideaireland=Affidea Ireland|~jobs.rebootmonkey.com=RM Staffing|'
    + 'bwgfoods=BWG Foods|h2r=H2R|~woodstonpersonnel=Woodston Personnel|medica=Medica Group|dckgroup=DCK Group|tether=Tether Operations|8westconsulting=8 West Consulting|distilled|itxuklimited=INDITEX|'
    + '~palebluedotrecruitment=Pale Blue Dot Recruitment|bluecrux|kikomilano=KIKO MILANO|irishaviationauthority=The Irish Aviation Authority|boggimilano1=Boggi Milano|careersdeltacapita=Delta Capita|'
    + 'landmarktechnologiesltd=Landmark Technologies|customssupport=Customs Support Group|nozrecrute=L\'Univers NOZ|careers.yopeso.com=Yopeso Romania|careers.ubq.io=UBQ Group',
  teamtailor: 'careers.boylesports.com=BoyleSports|~directmedics=Direct Medics|wallsconstruction=Walls Construction|~jobs.jobsqd.com=Job Squad|careers.ethoseng.ie=Ethos|carebrookireland=Carebrook Ireland|careers.actavo.com=Actavo|'
    + 'careers.villagevets.ie=Village Vets|careers.sproutfoodco.com=Sprout & Co|careers.phorest.com=Phorest|careers.lovisa.com=Lovisa|huaweiireland=Huawei Ireland Research Centre|thelunchbag=The Lunch Bag|'
    + 'careers.manorfarm.ie=Scandi Standard|thespitjack=The SpitJack|careers.cls.ie=CLS - Complete Laboratory Solutions|clunetech-fintua=CluneTech (Fintua)|careers.cts-group.co=CTS Group|'
    + 'huaweidusseldorf-1719303222=Huawei Europe|careers.ek.co=Ekco|careers.galwaysimon.ie=Galway Simon Community|arachascorporatebrokers=Arachas Corporate Brokers|careers.savills.ie=Savills Ireland|zinkworks|'
    + 'boojumltd=Boojum|eworgmbh=EWOR|rightathomegalway=Right at Home Galway|careers.cbtax.com=CBTax|careers.holafly.com=Holafly|~davidkennedyrecruitment=David Kennedy Recruitment|manorhomecare=Manor Homecare|'
    + 'kelcocareers=Kelco Communications|careers.staycity.com=Staycity|~alljobs.recruit4work.eu=Recruit4Work|careers.omexom.ie=Omexom ROI|careers.hlmarchitects.com=HLM Architects|truly=Truly Dental|'
    + 'sacyrpeople.sacyr.com=SACYR|careers.gateoneconsulting.com=Gate One|careers.klohn.com=Klohn Crippen Berger|careers.ktl.ie=KTL|cameramatics-1639649453=CameraMatics|clunetech=CluneTech|'
    + 'clunetech-transfermate=CluneTech (TransferMate)|careers.sdworx.com=SD Worx Group|~worksterjobs=Workster Jobs|glennonbrothers-demo=Glennon Brothers|careers.geelyauto.co.uk=Geely Auto UK|'
    + 'careers.healthhero.com=HealthHero Group|~jobs.job-traveler.com=Job Traveler|jobs-ukie.loccitane.com=L’Occitane en Provence|careers.vpz.co.uk=VPZ|recruitment.hireroo.com=Hireroo|pkfsmithcooper=PKF Smith Cooper|'
    + 'securitas|www.theworks.jobs=The Works|leyton-ireland=Leyton|jobs.bigmammagroup.com=Big Mamma|www.jobs.exogroup.com=EXOGROUP|jobs.normal.ie=NORMAL Ireland|careers.replika.com=Replika|jobs.waterwipes.com=WaterWipes|'
    + 'fortrayglobalservices=Fortray Global Services|jojomamanbebe=JoJo Maman Bébé|k3capitalgroup-1747925234-kbs-corporate=K3 Advisory Group|clunetech-sprintax=CluneTech (Sprintax)|orderyoyo=OrderYOYO|'
    + 'rightathomecork=Right at Home Cork|careers.spacenk.com=Space NK|toppansecurity=TOPPAN Security|jobs.ladbiblegroup.com=LADbible Group|careers.corsearch.com=Corsearch|swishanalytics.na.teamtailor.com=Swish Analytics|'
    + 'careers.ardonagh.com=Ardonagh Europe|recrutement.sophie-lebreuilly.com=Boulangeries Sophie LEBREUILLY|careers.nilohealth.com=nilo|migen=Migen Service|careers.qashio.com=Qashio|careers.remotepass.com=Remotepass|'
    + '~careers.salveinno.com=Salve.Inno Consulting|empleo.sek.es=SEK EDUCATION GROUP|jobs.yha.org.uk=YHA England & Wales|careers.yomali.com=Yomali Labs|careers.fyffes.com=Fyffes|careers.oatly.com=Oatly|'
    + 'careers.curtins.com=Curtins|careers.doccla.com=Doccla|emperor|fallonbyrne=Fallon & Byrne|hollis|~careereu.infotreeglobal.com=Infotree Global Solutions|clunetech-benamic=CluneTech (Benamic)|careers.fyul.com=FYUL|'
    + 'rixo=RIXO|carriere.sireos.fr=SIREOS|skillonnet-1744715103=SkillOnNet|theardonaghgroup=The Ardonagh Group|thejuly=The July|careers.tip-group.com=TIP GROUP|careers.whitestuff.com=White Stuff|jobs.opera.com=Opera|'
    + 'careers.bluethrone.io=BlueThrone|emploi.ca-normandie-seine.fr=CA Recrute|career.hastens.com=Hästens|jobs.jadeer.ai=Jadeer|~careers.mint-people.co.uk=Mint People|chapmanfreeborn=Chapman Freeborn|'
    + '~carrieres.trois-cent-soixante.fr=360 Recrutement|careers.aerfin.com=AerFin|careers.airpelago.com=Airpelago|careers.backlight.co=Backlight|careers.emeraldclinical.com=Emerald Clinical Trials|'
    + 'career.entrypointnorth.com=Entry Point North|~careers.evolvetalent.eu=EvolveTalent|careers.famenergyservice.srl=FAM ENERGY SERVICE|fain=FAIN|careers.gaelvert.com=Gaelvert Development|'
    + 'careers.ground-control.co.uk=Ground Control|careers.corumbutler.com=Groupe CORUM Butler|careers.holcim.co.uk=Holcim|jobs.metica.com=Metica|careers.mkm.com=MKM Building Supplies|careers.mypos.com=myPOS|'
    + 'careers.quartr.com=Quartr|~www.recruiter4you.com=Recruiter4you|careers.rockyrealestate.com=Rocky Real Estate|jobs.side.co=Side|jobs.tcr-group.com=TCR|careers.dunelondon.com=The Dune Group|'
    + 'careers.victoriametrics.com=VictoriaMetrics|jobs.whytematter.com=Whytematter|whsmith=WHSmith',
  greenhouse_eu: 'kirbygroupengineering=Kirby Group Engineering|globetech=GlobeTech|bearingpoint=BearingPoint Ireland|lotusworks=LotusWorks|playgroundinc=Playground|volkswagengroupireland=Volkswagen Group Ireland|'
    + 'agency=Invisible Agency|flipdish|charleshurstdublin=Charles Hurst Dublin|yondrgroup=Yondr Group|accountsiq=AccountsIQ|jjirl=Joe & the Juice|rubyhotels=Ruby Hotels|feverup=FeverUp|bakerhicks=BakerHicks|'
    + '~icgmedical=ICG Medical|nscaleoperationsukltd=Nscale|psl=Pearson Spectre Litt|terberg-special-vehicles|vixtechnology=Vix Technology',
  rippling: 'rippling|mbryonics=MBRYONICS|cental-engineering-limited=Cental Engineering|lpigroup_careers=LPI Group|foundant-careers=Foundant|allied-global-marketing|d-wave-quantum=D-Wave Quantum|'
    + 'jayway-travel-inc-openroles=Jayway Travel|portside|processunity=ProcessUnity|zeelo-careers=Zeelo|zymeworks-careers=Zymeworks|threatdown=ThreatDown|pzena-investment-management|rck-partners=RCK Partners',
  bamboohr: 'kearys|flynnmc=Flynn|waystone|pfhtechnology=PFH Technology Group|grouper|murphygs=Murphy Geospatial|edcengineering=EDC Engineering Design Consultants|spectrumhealth=Spectrum Health|fdc=FDC Group|'
    + 'sherryfitz=Sherry FitzGerald|alone|depaul|in2=IN2 Design Partnership|jwb=James Whelan Butcher|ardmac|vpz=VPZ|oakreinsuranceceuk=Oak Global|visioncontracting=Vision Contracting|'
    + 'byrnewallaceshields=Byrne Wallace Shields|evolvepsire=Evolve Psychology Services|innalabs=InnaLabs|leevin|richmondmarketing=Richmond Marketing|lda=The LDA|nourish|mergon|clancy|'
    + 'cunninghamcontracts=Cunningham Contracts|europe=BlueMetrix|valeofoods=Valeo Foods|cespower=CES Power|integrity360|docosoft|amundi|crowe|munichre=Munich Re Automation Solutions|paneltofoods=Panelto Foods|daoninc=Daon|'
    + 'fimak|lawsocietyie=Law Society of Ireland|chl=Charles Hughes|smartbox=Smartbox Group|carrgolf=Carr Golf|electricirelandsuperhomes=Electric Ireland Superhomes|fitzgeraldpower=Fitzgerald Power|alt21=ALT21|'
    + 'crownroofing=Crown Roofing and Cladding|dresproperties=D RES Properties|luminatemedical=Luminate Medical|mifinity|medica|nevilleparkhotels=Neville Park Hotels|vervelive=Verve|kneat|ors|'
    + 'epicchq=EPIC The Irish Emigration Museum|griffith=Griffith College|imma=IMMA|ilsc=ILSC Education Group|nexthopai=Nexthop Systems|outsurance=OUTsurance|ocuco|oraclelawglobal=Oracle Law Global|'
    + 'originenvironmental=Origin Environmental|return=Re-turn|scopegroup=Scope Group|silverback=SilverBack|spcm=St Patricks College Maynooth|taytosnacks=Tayto Snacks|timoneygroup=Timoney Group|viotas=VIOTAS|'
    + 'wolfgangdigital=Wolfgang Digital|beqom=beqom|fdw=FDW|fresco|hjl=Henry J Lyons|teckro|ergogroup=Ergo|genetiq=GenetiQ|webdoctor|aergocapital=Aergo Capital|bidx1|beauchamps|centumengineering=Centum|cylynt|elutions|'
    + 'financefair|garo=Garo Electric|glendimplex=Glen Dimplex Europe Holdings|gympluscoffee=Gym+Coffee|hayessolicitors=Hayes Solicitors|harmonicfundservices=Harmonic Fund Services|mypatientspace1=My Patient Space|'
    + 'omegasystems=OMEGA Systems|prescient|sel=SEL|smartfrogandcanary=Smartfrog & Canary|trindent=Trindent Consulting|zeuspackaging=Zeus Packaging|userpilot|aspengrovesolutions=Aspen Grove Solutions|bfreefoods=BFree Foods|'
    + 'frontierscientificsolutions=Frontier Scientific Solutions|learnd|888spectate|asiera=HEAnet|arbitr=Arbitr Group|jkgroup=JK Group|~masonalexander=Mason Alexander|tipperaryenergy=Tipperary Energy Agency',
  lever_eu: 'ivcevidensia=IVC|aavelabs=Aave Labs|everseen|lionbridge',
  workday: '*workday/wd5/Workday=Workday|*mastercard/wd1/CorporateCareers=Mastercard|*salesforce/wd12/External_Career_Site=Salesforce|*pfizer/wd1/PfizerCareers=Pfizer|*intel/wd1/External=Intel|'
    + '*analogdevices/wd1/External=Analog Devices|*statestreet/wd1/Global=State Street|*accenture/wd103/AccentureCareers=Accenture|*abbott/wd5/abbottcareers=Abbott|*adobe/wd5/external_experienced=Adobe|'
    + '*stryker/wd1/StrykerCareers=Stryker|*regeneron/wd1/Careers=Regeneron',
};
// 'the-lunch-bag' is "The Lunch Bag" when no other name is written.
const soName = (slug) => slug.split(/[-_]/).map((word) => word.slice(0, 1).toUpperCase() + word.slice(1)).join(' ');
const soSources = () => Object.entries(SO_LIST).flatMap(([system, list]) => list.split('|').map((one) => {
  const [, chosen, agency, slug, name] = /^(\*?)(~?)([^=]+)=?(.*)$/.exec(one);
  return { board: system + ':' + slug, name: name || soName(slug), agency: agency ? 1 : 0, chosen: chosen ? 1 : 0 };
}));
