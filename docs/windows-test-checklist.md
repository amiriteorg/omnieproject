# Windows test checklist / Tjekliste til test på Windows

Til ejeren, på en rigtig Windows-pc (Windows 10 eller 11, x64). Gå punkterne igennem i rækkefølge, og sæt kryds.
Skriv det ned, der ikke er som beskrevet, med et skærmbillede (se [What to report](#what-to-report--hvad-der-skal-rapporteres)).

Brug kun opfundne tal eller virksomhedens egne testdata: aldrig en kundes Budgetark sendt ud af huset.

Filerne kommer fra `scripts/installers.sh windows` (eller `all`) på Mac'en, i `dist/installers/<version>/`:
`Omnie-Project_<version>_x64-setup.exe` og `SHA256SUMS`.

## Before you start / Før du går i gang

- [ ] Notér pc'ens Windows-version: **Start → Indstillinger → System → Om** (fx "Windows 11 Pro 24H2, build 26100").
- [ ] Notér Omnie-versionen, du tester (filnavnet, fx `0.13.0`).
- [ ] Tjek filen: åbn PowerShell i mappen og kør `Get-FileHash .\Omnie-Project_<version>_x64-setup.exe`.
      Tallet skal være det samme som linjen for filen i `SHA256SUMS`.

## Install / Installation

- [ ] Dobbeltklik på `Omnie-Project_<version>_x64-setup.exe`.
- [ ] **SmartScreen:** så længe installationsfilen ikke er kodesigneret, viser Windows "Windows beskyttede din pc"
      ("Windows protected your PC"). Det er forventet. Klik **Flere oplysninger** ("More info"), tjek at
      "Ukendt udgiver" ("Unknown publisher") står der, og klik **Kør alligevel** ("Run anyway").
      Er filen signeret (OMNIE_WIN_SIGN_COMMAND), skal udgiveren stå med navn, og advarslen bør ikke komme (en ny
      certifikatnøgle kan dog stadig give en advarsel, indtil den har ry hos Microsoft).
- [ ] Installationsprogrammet er på dansk (på en pc med engelsk Windows: på engelsk). Teksten er læselig, intet er
      skåret af.
- [ ] Installationen lykkes uden at bede om administratoradgang (den installerer for din bruger).
- [ ] Omnie Project ligger i Start-menuen og (hvis valgt) på skrivebordet.

## First run / Første start

- [ ] Omnie starter fra Start-menuen, i et vindue på ca. 1280 × 820, og Windows advarer ikke igen.
- [ ] Appen er på dansk, i det mørke tema. Sidepanelet viser Projekter, Tidslinje, Til rettelse, Bemanding, Kilder og
      Indstillinger.
- [ ] Listen siger, hvad Omnie mangler (en Budgetark-mappe, Omnie Connect eller begge), med en knap til hver.
- [ ] Genvejene virker med **Ctrl** i stedet for ⌘: Ctrl K (Gå til), Ctrl 1–5 (stederne), Ctrl , (Indstillinger),
      Ctrl + og Ctrl − (større og mindre tekst).
- [ ] Skift til lyst tema og til English i sidepanelets fod; luk og åbn Omnie igen: valgene huskes.

## Set up Connect with a setup code / Sæt Omnie Connect op med en opsætningskode

- [ ] **Indstillinger → Omnie Connect → Sæt op med en kode**: indsæt den opsætningskode, du har fået, og klik
      **Tjek koden**. Omnie viser, hvilken adresse og organisation koden peger på.
- [ ] Klik **Sæt op**. "Omnie Connect er sat op." vises, og status bliver grøn.
- [ ] **Forbind e-conomic** åbner din standardbrowser; godkend dér. Forbindelsen vises i Omnie, og listen henter
      projekterne fra e-conomic.
- [ ] Opsætningen ligger i `C:\Users\<dig>\.config\omnieproject\` (`connect.json` og `connect-token`). Højreklik på
      `connect-token` → **Egenskaber → Sikkerhed**: kun din bruger (og SYSTEM/Administratorer) har adgang.

## Choose a Budgetark folder / Vælg en Budgetark-mappe

- [ ] **Indstillinger → Budgetark → Vælg mappe…** åbner Windows' egen mappevælger.
- [ ] Vælg en mappe med Budgetark (.xlsx). Indstillinger siger, hvor mange filer der blev læst.
- [ ] Prøv en mappe på et netværksdrev eller i OneDrive, hvis du bruger det, og en sti med æ, ø og å: begge læses.
- [ ] En fil, der ikke kan bruges, står under **Kilder**, med hvorfor.

## The views / Visningerne

- [ ] **Projekter:** tallene står med dansk tusindtalsseparator og decimalkomma; sortering, filterfaner og søgning
      (Ctrl F) virker; et projekt åbnes med Enter og med et klik, og "Alle projekter" fører tilbage.
- [ ] **Et projekt:** nøgletal, Hvor ender vi?, Til underskrift, Økonomi (måned for måned og pr. omkostningstype) og
      Fra e-conomic ("Hent fra e-conomic").
- [ ] **Tidslinje**, **Til rettelse**, **Bemanding** (tilføj en person, sæt vedkommende på et projekt, luk og åbn
      Omnie igen: planen er der stadig) og **Kilder**.
- [ ] Gør vinduet så smalt, som det kan (900 px): intet ligger oven i noget andet, og intet tal er skåret af.
- [ ] Skrifttypen er Segoe UI og skarp, også ved 125 % og 150 % skalering (**Indstillinger → System → Skærm**).
- [ ] Med **Kontrast-temaer** slået til (**Tilgængelighed → Kontrast-temaer**) kan alt stadig ses, også den valgte
      fane, kontakterne og fokusringen.

## AI keys in Windows Credential Manager / AI-nøgler i Windows' Legitimationsoplysninger

- [ ] **Indstillinger → AI → Tilføj en udbyder…**: vælg en udbyder, udfyld model, og gem.
- [ ] Skriv en testnøgle i feltet og klik **Gem i nøgleringen**. Nøglen vises ikke igen.
- [ ] Åbn **Kontrolpanel → Brugerkonti → Legitimationsoplysninger → Windows-legitimationsoplysninger** ("Credential
      Manager → Windows Credentials"). Under **Generiske legitimationsoplysninger** er der en post for
      `dk.omnie.project` og `ai-provider:…`. Nøglen står ikke i `%APPDATA%\dk.omnie.project\settings.json`.
- [ ] Fjern udbyderen i Omnie (den spørger først): posten er væk fra Legitimationsoplysninger.

## Export / Eksport

- [ ] **Eksportér → Excel-projektmappe (.xlsx)** fra Projekter, fra et projekts Økonomi, fra Tidslinje og fra
      Bemanding: Windows' gem-dialog åbner, og filen åbner i Excel med danske kolonnenavne og rigtige tal.
- [ ] **Eksportér → CSV-fil (.csv)**: filen åbner i Excel med semikolon og decimalkomma, og æ, ø og å står rigtigt.
- [ ] "Gemt som …" viser filens navn.

## Update from an older version / Opdatering fra en ældre version

Kan først testes, når feedet findes (repositoriet `WCKDai/omnie-releases` på GitHub har en udgivelse, som er nyere end
den installerede version).

- [ ] Installér den ældre version, og start den. Inden for få sekunder viser sidepanelet "Ny version" med det nye
      versionsnummer (søgningen sker højst én gang om dagen: har den ældre version allerede søgt i dag, så brug
      **Indstillinger → Om Omnie → Søg efter opdatering**).
- [ ] **Se hvad der er nyt** åbner Om Omnie med versionens noter under "Nyt i denne version".
- [ ] Intet hentes eller installeres, før du klikker **Installér og genstart**.
- [ ] Klik **Installér og genstart**: fremdriften vises i MB, derefter "Installerer…". Omnie lukker, et lille
      installationsvindue med en statuslinje kører uden at spørge om noget, og den nye version starter af sig selv.
- [ ] **Om Omnie** viser det nye versionsnummer. Indstillinger, Budgetark-mappen, Omnie Connect, AI-udbydere og
      Bemanding er som før.
- [ ] Slå **Indstillinger → Generelt → Søg automatisk efter opdateringer** fra, og start Omnie igen næste dag: der
      søges ikke af sig selv. **Søg efter opdatering** virker stadig.
- [ ] Uden internet: **Søg efter opdatering** siger "Omnie kunne ikke nå GitHub. Tjek internetforbindelsen, og prøv
      igen." og intet andet går i stykker.

## Uninstall / Afinstallation

- [ ] **Start → Indstillinger → Apps → Installerede apps → Omnie Project → Afinstaller**. Afinstallationen er på
      dansk og lykkes.
- [ ] Omnie er væk fra Start-menuen og skrivebordet.
- [ ] Notér, hvad der er tilbage (forventet: dine data slettes ikke uden at du beder om det):
      `%APPDATA%\dk.omnie.project\` (indstillinger og bemandingsplan), `%LOCALAPPDATA%\dk.omnie.project\` (webviewets
      data), `C:\Users\<dig>\.config\omnieproject\` (Omnie Connect) og posterne i Legitimationsoplysninger.
- [ ] Installér igen: Omnie starter med de samme indstillinger.

## What to report / Hvad der skal rapporteres

For hver ting, der ikke er som beskrevet:

- [ ] Punktet i listen (overskriften og linjen).
- [ ] Et skærmbillede: **Windows-tast + Skift + S**, og sæt det ind i rapporten. Vis hele Omnie-vinduet.
- [ ] Omnie-versionen (**Indstillinger → Om Omnie**) og Windows-versionen (**Indstillinger → System → Om**),
      skærmens skalering, og om det er dansk eller engelsk Windows.
- [ ] Hvad du gjorde, hvad du forventede, og hvad der skete. Står der "Detaljer: …" under en fejl, så skriv den
      tekst af.
- [ ] Aldrig kundedata, opsætningskoden, Connect-nøglen eller en AI-nøgle i rapporten eller på et skærmbillede.
