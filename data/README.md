# Telefonų duomenų bazė

Puslapis „Worth it?“ numerį lygina su šiais failais (viskas vyksta naršyklėje, jokių kitų paslaugų nereikia):

| Failas | Kas tai |
| --- | --- |
| `data/phones/index.json` | bazės aprašas: atnaujinimo data, numerių skaičius, šalys, failų sąrašas |
| `data/phones/<6 skaitmenys>.json` | numeriai su pavadinimais, sugrupuoti pagal pirmus 6 numerio skaitmenis (pvz., `370523.json`) |
| `data/manual.csv` | **mūsų pačių sąrašas** – čia galite patys pridėti numerių |
| `tools/build-phones.mjs` | skriptas, kuris sudaro `data/phones/*` |
| `.github/workflows/update-phones.yml` | leidžia skriptą GitHub'e (nieko diegti nereikia) |

`data/phones/*` failų rankiniu būdu netaisykite – jie sugeneruojami iš `manual.csv` ir atvirų šaltinių.

## Kaip pridėti savo numerį

1. GitHub'e atidarykite `data/manual.csv` → pieštuko ženklas (Edit).
2. Pridėkite eilutę: `numeris,pavadinimas,rūšis,adresas` (rūšis ir adresas neprivalomi), pvz.:
   `+370 5 233 3060,Lietuvos paštas,paštas,`
   Numerį galima rašyti bet kaip: `+370 5 233 3060`, `8 5 233 3060`, `0037052333060`. Vienoje eilutėje gali būti keli numeriai, atskirti pasviruoju brūkšniu „ / “.
3. Commit changes. Po minutės kitos GitHub pats atnaujins `data/phones/*` (skiltis **Actions** → „Atnaujinti telefonų duomenų bazę“).

## Taisyklės pridedant numerius

- Į `manual.csv` rašomi **tik** numeriai, paimti iš pačių įmonių ar institucijų oficialių svetainių (sąrašas paskutinį kartą patikrintas 2026-12-08). Prieš pridėdami naują eilutę patikrinkite numerį oficialioje svetainėje: neteisingas numeris sąraše paverstų sukčių skambutį „patikimu“.
- Stulpelių skirtukas – **kablelis** (ne kabliataškis): tik toks CSV GitHub peržiūroje rodomas kaip lentelė.
- Kiekviena eilutė turi turėti lygiai 4 stulpelius, t. y. tris kablelius, net jei rūšis ar adresas tušti: `+370 5 233 3060,Lietuvos paštas,paštas,`
- Jei pavadinime ar adrese yra kablelis, visą lauką rašykite kabutėse, pvz.: `+370 5 268 2800,"SEB bankas (privatiems klientams, sukčiavimas)",bankas,`. Kabutę lauko viduje rašykite dvigubą (`""`).
- Keli numeriai vienoje eilutėje rašomi pirmame stulpelyje, atskirti pasviruoju brūkšniu „ / “ (kablelis yra stulpelių skirtukas).
- `manual.csv` viduje **komentarų nerašykite** (eilučių, prasidedančių `#`): skriptui jos netrukdo, bet GitHub peržiūra rodo failą kaip lentelę ir su komentarais pateikia klaidą. Pastabas rašykite šiame faile.

### Trumpieji numeriai

Į `manual.csv` jie netelpa, nes reikia +370 ir 8 skaitmenų. Patikrinti oficialiuose šaltiniuose:

- Lietuvos paštas: 1842
- Swedbank lizingas ir Swedbank investicijų valdymas: 1884
- Bitė: 1501 klientų aptarnavimas; 1500 automatinė informacija apie sąskaitas ir likusias minutes
- Tele2: 117 privatiems klientams, 1575 verslo klientams, 1885 sutarčių pratęsimas ir įranga, 1577 Pildyk
- Telia: 1817 privatiems klientams
- ESO: 1852 elektros tiekimo sutrikimai, 1804 dujų avarinė tarnyba

Operatorių trumpieji numeriai veikia tik jų pačių tinkle, todėl jie nėra ilgųjų numerių pakaitalas.

## Kaip užpildyti bazę viešais duomenimis (OpenStreetMap, Wikidata)

**Actions** → „Atnaujinti telefonų duomenų bazę“ → **Run workflow**. Pirmas paleidimas gali užtrukti kelias minutes. Vėliau tai vyksta automatiškai kartą per mėnesį (1 d.). Jei OpenStreetMap serveriai tuo metu nepasiekiami, paleidimas baigiasi klaida, o esama bazė lieka nepakeista – tiesiog paleiskite dar kartą vėliau.

Pagal nutylėjimą renkami tik Lietuvos numeriai. Kitų šalių (LV, EE, PL) numeriams faile `.github/workflows/update-phones.yml` eilutę `COUNTRIES: LT` pakeiskite, pvz., į `COUNTRIES: LT,LV,EE`.

Lokaliai (reikia Node 18+): `node tools/build-phones.mjs` arba `node tools/build-phones.mjs --offline` (tik perskaito `manual.csv`).

## Ko bazėje nebus

- Lietuvos juridinių asmenų registras (Registrų centras) telefono numerių viešai neskelbia, todėl „visų įmonių“ numerių bazėje nebus: yra tik tai, ką įmonės pačios nurodė OpenStreetMap ar Wikidata, ir tai, ką pridėsite patys.
- Į bazę neįtraukiami OpenStreetMap objektai be pavadinimo ar be verslo žymos (kad nepatektų privačių asmenų numeriai).

## Licencijos

- OpenStreetMap duomenys: © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright). Šiuose failuose esantis OSM išrašas yra išvestinė duomenų bazė, todėl ji taip pat platinama pagal ODbL (reikia nurodyti šaltinį; puslapis jį rodo). Jei saugyklą darote viešą – kiti gali šiuos failus naudoti pagal tas pačias sąlygas.
- Wikidata: CC0.
- `manual.csv`: jūsų pačių įrašai.
