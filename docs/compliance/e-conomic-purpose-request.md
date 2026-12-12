# e-conomic request: Omnie Project's purpose, cache and close figures (D-5)

- **Status:** Draft, 2026-11-26. Not recorded as sent.
- **2026-12-04:** asked whether this had gone out or been answered, the owner answered "the app is verified" and
  asked for a test read of the pilot's agreement and a secure deploy. Connect's consent page, privacy policy, DPA
  and licence now say that Omnie Project shows project names and figures (omnieconnect #13). This request still
  asks what it asks, the cache and close figures included; record e-conomic's answer here when it comes.
- **From:** the product owner, on behalf of BLXMP, using the account that holds the e-conomic developer
  agreement for Omnie Connect. BLXMP is the registered partner, so the request comes from BLXMP.
  Engineering drafted it (decided 2026-11-26).
- **To:** api@e-conomic.com
- **Settles:** D-5 in [MASTER_PLAN.md](../MASTER_PLAN.md) §14, plus decisions 4 (cache) and 6 (close
  figures) of [ADR-0002](../decisions/0002-live-reads-no-parallel-database.md).

Before sending:

- Fill in the placeholders in square brackets.
- Check that the app survey shows as submitted.
- Never attach tokens, agreement numbers of customers or customer data.

## Email (Danish)

**Emne:** Omnie Connect: Omnie Project, midlertidig cache og samtykke efter §6.2(a)

Hej e-conomic API-team

Vi har registreret appen Omnie Connect (redirect-domæne `e-conomic.omnie.dk`) og indsendt app-surveyen.
Den beskriver BLXMP's rapporteringsworkflow. Nu vil vi også bruge den samme læseadgang i et nyt
produkt, Omnie Project. Vi vil gerne være sikre på, at det sker inden for jeres vilkår, før vi læser
data hos kunder. Surveyen kan ikke redigeres efter indsendelse, så vi skriver til jer her.

**Hvad Omnie Project er**

Omnie Project er et værktøj til projektøkonomi for danske entreprenører og håndværksvirksomheder.
Kunden lægger sine egne budgetter, prognoser, aftalesedler og månedsafslutninger ind i Omnie Project
og sammenholder dem med de realiserede tal fra e-conomic pr. projekt og omkostningstype.

- Al bogføring bliver i e-conomic. Omnie Project bogfører ikke, skriver ikke til e-conomic og erstatter
  ingen af e-conomics funktioner (§4.3–4.4). Appen sender kun læsekald (GET).
- Vi læser bogførte posteringer filtreret på projekt og periode, projekter, omkostningstyper,
  tidsregistreringer, fakturaer og kontosaldi. Det er de samme datatyper, som surveyen allerede nævner.
- Der læses kun, når en bruger åbner en side, kører en rapport eller starter en månedsafslutning. Vi
  kører ingen planlagte synkroniseringer eller natlige kørsler.
- Omnie Project bruger ikke generativ AI i denne fase. Hvis det ændrer sig, beskriver vi det for jer
  først.

**1. Formålserklæringen**

Kan formålserklæringen for Omnie Connect udvides, så den også dækker Omnie Project som beskrevet
ovenfor? Eller skal Omnie Project registreres som en selvstændig app? Hvad har I brug for fra os?

**2. Midlertidig cache**

For at overholde jeres rate limits gemmer Omnie Connect hentede resultater midlertidigt hos
Cloudflare inden for EU:

- hver række slettes senest 24 timer efter, at den blev hentet;
- data opdateres kun, når en bruger ser dem, aldrig efter en tidsplan;
- cachen slettes, når kunden afbryder forbindelsen til e-conomic;
- Cloudflares gendannelsesfunktion kan genskabe slettede rækker i op til 30 dage.

Kan I bekræfte, at det er midlertidig caching efter §6.2(b)(5)?

**3. Samtykke efter §6.2(a) til godkendte månedstal**

Ved månedsafslutningen godkender kunden sit projektregnskab for måneden. Vi vil gerne gemme de
godkendte summer som en del af afslutningen:

- realiserede omkostninger og faktureret beløb pr. projekt, pr. omkostningstype og pr. måned;
- ingen posteringer, konti, modparter eller personoplysninger;
- kun til kundens egen afslutning og historik;
- slettes, når kunden stopper med at bruge Omnie Project.

Uden de tal kan kunden ikke se, hvad der blev godkendt i en tidligere måned, hvis posteringerne
ændres bagefter. I dag gemmer vi kun et fingeraftryk (antal, højeste posteringsnummer og en hash), som
viser, at noget har ændret sig, men ikke hvad. Vil I give jeres forudgående og udtrykkelige samtykke
til dette efter §6.2(a)? Og i givet fald: på hvilke betingelser?

**4. Information til kunden**

Før Omnie Project læser data, opdaterer vi samtykkesiden, privatlivspolitikken og
databehandleraftalen. Så kan kunden se, hvilke data der læses og hvorfor, og at der caches. Hvis I
siger ja til spørgsmål 3, kan kunden også se, at månedstal gemmes (§8.2). Er der andet, I har brug for?

Venlig hilsen

[Navn]
BLXMP
[CVR-nummer]

## Answer

Record the answer here when it arrives: date, who answered, and the outcome for each question. Then
update the following:

- ADR-0002, decisions 4 and 6.
- MASTER_PLAN §14, D-5.
- Omnie Connect's `docs/e-conomic-survey.md`.
- The consent page, privacy policy and DPA in Danish and English. They say today that Connect
  caches nothing.
