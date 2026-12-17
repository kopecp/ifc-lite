# Sustainability i CFD w lokalnym viewerze

[Instrukcja na Windows](../../LOCAL_DEVELOPMENT.md) prowadzi od pierwszego
rzutu do kontroli wyników. Obie zakładki używają zwykłego viewera. Pliki IFC
otwiera `useIfcLoader.loadFile(file, target)`, również podczas odtwarzania
projektu. IFC Lite odpowiada za odczyt i geometrię IFC. Podglądy w głównym obszarze pracy nie
modyfikują źródeł. Obecne operacje działają bez czatu. [Plan dalszych prac](#5-plan-dalszych-prac)
obejmuje kontrolę modelu, automatyzację przez MCP, Python i wydajność.

## 1. Układ odniesienia i modelowanie

[Poziomy](../../apps/viewer/src/components/viewer/model/storeys/StoreyManager.tsx),
[siatka osi](../../apps/viewer/src/lib/commands/modeling/commands/grid-place.ts),
[rejestr poleceń](../../apps/viewer/src/lib/commands/modeling/builtin.ts) i
[biblioteka podkładów](pdf-vector-annotations.md) pozostają wspólne z trybem Model.
[Rejestracja PDF](../../apps/viewer/src/lib/sustainability/workspace.ts) wyznacza
przekształcenie strony do świata IFC z dwóch punktów, odległości w metrach,
obrotu i rzędnej. Podkład pozostaje w miejscu po zmianie projektu. Po przesunięciu
modelu lub kondygnacji trzeba zweryfikować dopasowanie.

Dane geometryczne przekazywane do obliczeń są w metrach, Z do góry. Podglądy
uwzględniają przejście do Y-up i lokalne przesunięcie renderera. Rozwiązywanie
identyfikatorów oraz odczyt transformacji korzystają z mechanizmów federacji.

## 2. Rozpoznawanie i edytor ścian

[Analiza](../../apps/viewer/src/lib/sustainability/analyse-reference.ts) działa
na zarejestrowanym podkładzie. Dla PDF korzysta z istniejącego mechanizmu
`checkPdfReferenceVectors`. Raport z dekodera Rust/WASM rozróżnia geometrię
wektorową i obrazy. [Odczyt wektorów](../../apps/viewer/src/lib/sustainability/vector-walls.ts)
używa skalibrowanych transformacji ścieżek, grubości kresek oraz par odcinków,
w tym ukośnych. Na stronie CAD obraz służy wyłącznie do wyświetlania i opcjonalnego OCR.
Obszerny obraz osadzony obok ścieżek uruchamia również detekcję rastrową. Przy
pokrywających się odcinkach pierwszeństwo ma geometria wektorowa. Gdy oryginał
jest niedostępny, użytkownik widzi ostrzeżenie o analizie obrazu zastępczego.

[Detektor skanów](../../apps/viewer/src/lib/sustainability/detect-walls.ts) w Web Workerze
szuka poziomych i pionowych pasm, par krawędzi i kreskowania między licami.
[Opcjonalny D-FINE](../../tools/sustainability/PLAN_AI.md) korzysta ze skali
fizycznej do doboru rozdzielczości. Może zastąpić wykryte wąskie wykończenia
jedną grubszą ścianą. Limit edycji wynosi 200 propozycji.
Tekst ma osobną ścieżkę odczytu z PDF oraz lokalnego OCR. Użycie opisu jako
grubości wymaga jawnego wyboru użytkownika. Sam opis nie skaluje podkładu.

[Edytor](../../apps/viewer/src/components/viewer/sustainability/WallReview.tsx)
wstawia warstwę do SVG widoku Plan. Korzysta z osi w znormalizowanych współrzędnych strony. Odległości mierzy
w jej rzeczywistych proporcjach. Łączenie odcinków i rozpoznawanie dwóch lic
to osobne operacje. Przed [zapisem do IFC](../../apps/viewer/src/lib/sustainability/commit-walls.ts)
następuje ponowna kontrola modelu, poziomu, podkładu, wersji i uprawnień.
Partia trafia do jednej transakcji modelowania. Ściany z materiałami otrzymują
`IfcMaterialLayerSet` i `IfcMaterialLayerSetUsage`. Metadane `IfcLite_WallLayers`
zachowują nazwy, grubości i opcjonalną przewodność do analizy z osi.

## 2A. Projekt roboczy

[Implementacja](../../apps/viewer/src/lib/working-project/project.ts)
zapisuje źródła, nakładki zmian, identyfikatory, rozmieszczenie, widoczność,
aktywny poziom, obrazy, dostępne oryginały PDF oraz szkice. Folder ma
`project.ifclite.json`, `previous.ifclite.json` i niezmienne obiekty w
`objects/` oraz `revisions/`. Repozytorium weryfikuje SHA-256 i oczekiwaną
rewizję przed publikacją. ZIP zawiera dostępne odnośniki jako kopie tylko
do odczytu. Łącza do brakujących modeli zachowują metadane. Odzyskanie
poprzedniej rewizji wymaga zapisu do nowego folderu.

[Projekt techniczny](working-project.md) zawiera też pomysły na rozwój.
Automatyczne odzyskiwanie niezapisanych zmian po awarii, równoczesny zapis z wielu
komputerów i synchronizacja nowych zasobów przez VPN pozostają poza tym formatem.
W pokoju współpracy zapis i otwieranie projektu są zablokowane.

## 3. Topologia energetyczna i wymiana z DesignBuilderem

[Adapter źródeł](../../apps/viewer/src/lib/sustainability/analytical-source.ts)
przyjmuje jeden model stref. Pozostałe modele i PDF-y służą do porównania.
Do wyboru są trzy sposoby rekonstrukcji.

- [Osie ścian](../../tools/sustainability/axes.py) po przecięciu i domknięciu
  w granicach tolerancji tworzą wielokąty. Wysokości stref wynikają z kondygnacji,
  ścian lub jawnej wartości zastępczej. Najniższy wybrany poziom stanowi grunt.
  Raport wskazuje pozostałe przerwy, pominięte odcinki i niedopasowane otwory.
- `IfcSpace` korzysta z istniejącego [eksportu HBJSON](../../apps/viewer/src/lib/export/native-energy.ts)
  z uwzględnieniem edycji. Dla mieszanych reprezentacji sprawdź liczbę pominięć.
- [Siatki IfcSpace](../../tools/sustainability/brep_spaces.py) obsługują również
  BRep. Okna i drzwi zewnętrzne wymagają powiązania przez `IfcRelSpaceBoundary`.
  Dla drzwi stykających się z podłogą adapter przesuwa otwór o 0,1 mm w górę
  przy zachowaniu wysokości. Taką korektę sygnalizuje raport.

[Moduł energii](../../tools/sustainability/energy.py) używa Honeybee do kontroli
zamknięcia, kolizji, podziału i dopasowania granic oraz walidacji modelu.
Weryfikuje każdą strefę przez `Cell.ByFaces` i niezależny pomiar `Cell.Volume`
w [TopologicPy 0.9.40](https://pypi.org/project/topologicpy/0.9.40/).
Rozbieżność objętości powyżej tolerancji lub brak zamknięcia przerywa obliczenia.
Wybrana wersja korzysta z `topologic_core==8.0.4` w osobnym środowisku Python 3.12
na Windows. Obowiązują warunki konkretnej wersji TopologicPy (AGPLv3).
Repozytorium nie zawiera binariów tych bibliotek.

Wspólna granica wymaga pokrywających się powierzchni. Przy odstępach między
pomieszczeniami warto porównać wynik z rekonstrukcją po osiach. [Podgląd 3D](../../apps/viewer/src/components/viewer/sustainability/analytical/Preview.tsx)
prezentuje wynik w izolacji albo z warstwami IFC i rysunków. Zmiana źródła
unieważnia eksport. [gbXML 7.03](../../tools/sustainability/gbxml.py) zapisuje
strefy, powłoki, sąsiedztwa, otwory i dostępne warstwy z λ. HBJSON pochodzi
z tego samego modelu. Materiały, warunki gruntowe i parametry cieplne wymagają
oceny przed symulacją. [Import do DesignBuildera](https://designbuilder.co.uk/helpv2025.1/Content/Import_3-D_CAD_Data.htm)
należy potwierdzić w docelowej wersji programu. Testy XML używają opcjonalnie
[oficjalnego XSD](https://gbxml.org/schema/7-03/GreenBuildingXML_Ver7.03.xsd)
pod ścieżką wskazaną przez `GBXML_XSD`.

## 4. Powłoka zewnętrzna CFD

[Adapter źródeł](../../apps/viewer/src/lib/cfd) pobiera trójkąty z zaznaczonych
modeli i uwzględnia położenia w federacji. Po szybkim otwarciu z pamięci
podręcznej odczytuje siatki z lokalnego magazynu przeglądarki (OPFS).
Nowa geometria edytowanego elementu zastępuje jego zapisane części. Jeśli
brakuje oczekiwanych elementów, adapter zatrzymuje analizę i wskazuje potrzebę
ponownego otwarcia pliku. Dane trafiają binarnie do lokalnego procesu Pythona.

Filtry działają niezależnie. Domyślnie `visibleOnly` jest wyłączone, więc ukryte
elementy zaznaczonych modeli też trafiają do analizy. [Filtr detali](../../tools/sustainability/cfd_source.py)
(`filterDetails`, domyślnie włączony) pomija wyłącznie klasy o prefiksach z listy
`EXCLUDED`, m.in. meble, część instalacji, schody i balustrady. Zachowuje
`IfcMember` i `IfcBuildingElementProxy` bez względu na rozmiar. Podgląd pokazuje
osobno liczbę trójkątów ukrytych przez filtry widoku i odrzuconych przez filtr
detali. Raport podaje pominięcia filtra detali według klasy IFC. Nachylenie
ściany ani pole rzutu na płaszczyznę XY nie decydują o jej odrzuceniu.

### Powierzchnie wejściowe i otwory

Generator zachowuje płaszczyzny trójkątów z IFC. Do edycji i przesyłania
współrzędnych używa `Float64` w lokalnym układzie metrycznym IFC z osią Z
do góry. Konwersja do buforów graficznych w podglądzie nie zmienia siatki
przekazywanej do kolejnych operacji.

Przy włączonym **Seal IFC windows and doors** adapter wskazuje element,
w którym osadzono okno lub drzwi, przez jednoznaczne powiązania
`IfcRelFillsElement` i `IfcRelVoidsElement` w obrębie jednego modelu.
Po potwierdzeniu zgodności głębokości i pokrycia obrysów generator zastępuje
wypełnienie łatami na licach elementu. Oba lica mogą mieć różne nachylenia.
Ten krok działa niezależnie od limitu rozpiętości. Niedopasowane wypełnienia
pozostają wśród powierzchni wejściowych.

[Naprawa geometryczna](../../tools/sustainability/cfd_patches.py) działa
również bez klas IFC i informacji o otworach. Po połączeniu wierzchołków
o identycznych współrzędnych program szuka prostych pętli wolnych krawędzi.
W grubej przegrodzie otwór przelotowy może mieć wyłącznie krawędzie połączone.
Dlatego generator wykrywa też wewnętrzne obrysy na prawie płaskich
powierzchniach, nawet złożonych z osobnych elementów. W obu przypadkach
mierzy dłuższy bok prostokąta o najmniejszym polu obejmującego obrys w jego
płaszczyźnie. Domyślny limit to 1 m. Zero wyłącza oba testy rozmiaru.
Rzut na płaszczyznę lokalną służy do analizy obrysu i triangulacji.
Łata korzysta z istniejących wierzchołków 3D.

### Wydzielanie powierzchni zewnętrznych

[Generator](../../tools/sustainability/cfd.py) wybiera wariant po przygotowaniu
siatki i załataniu wolnych brzegów. Pole `diagnostics.extraction` identyfikuje
aktualny etap [wyznaczania powłoki](../../tools/sustainability/cfd_exterior.py).

- Do 25 000 trójkątów włącznie, gdy siatka nie ma wolnych brzegów,
  `source-faces` korzysta z `outer_hull` z modułu
  `igl.copyleft.cgal` w libigl. Dzieli trójkąty na przecięciach i zachowuje
  powierzchnie przylegające do nieograniczonej przestrzeni zewnętrznej.
  Przy wykrytym przecięciu stosuje tymczasową siatkę 10 µm, aby usunąć
  numeryczne szczeliny na stykach. Punktom wyniku w odległości do 9 µm
  od wierzchołka źródłowego przywraca współrzędne najbliższego wierzchołka.
  Nowe punkty cięcia mogą zachować odchyłkę wynikającą z zaokrąglenia.
  Następnie szuka otworów w płaskich fragmentach powłoki. Po dodaniu łat
  ponownie wyznacza powierzchnie zewnętrzne.
- Powyżej 25 000 trójkątów lub przy wolnych brzegach program sprawdza otwory na przygotowanej siatce
  i tworzy edytowalny podgląd `exposed-components`. Funkcja
  `igl.embree.line_mesh_intersection` sprawdza pierwsze trafienia promieni
  kierowanych z zewnątrz ku środkom trójkątów z obu stron wzdłuż normalnych.
  Dodatkowe próby biegną równolegle z sześciu stron i ośmiu naroży obwiedni,
  niezależnie od kamery. Trafienie zachowuje całą grupę trójkątów połączoną
  przez krawędzie z dokładnie dwoma przyległymi trójkątami. Współrzędne
  wynikowe pochodzą z siatki. Siatki próbkowania służą wyłącznie do wyboru
  powierzchni.

W mniejszych siatkach z wolnymi brzegami i przecięciami program sprawdza,
czy wolne brzegi pozostałyby po podziale krawędzi w punktach styku.
Pozwala to rozpoznać styk łaty ze środkiem dłuższej krawędzi i zachować
widoczne płaty, które nie ograniczają zamkniętej objętości.

[Gesler i współautorzy (2026)](https://isprs-annals.copernicus.org/articles/XII-4-W1-2026/153/2026/)
opisują wykorzystanie pierwszych trafień do identyfikacji widocznych
powierzchni IFC przy porównaniu ze skanami. W naszym zastosowaniu skończona
liczba prób może pominąć głęboką wnękę. Widoczny fragment może zachować
całą część sięgającą do wnętrza. Widoczność nie dowodzi szczelności.
`visibilityHits` liczy trafione trójkąty, a `occludedTriangles` liczy
trójkąty odrzucone przy wyborze grup.

### Diagnostyka i edycja podglądu

W **Repair holes** [analizator](../../apps/viewer/src/components/viewer/cfd/preview-boundaries.ts)
liczy wystąpienia par indeksów w bieżącej siatce. Jeden trójkąt przy krawędzi
oznacza wolny brzeg, co najmniej trzy oznaczają styk niezgodny z wymaganiami
powłoki. **Find open edges** przybliża grupy wolnych krawędzi połączonych
wspólnymi wierzchołkami. Najpierw pokazuje płaskie pętle do 256 krawędzi
bez wykrytego wypełnienia po stronie wewnętrznej, od największego pola.
**Select rim** zaznacza taką pętlę i wysyła ją do sprawdzenia. Pozostałe
grupy, w tym rozgałęzienia, są uporządkowane według sumy długości krawędzi.

[Ręczna naprawa](../../tools/sustainability/cfd_manual.py) przyjmuje od 2
do 256 krawędzi na siatce do miliona trójkątów. Viewer wysyła siatkę i pary
indeksów wierzchołków do `/v1/cfd` z operacją `propose`. Otrzymuje trójkąty
łaty i numery trójkątów do usunięcia. Program może zamknąć wolny brzeg,
połączyć ciągi krawędzi albo zamknąć oba lica otworu przelotowego i usunąć
ościeże. **Connect only selected edges** ogranicza naprawę do wskazanych
krawędzi. Wybór krawędzi zajętych przez dwa trójkąty może utworzyć łatę
roboczą (`sheet`) i styk trzech powierzchni wymagający dalszego oczyszczenia.
Gdy ościeże kończy się wolnym brzegiem, tryb automatycznego doboru obrysu
może zaproponować taką łatę na jednym licu, zachowując istniejące ościeże.
**Apply patch** zleca operację `repair`, która ponownie wyznacza łatę
i sprawdza całą zmienioną siatkę. Limit automatycznego łatania tu nie obowiązuje.

Oba polecenia oczyszczania wysyłają bieżący podgląd wraz z przyjętymi łatami
w operacji `clean`. **Remove hidden faces** dla `exposed-components`
zawęża grupowanie do niemal współpłaszczyznowych trójkątów (`exposed-panels`).
To może odsłonić wolne brzegi.

**Split intersections** rozcina trójkąty wzdłuż przecięć. Przy `exposed-panels`,
po edycji `split-faces` oraz przy wolnych brzegach funkcja
`remesh_self_intersections` z opcją
`stitch_all=True` zachowuje fragmenty każdej powierzchni (`split-faces`).
Program sprawdza, czy wszystkie trójkąty wejściowe mają odpowiedniki po
podziale, po czym usuwa duplikaty i trójkąty zdegenerowane. Dzięki temu
otwarta elewacja może pozostać w podglądzie mimo braku zamkniętej bryły.
Dla zamkniętej siatki po edycji `source-faces`
program stosuje `outer_hull` do wydzielenia zewnętrznych
powierzchni. Pole `cleanedAtRepair` zapisuje liczbę napraw w chwili
oczyszczania. Kolejny podział `source-faces` lub `split-faces` wymaga
przyjęcia nowej łaty. Operacja może przekroczyć sześć minut. Po błędzie
pozostaje poprzedni podgląd.
Po udanej zmianie historia umożliwia cofnięcie do ośmiu kroków w ramach limitu
pamięci. Zamknięcie podglądu usuwa historię. Oryginalny IFC pozostaje bez zmian.

### Kontrola przed eksportem

[Walidacja](../../tools/sustainability/cfd.py) sprawdza krawędzie, otoczenie
wierzchołków, orientację, dodatnią objętość, trójkąty zdegenerowane
i samoprzecięcia. Po pozytywnym wyniku sprawdza również reprezentację
`Float32` używaną przez STL, jeśli współrzędne uległy zmianie. Pole
`stlPrecisionError` pozwala rozpoznać błąd powstały przy tej konwersji.
Rozłączne, poprawnie zamknięte bryły mogą oznaczać osobne budynki
lub brakujący fragment elewacji. Samo ostrzeżenie nie blokuje STL.

Po zatwierdzeniu łaty lub wyczyszczeniu zaznaczenia **Save mesh (OBJ)**
i **Save geometry report** umożliwiają zapis siatki oraz diagnostyki nawet
po wykryciu błędów. **Export STL** wymaga pozytywnego wyniku kontroli.
Po aktualizacji trzeba [zainstalować zależności i ponownie uruchomić serwer](../../LOCAL_DEVELOPMENT.md).
[Opis algorytmu i limitów](../../tools/sustainability/CFD.md) zawiera też
metodę porównania nachylenia ścian w modelu i wyeksportowanym STL.

## Uruchamianie i odbiór

[Serwer lokalny](../../tools/sustainability/server.py) słucha wyłącznie na
`127.0.0.1:8766`. Przyjmuje ograniczone zadania z dozwolonych lokalnych
adresów viewera i zleca je osobnym procesom z limitem czasu. Nie wystawiaj
go jako serwera VPN. [Zaproszenia i współpraca](../guide/local-vpn-collaboration.md)
korzystają z dotychczasowej infrastruktury.

Scenariusze w `tests/e2e/sustainability-*.e2e.spec.ts` obejmują rejestrację PDF,
korektę ścian, zapis i ponowne otwarcie projektu, podgląd oraz pobieranie plików.
Włącz `IFC_LITE_AI_E2E=1` i `IFC_LITE_ANALYSIS_E2E=1` przy uruchomionych usługach.
Testy w przeglądarce wymagające diagnostyki ze źródeł uruchamiaj przez
`PLAYWRIGHT_PORT=5173` na serwerze deweloperskim. Do testu CFD na innym modelu podaj ścieżkę w `IFC_LITE_CFD_FIXTURE`. Test z własnym skanem opisano
w [instrukcji D-FINE](../../tools/sustainability/PLAN_AI.md).

## 5. Plan dalszych prac

Stan rozpoznania z 17 grudnia 2026 r. Poniższe zadania są do wdrożenia.
Pierwszy scenariusz odbioru to prośba do agenta „Sprawdź otwarty model przed
analizą energii, pokaż podejrzane elementy i zaproponuj wyłączenia”.
Ten sam raport ma być dostępny bez czatu. Praca na jednym komputerze ma
działać bez konta w usłudze tunelowej i bez udostępniania projektu.

| Kolejność | Zadanie dla kolejnego agenta | Zależność |
| --- | --- | --- |
| P0.1 | Udostępnić istniejący MCP w paczce Windows i sprawdzić odczyt karty | Samodzielne |
| P0.2 | Dodać kontrolę danych i jawny zakres analizy w UI oraz MCP | UI można zacząć równolegle z P0.1 |
| P0.3 | Uruchamiać skrypty CPython napisane przez agenta na aktualnych danych | P0.1, wspólne identyfikatory i raport z P0.2 |
| P1 | Odciążyć interfejs, ujednolicić geometrię i porównać wyniki energetyczne | Pomiar od razu, porównania na zakresie z P0.2 |
| P2 | Sprawdzić konstrukcję, zapis wyników do folderu i prywatny HTTPS | Niezależne próby po lokalnym odbiorze, każda osobno |

### P0.1. Agent w otwartej karcie

Wykorzystać [MCP IFC Lite](../guide/mcp.md), [operacje viewera](../guide/viewer-operations.md)
i [plan automatyzacji](viewer-automation-plan.md). W sprawdzonej paczce Windows
[program startowy](../../scripts/windows-run.py) uruchamia viewer i analizy.
Brakuje gotowego CLI MCP i środowiska Node. Przygotować opcjonalny lokalny
pakiet ze zgodnymi wersjami, diagnostyką i konfiguracją klienta. Klient MCP
uruchamia proces przez stdio. Zwykłe otwarcie programu pozostaje bez zmian.

Przykład parametrów dla klienta po zbudowaniu repozytorium, z katalogu głównego.
Adres ma odpowiadać rzeczywistemu adresowi karty. Jako katalog wymiany wybrać
pusty folder przeznaczony dla konkretnego projektu.

```powershell
node packages/mcp/dist/cli.js --bridge --read-only --bridge-viewer-url http://127.0.0.1:5173 --allow "C:\IFC\Wymiana"
```

1. Agent wywołuje `bridge_status`. Użytkownik potwierdza jednorazowe parowanie
   w **Sources → Local agent** w odpowiedniej karcie. Pokazać stan, zakres
   dostępu, możliwość rozłączenia i informację o danych zwracanych agentowi.
   Lokalny transport nie wyklucza przekazania wyników dostawcy modelu językowego.
2. Odczytać `tab_model_list`, jawnie wybrać `model_id`, sprawdzić `tab_query_entities`
   ze stronicowaniem. Dla dużych zbiorów agregować w karcie. Przez
   `tab_viewer_operation_inspect` działa już [`script.analyze`](../../apps/viewer/src/lib/agent-tools/operations/coordination-script-session.ts)
   z uprawnieniem do zapytań. Agent może więc tworzyć nowe kontrole bez osobnego
   przycisku dla każdej reguły. Przykładowe wyrażenie do sprawdzenia liczby
   belek to `bim.query.byType('IfcBeam').length`. Obecny `tab_model_audit`
   sprawdza tylko braki `GlobalId` i `Name`.
3. W sesji dopuszczającej zmiany, po zgodzie w karcie, wykorzystać
   `tab_viewer_operation_execute` i operacje `script.create`, `script.replace`,
   `script.save`, [`script.execute`](../../apps/viewer/src/lib/agent-tools/operations/coordination-script-run.ts)
   dla JS/TS. Sprawdzać oddzielnie rewizję modelu i edytora. Nie nadpisywać
   szkicu. Samodzielny `script_run` wykonuje JavaScript w QuickJS na modelu
   serwera. `script_run_mutate` nie zapewnia atomowego wycofania po błędzie.

**Sprawdzone lokalnie na MCP 0.40.0.** Zewnętrzny Python po stdio odczytał
przez most w trybie odczytu 142 balustrady, 44 grupy i 201 przestrzeni
z otwartego Snowdon Towers Sample Architectural. Wynik skryptu w karcie był
identyczny. W Structural zapytanie w karcie i osobny klient Python z
`script_run` na pliku zwróciły 917 belek, 54 słupy i 108 płyt, zgodnie ze STEP.
Przy odbiorze paczki powtórzyć test bez środowiska deweloperskiego, także
z niezapisaną zmianą, dwoma modelami o tych samych numerach encji, odmową
edycji, rozłączeniem i otwarciem innego modelu.

### P0.2. Kontrola przed analizą

- Najpierw odczytać metadane. Łączyć klasę IFC, `PredefinedType`, `ObjectType`,
  `Name`, definicję typu, właściwości wystąpienia i typu, materiały oraz
  [przynależność do grup](../../packages/parser/src/on-demand-relationships.ts).
  Wzorce PL/EN, np. „balustr”, „poręcz”, „railing”, „handrail”, mają być
  edytowalne. Zwracać dopasowane pole, wartość, regułę, poziom pewności i skutek
  dla danej analizy. Brak `LoadBearing` oznacza nieznaną nośność.
- Jeden wynik na element ze wszystkimi powodami. Powiązać go z modelem,
  lokalnym `expressId`, dostępnym `GlobalId`, rewizją, kondygnacją i położeniem.
  Oddzielić przypadki wymagające decyzji od błędów blokujących poprawny eksport.
  Po zgodzie użyć `selection.replace` lub `visibility.isolate` do pokazania
  trafień. Przywracać poprzedni widok. Ukrycie nie zmienia zakresu obliczeń.
- Decyzje „zachowaj / wyłącz z tej analizy / sprawdź później” stosować także
  grupowo. Zachować źródłowy IFC. Zapisać w projekcie profil analizy, wersję
  reguł i wyjątki. Po zmianie źródła, położenia lub edycji sprawdzić powiązania
  ponownie. UI, MCP, obliczenia i eksport korzystają z tej samej zatwierdzonej
  listy. Porównać liczbę i powierzchnię stref przed zmianą i po niej.
- Dla energii sprawdzić podwójne przestrzenie, granice, luki, kolizje,
  otwory i elementy rozdzielające. Balustrada może służyć do zacienienia.
  Dla konstrukcji osobno zgłaszać brak danych o nośności, nieobsługiwaną
  geometrię, swobodne końce i domniemane podpory. `IfcMember` może być nośny.

**Próba odbiorowa na Snowdon Architectural.** Wzorzec w `Name` znalazł 142
z 142 `IfcRailing` i grupę „Bandstand Balustrade” z pięcioma z nich.
Nie liczyć ich podwójnie. Dodać kontrprzykłady z mylącą nazwą i pustym polem.
Spośród 201 `IfcSpace` tylko 100 miało relacje `IfcRelSpaceBoundary`.
Pozostałe 101 należało do grup „Gross Building” (14) i „Rentable” (87).
W próbie eksportu do HBJSON trafiło 108 stref, w tym 90 z tych grup.
Każda ze 136 kolidujących par zawierała co najmniej jedną taką strefę.
Zaproponować oddzielny zakres powierzchni rozliczeniowych,
powtórzyć kontrolę po wyborze i wykazać pominięcia na drodze IFC → HBJSON.
Nazwy grup i te liczby dotyczą konkretnego pliku.

### P0.3. Własne skrypty Python w sesji projektu

**Wymagany wynik.** Agent pisze skrypt do nowego pytania, np. „znajdź strefy
rozliczeniowe przecinające pomieszczenia, pogrupuj według piętra i pokaż
źródła”. Użytkownik może obejrzeć kod, zapisać go i uruchomić ponownie.
Dziś [klient Python](https://github.com/modelcontextprotocol/python-sdk/blob/main/docs/client/transports.md)
może wywoływać narzędzia MCP. Wbudowanego wykonawcy CPython brakuje.
[Serwis analiz](../../tools/sustainability/server.py) na porcie 8766 obsługuje
tylko OCR, AI, energię i CFD. Zachować te ograniczenia.

1. Rozszerzyć istniejący MCP i UI o lokalne zadanie z podglądem źródła,
   wejść i uprawnień, uruchomieniem, statusem, anulowaniem i odbiorem wyniku.
   Zgoda dotyczy skrótu kodu, danych, rewizji i uprawnień. Zmiana któregokolwiek
   z nich wymaga ponownego potwierdzenia. Nazwy i opisy z IFC są danymi.
2. Domyślnie przekazać tylko potrzebne kolumny i identyfikatory. Do obliczeń
   geometrycznych przygotować migawkę bieżącej karty z niezapisanymi zmianami
   i transformacją modelu. Wykorzystać producenta [`exports.modelStep`](../../apps/viewer/src/lib/agent-tools/operations/model-step.ts)
   z właściwym schematem, `apply_mutations: true`, `include_geometry: true`,
   `visible_only: false` i `section_mode: "whole"`.
   Sprawdzić mapowanie ID po eksporcie oraz IFCZIP. Przy braku pełnego źródła
   wyjaśnić ograniczenie. Duży model może przekroczyć [limit artefaktów](../../apps/viewer/src/lib/agent-tools/operations/artifacts.ts).
   Przekazywać lokalnie strumień do procesu, agentowi tylko uchwyt i podsumowanie.
3. Uruchamiać odrębny proces z przypiętymi zależnościami. Wykorzystać
   [`ifclite_geom`](../../rust/python/README.md) z Rust przez PyO3 po sprawdzeniu
   dostępności zgodnego pakietu na Windows. Najpierw `entity_data`, potem
   `geometry_data_buffers` tylko dla wymaganych ID. Zbadać izolację na poziomie
   systemu, np. [AppContainer](https://learn.microsoft.com/en-us/windows/win32/secauthz/appcontainer-isolation).
   Samo `venv`, osobny proces ani `--allow` nie zapewniają izolacji kodu.
   Bez niej wyłączyć uruchamianie własnych skryptów. Zapewnić odczyt migawki,
   prywatny katalog tymczasowy, brak sieci, sekretów i instalacji pakietów,
   limity czasu, pamięci i wyniku oraz zakończenie całego drzewa procesów.
4. Zwrócić raport, identyfikatory i ewentualne propozycje operacji. Po kontroli
   aktualności i uprawnień pokazać różnice w karcie. Oddzielnie zatwierdzić
   zmianę zakresu lub edycję IFC. Dla obsługiwanych edycji wykorzystać
   `changeSets.import` i istniejący przegląd zmian. Wymagać możliwości cofnięcia.
   Testować odrzucenie starej rewizji, odczytu poza zakresem i połączenia
   sieciowego, przerwanie pętli oraz brak zmian po błędzie.

### P1.1. Wspólna geometria i płynność pracy

- **Jedno źródło danych.** Zachować ładowanie przez `useIfcLoader.loadFile`.
  Dzielić identyfikatory, jednostki, transformacje, poziomy, osie, profile,
  grubości, otwory i informacje o pochodzeniu. Liczyć w metrach, Z-up, f64
  ze wspólnym lokalnym początkiem. Sprawdzić [ekstrudowane profile](../../rust/processing/src/analytic_export.rs)
  i [wspólne ściany](../../rust/processing/src/spatial_topology.rs) w Rust.
  Przekazać początek układu z eksportera zamiast ponownego wyznaczania go
  w [adapterze podglądu](../../apps/viewer/src/lib/sustainability/analytical-frame.ts).
  Osobno wyznaczać strefy i warunki brzegowe oraz pręty, płyty, węzły i podpory.
- **Najpierw ograniczyć pracę.** [Pobieranie osi](../../apps/viewer/src/lib/sustainability/analytical-source.ts)
  obciąża wątek UI przed wysłaniem zadania do Pythona.
  [Ekstraktor](../../packages/create/src/in-store/extract-walls.ts) uwzględnia
  m.in. `IfcRailing`, `IfcMember` i `IfcPlate`. Zastosować zatwierdzony zakres
  przed odczytem BRep. [Obrys](../../packages/create/src/in-store/extract-walls-footprint.ts)
  policzyć raz dla osi i grubości. Wykorzystać [Web Worker](../../apps/viewer/src/lib/workers/one-shot-worker.ts)
  i [przekazanie źródła](../../apps/viewer/src/lib/overlay-parse/source-handoff.ts)
  z postępem, anulowaniem i odrzuceniem nieaktualnego wyniku.
- **Porównać obrysy.** Na tej samej próbce osi Snowdona, przy domykaniu
  0,15 m i minimalnym polu 0,05 m², [TypeScript](../../packages/create/src/in-store/auto-space-detect.ts)
  i [Rust/WASM](../../rust/wasm-bindings/src/api/space_plate.rs) wykryły po
  188 obrysów, a [Shapely](../../tools/sustainability/axes.py) 151.
  Po pominięciu balustrad Rust wykrył 178, Python 141. Porównać z ręcznie
  sprawdzonym piętrem, uwzględnić szyby, otwory, pola, źródła krawędzi i
  sąsiadów. Sama liczba obrysów nie przesądza o poprawności.
- **Odbiór wydajności.** Na obu Snowdonach oddzielić wczytanie, przygotowanie
  danych, kopiowanie, obliczenia, podgląd i zapis. Mierzyć też blokady interfejsu
  i szczyt pamięci. Porównać bazę i zmianę na tych samych wejściach w świeżej
  karcie według [zasad pomiaru](../../scripts/perf/README.md). Sprawdzić zgodność
  wyników i reakcję na anulowanie. Dalszy kod przenosić do Rust po wskazaniu
  kosztownego etapu i potwierdzeniu zysku w całym zadaniu.

### P1.2. TopologicPy jako dodatkowa kontrola

Zachować Honeybee do energii i kontrolę pojedynczych objętości z sekcji 3.
[Homemaker](https://github.com/brunopostle/homemaker-addon#roadmap) generuje
z uproszczonej geometrii zarówno dane konstrukcyjne IFC, jak i granice cieplne
drugiego poziomu. [Zero Consulting na LinkedIn](https://es.linkedin.com/posts/zero-consulting_topologicpy-ifcopenshell-openbim-activity-7143231077824839680-DyJ-)
opisuje prototyp takich granic w TopologicPy. [OSArch](https://community.osarch.org/thread/109)
i [forum Ladybug](https://discourse.ladybug.tools/t/revit-room-boundaries-to-zones/7536)
pokazują problemy z geometrią wejściową i odstępami po grubościach ścian.
[TopologicPy MCP](https://github.com/Adventurous-Systems/topologicpy_MCP)
dostarcza przykłady operacji na topologii. Do integracji z kartą wystarczy
rozszerzać obecny MCP IFC Lite.

1. Utrzymać [kontrolę kolizji](https://www.ladybug.tools/honeybee-core/docs/honeybee.model.html#honeybee.model.Model.check_room_volume_collisions)
   przed parowaniem. [Podział ścian](https://www.ladybug.tools/honeybee-core/docs/honeybee.room.html#honeybee.room.Room.intersect_adjacency)
   może usuwać otwory na przecięciach. Przetestować przypisywanie okien i drzwi
   po podziale, a dla gotowego HBJSON zachowanie ich liczby i pól.
   [Eksporter Rust](../../rust/export/src/adjacency.rs) dopuszcza odstęp
   na grubość ściany. Sprawdzić, które pary przetrwają `overwrite=True`
   w Honeybee, osobno raportować nieoczekiwane luki.
2. W lokalnym procesie sprawdzić `CellComplex.ByCells` i `InternalFaces`
   tylko dla podejrzanych grup. Całą grupę przesunąć o ten sam wektor.
   Obecne `room.min` dla każdej bryły z osobna zniszczyłoby ich wzajemne
   położenie. Porównać pola, objętości i powiązania komórek z `IfcSpace`.
   Brak wyniku, rozcięcie lub dodatkowa komórka wymagają wyjaśnienia.
3. Powtórzyć próbę dwóch brył 4 × 3 × 3 m. Dla pełnej ściany, przesunięcia
   o 1 m wzdłuż ściany i wspólnego stropu obie biblioteki dały odpowiednio
   9, 6 i 12 m². Przy szczelinie 0,2 m Honeybee nie zgłosiło błędu zamknięcia,
   TopologicPy nie zbudowało kompleksu. Nakładanie o 0,2 m dało trzecią
   komórkę 1,8 m³. To konflikt do zgłoszenia. Powtórzyć też dla szczeliny
   1 mm przy jawnych tolerancjach, dużych współrzędnych i na fragmencie IFC.
4. Plik topologii traktować jako opcjonalny wynik pochodny. W próbie BREP
   i JSON na 0.9.40 geometria wróciła, ale z komórek nie odczytano `GlobalId`.
   Przechowywać osobno mapę źródeł, wersję, transformację i tolerancje.
   [Format TPY v2](https://topologicpy.readthedocs.io/en/latest/topologicpy.Topology.html#topologicpy.Topology.Topology.ExportToTPY)
   opisuje nowsze API. Lokalna wersja nie ma `ExportToTPY`. Przed zmianą
   zależności sprawdzić odtworzenie identyfikatorów i warunki dystrybucji.

### P2. Osobne próby po odbiorze lokalnym

**Konstrukcja.** Zachować [reguły Derive analytical](../../packages/create/src/in-store/structural-derive-types.ts).
Na Snowdonie operacja **Derive and review** blokowała interfejs.
Trwałego zawieszenia nie odtworzono.
[Podgląd](../../apps/viewer/src/lib/actions/structural-derive-review.ts) buduje plan,
wykonuje pełny zapis na kopii do obliczenia liczników i ponownie stosuje plan
przy zatwierdzeniu. Próba objęła podgląd, bez **Apply**. Porównać z
[`derive-structural --dry-run`](../../packages/cli/src/commands/derive-structural.ts).
Sprawdzić tańsze liczenie rekordów lub próbę w tle, zachowując zgodność liczb,
walidację rewizji, atomowy zapis i cofanie. W Structural zbadać pominięte
486 z 917 belek, zwłaszcza wieloczęściowe reprezentacje. Raportować założenia
o nośności i podporach oraz brak połączeń elementów powierzchniowych.
[Przykład Wassima Jabiego](https://www.linkedin.com/posts/wassim_topologicpy-ifc-graph-activity-7397248657240051712-eOmG)
uzasadnia próbę rozróżnienia styku i przenikania belki ze słupem.
Sam styk geometryczny nie dowodzi połączenia nośnego. Model wymaga oceny konstruktora.

**Folder projektu.** Po uruchomieniu Pythona umożliwić wybór plików wejściowych
i zatwierdzenie zapisu skryptu lub raportu pod nową nazwą w katalogu wymiany.
Zapis wykonuje program po sprawdzeniu ścieżki, także dowiązań i punktów
ponownej analizy Windows. Chronić manifesty, `objects/`, `revisions/` i pliki
źródłowe. Ogólny dostęp do systemu plików Windows pozostaje poza pierwszą wersją.

**Udostępnianie.** Do oglądania przez człowieka użyć [pokoju przez VPN](../guide/local-vpn-collaboration.md)
z rolą `viewer`. Dla zdalnego agenta przetestować prywatny Microsoft Dev Tunnel.
[CLI wyklucza](../../packages/mcp/src/cli-args.ts) jednoczesne `--bridge`
i `--transport http`. Sam HTTP na `127.0.0.1:8765` pracuje na modelach ładowanych
przez `model_load`. Tunel do tego portu nie zapewni dostępu do otwartej karty.

- Zaplanować oddzielną bramę Streamable HTTP na `127.0.0.1` z trasą `/mcp`.
  Po zgodzie użytkownika brama odczytuje wybrane dane przez lokalny most
  stdio lub pracuje na wskazanej migawce. Jedna sesja na użytkownika i projekt.
  Udostępnić tylko jawnie wybrane zapytania i raporty. Wymusić to przy
  wywołaniu na serwerze. Zablokować dowolne skrypty, ogólne wykonanie
  operacji, ścieżki, eksporty, zmianę modelu i zapis. [`--read-only`](../../packages/mcp/src/auth/scope.ts)
  nadal pozwala na eksport. Nie wystawiać viewera, WebSocketu mostu ani portu 8766.
- Po przygotowaniu bramy zweryfikować [prywatny tunel](https://learn.microsoft.com/en-us/azure/developer/dev-tunnels/cli-commands).
  Na Windows po `devtunnel user login` uruchomić `devtunnel host -p <port-bramy>`
  tylko na czas sesji. Bez dostępu anonimowego. W osobnym terminalu
  `devtunnel token <id> --scopes connect` daje token połączenia.
  [Microsoft kończy TLS na wejściu do usługi](https://learn.microsoft.com/en-us/azure/developer/dev-tunnels/security).
  Przekazywać jedynie niezbędne wyniki. Zakończenie sesji ma zatrzymać tunel.
- Przykład przyszłej [konfiguracji Codex](https://developers.openai.com/codex/config-reference/).
  `IFCLITE_TUNNEL_HEADER` zawiera `tunnel ` i token połączenia. Osobny
  `IFCLITE_MCP_TOKEN` zawiera token bramy. Nie zapisywać sekretów w projekcie.

```toml
[mcp_servers.ifclite_review]
url = "https://<adres-z-devtunnel>/mcp"
bearer_token_env_var = "IFCLITE_MCP_TOKEN"
env_http_headers = { "X-Tunnel-Authorization" = "IFCLITE_TUNNEL_HEADER" }
```

Sprawdzić oba nagłówki niezależnie, reguły [Host i Origin](../../packages/mcp/src/transport/http.ts),
odrzucenie wywołań spoza listy, izolację dwóch projektów i utratę dostępu
po rozłączeniu. Nie zakładać obsługi dodatkowego nagłówka w każdym kliencie.
Dla klientów wymagających [OAuth MCP](https://modelcontextprotocol.io/specification/latest/basic/authorization)
osobno sprawdzić wykrywanie serwera autoryzacji i odbiorcę tokenu.
Dla ChatGPT alternatywą do oceny jest [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)
do tej samej ograniczonej bramy. Konfiguracja zdalna wymaga osobnego testu.
