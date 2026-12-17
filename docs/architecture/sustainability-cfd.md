# Sustainability i CFD w lokalnym viewerze

[Instrukcja na Windows](../../LOCAL_DEVELOPMENT.md) prowadzi od pierwszego
rzutu do kontroli wyników. Obie zakładki używają zwykłego viewera. Pliki IFC
otwiera `useIfcLoader.loadFile(file, target)`, również podczas odtwarzania
projektu. IFC Lite odpowiada za odczyt i geometrię IFC. Podglądy w głównym obszarze pracy nie
modyfikują źródeł. Nowe operacje nie wymagają czatu ani zmian w MCP.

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

[Adapter źródeł](../../apps/viewer/src/lib/cfd) pobiera wybrane modele,
z uwzględnieniem ich położeń i opcjonalnie filtrów widoczności. [Generator](../../tools/sustainability/cfd.py)
wyznacza górne i dolne płaszczyzny obwiedni, upraszcza obrysy i odtwarza
pionowe powierzchnie między nimi. Transport binarny zastępuje tablice JSON.
Budynki z kondygnacjami nad otwartym przejazdem wymagają weryfikacji, ponieważ
metoda łączy skrajne wysokości w danym punkcie rzutu. Kontrola krawędzi i orientacji warunkuje eksport STL.
Raport JSON przechowuje m.in. początek układu, założenia i wynik kontroli.
Przed siatkowaniem należy ocenić prześwity i sprawdzić samoprzecięcia.
[Algorytm i limity](../../tools/sustainability/CFD.md) opisują wpływ skali uproszczenia.

Przy wyborze metody porównaliśmy [exterior-shell](https://github.com/Asem-D/exterior-shell),
który klasyfikuje elementy IFC i składa powierzchnie do wizualizacji GIS, oraz
[IFC Building Envelope Extractor](https://github.com/tudelft3d/IFC_BuildingEnvExtractor)
z TU Delft, który oferuje kilka poziomów szczegółowości i wykorzystuje woksele
między innymi do filtrowania. W viewerze rozdzielamy wybór źródeł, odtworzenie
powierzchni z płaszczyzn i kontrolę gotowej triangulacji. Obliczenia wykonuje
lokalny proces. Żaden z tych dwóch projektów nie jest zależnością aplikacji.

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
