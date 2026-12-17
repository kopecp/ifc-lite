# Sustainability i CFD — lokalny zakres rozbudowy

Audyt z 17 grudnia 2026 obejmuje lokalną rozbudowę pełnego viewera.
[Uruchamianie i pierwszy projekt](../../LOCAL_DEVELOPMENT.md) opisuje obsługę
wdrożonego etapu. Są już dostępne propozycje ścian z rzutów. Następny krok to
[zapis projektu roboczego](working-project.md), wspólny dla obu zakładek.
Eksport gbXML i generator powłoki pozostają w planie.

## Istniejące elementy do ponownego użycia

| Potrzeba | Stan w repozytorium | Punkt integracji |
| --- | --- | --- |
| Projekt i wiele modeli | Istniejące tworzenie, ładowanie i federacja | Każdy import przez `useIfcLoader.loadFile(file, target)` |
| Osie projektowe | Rysowanie prostokątnego `IfcGrid`, rozstaw, etykiety, przyciąganie do osi | [`grid.place`](../../apps/viewer/src/lib/commands/modeling/commands/grid-place.ts) |
| Poziomy | Zarządzanie kondygnacjami i rzędnymi | [`StoreyManager`](../../apps/viewer/src/components/viewer/model/storeys/StoreyManager.tsx) |
| Podkład PDF | Strona, kalibracja, osadzenie na rzędnej kondygnacji, odrysowywanie w Plan i Split | [Płaszczyzna](../../apps/viewer/src/lib/sustainability/workspace.ts), [podkład rzutu](../../apps/viewer/src/components/viewer/plan/PlanReferenceLayer.tsx), [kontrakt PDF](pdf-vector-annotations.md) |
| Modelowanie | Istniejące polecenia ścian, płyt, otworów i pomieszczeń | [Rejestr poleceń](../../apps/viewer/src/lib/commands/modeling/builtin.ts) |
| Model energetyczny | HBJSON z objętości `IfcSpace` oraz DFJSON z obsługiwanych płyt pomieszczeń | [Eksport energii](../../apps/viewer/src/lib/export/native-energy.ts), [przewodnik eksportu](../guide/exporting.md) |

Wektory PDF tworzą adnotacje. Podkład pozostaje w układzie świata IFC.
Edytowalny rzut wyświetla go po zatwierdzeniu, jeśli wszystkie narożniki
leżą na poziomie posadzki z tolerancją 0,1 mm. Zmiana wysokości narzędzia,
np. przy rysowaniu dachu, zachowuje widoczność podkładu. Po zmianie rzędnej
kondygnacji lub położenia modelu trzeba ponownie dopasować podkład.

HBJSON korzysta z bieżących zmian modelu i raportuje pominięte przestrzenie.
Modele zawierające same ściany wymagają wcześniejszego utworzenia `IfcSpace`.
Zakres eksportera obejmuje cały wybrany model. Eksport jednego modelu
analitycznego z federacji wymaga osobnego określenia zakresu i walidacji.
Należy zachować istniejące ograniczenia źródła i silnika geometrii.
Właściwości cieplne części materiałów są obecnie szacowane na podstawie ich nazw
([źródło](../../rust/export/src/hbjson.rs)) i wymagają weryfikacji.

## Etap 1 — ręczny przepływ Sustainability

Pierwszy etap grupuje istniejące operacje w zakładce Sustainability.

1. Utworzyć projekt/model albo wybrać istniejący model docelowy.
2. Utworzyć poziomy i ustawić aktywną kondygnację/płaszczyznę pracy.
3. Narysować siatkę osi, nadać rozstawy i sprawdzić jednostki.
4. W Appearance wybrać stronę PDF, skalibrować znany odcinek i umieścić podkład.
5. Ręcznie odrysować ściany, płyty, otwory i zamknięte przestrzenie `IfcSpace`.
6. Wyeksportować model IFC oraz HBJSON i sprawdzić raport przestrzeni.

Przyciski uruchamiają istniejące polecenia i panele, zachowując uprawnienia,
Undo/Redo oraz wybór modelu. Obsługę poziomów i import PDF zapewniają wspólne moduły.
Zakładka CFD udostępnia dodawanie i inspekcję modeli, zmianę położenia,
zapis ustawień federacji i eksport geometrii źródłowej IFC lub GLB.

Nowy model analityczny i eksport gbXML należą do
kolejnych etapów z osobnymi kryteriami odbioru. Obliczenia i generowanie siatki
CFD pozostają poza zakresem.

## Etap 2 — propozycje ścian z PDF

W obu przypadkach analizujemy obraz zarejestrowanej strony PDF.js. Moduł
[`analyse-reference`](../../apps/viewer/src/lib/sustainability/analyse-reference.ts)
pobiera zasób podkładu i oblicza skalę fizyczną z narożników. Pracownik
[`detect-walls`](../../apps/viewer/src/lib/sustainability/detect-walls.ts)
szuka pasm i par linii w dwóch kierunkach arkusza. Zwraca osie, grubość
i wynik dopasowania geometrycznego. Pula propozycji, liczba porównań i rozmiar
obrazu mają ograniczenia. Skrócona analiza wyświetla ostrzeżenie.

Warstwa podglądu przechowuje znormalizowane położenia osi i grubość w metrach.
[`wall-labels`](../../apps/viewer/src/lib/sustainability/wall-labels.ts)
pokazuje znalezione w pobliżu opisy z jednostkami i oznaczeniem grubości
w warstwie tekstowej PDF. Opcjonalne opisy wymagają oryginału w sesji.
[`commit-walls`](../../apps/viewer/src/lib/sustainability/commit-walls.ts)
ponownie sprawdza uprawnienia, wersję modelu i podkład. Przekształca
współrzędne na płaszczyznę kondygnacji i wywołuje istniejące narzędzia
modelowania IFC w jednej transakcji. Połączenia L i T dotyczą nowych
zaakceptowanych ścian. Podgląd nie zmienia modelu. MCP pozostaje bez zmian.

### Dalsze możliwości

Rozpoznawanie geometrii bezpośrednio z wektorów, prostowanie skanów i OCR
napisów na samym obrazie pozostają do sprawdzenia na rzeczywistych przykładach.
[Tesseract](https://github.com/tesseract-ocr/tessdoc/blob/main/README.md) rozpoznaje
tekst. Odczyt PDF wymaga [wcześniejszej rasteryzacji](https://github.com/tesseract-ocr/tessdoc/blob/main/InputFormats.md),
a rozpoznawanie ścian wymaga osobnego algorytmu.
[OpenCV HoughLinesP](https://docs.opencv.org/4.5.0/d9/db0/tutorial_hough_lines.html)
wykrywa odcinki. Konwersja rzutu do BIM wymaga dalszej interpretacji architektonicznej.

Wymiary rozpoznane przez OCR mogą posłużyć do zaproponowania kalibracji.
Zmiana skali wymaga zatwierdzenia przez użytkownika.
Obsługa zakrzywionych ścian i nietypowych symboli wymaga osobnych przykładów.

## Etap 2A — zapis i wznowienie projektu roboczego

**Plan przed etapem 3.** Użytkownik ma móc przerwać sprawdzanie ścian, zapisać
projekt, zamknąć przeglądarkę i następnego dnia wrócić na tę samą kondygnację.
Zapis ma działać także od pierwszej edycji pustego modelu, bez eksportu IFC.

1. Dodać w **File** otwieranie projektu, zapis i zapis pod nową nazwą. Własny
   model zachować razem ze zmianami, poziomami, siatką, podkładami i szkicami.
2. Pozwolić podłączać IFC architektury, konstrukcji, fasady i otoczenia jako
   odnośniki tylko do odczytu. Pamiętać ich położenie, widoczność i rewizje.
3. Rozdzielić ponowne wskazanie przeniesionego pliku od przyjęcia nowej wersji.
   Brak źródła pokazać w projekcie. Zachować zależne dane do czasu jego powrotu.
4. Pozostawić osobny eksport modelu do IFC. Później dodać przenośną kopię ZIP
   oraz odzyskiwanie zmian po awarii.

[Projekt techniczny i kryteria odbioru](working-project.md) opisują proponowany
folder projektu, mechanizmy IFC Lite do ponownego użycia i granice współpracy przez VPN.

## Etap 3 — topologia energetyczna i DesignBuilder

Model analityczny opisuje strefy, ich zamknięte granice, sąsiedztwa, otwory,
kontakt z gruntem i zacienienia. Przejście od osi ścian lub obwiedni budynku do
tego modelu wymaga rekonstrukcji przestrzeni. W pierwszej kolejności wykorzystać
istniejące `IfcSpace` i poprawne `IfcRelSpaceBoundary`. Rekonstrukcji brakujących
stref musi towarzyszyć raport diagnostyczny.

Zachować eksport HBJSON jako istniejącą ścieżkę do Ladybug Tools. Osobny adapter
gbXML powinien korzystać z tego samego zatwierdzonego modelu analitycznego.
[DesignBuilder importuje gbXML i IDF](https://designbuilder.co.uk/helpv2025.1/Content/Import_3-D_CAD_Data.htm).
gbXML jest pierwszym kandydatem do wymiany geometrii stref, powierzchni i otworów.
Import przestrzeni oddzielonych grubością ściany może pozostawić szczeliny.
[IDF ma ograniczony zestaw importowanych obiektów](https://designbuilder.co.uk/helpv2025.1/Content/IDFImport.htm).
Wersję formatu i zgodność potwierdzić na wersji DesignBuildera użytkownika.
[Schemat gbXML](https://gbxml.org/schema_doc/8.01/GreenBuildingXML_Ver8.01.html)
określa powiązania `AdjacentSpaceId` i orientację powierzchni. Poprawność XML,
geometrii oraz import do konkretnego programu wymagają odrębnych sprawdzeń.

TopologicPy warto ocenić jako opcjonalny lokalny adapter topologii.
[CellComplex](https://topologicpy.readthedocs.io/en/latest/topologicpy.CellComplex.html)
udostępnia składanie komórek oraz wyznaczanie granic zewnętrznych i wewnętrznych, a
[EnergyModel](https://topologicpy.readthedocs.io/en/latest/topologicpy.EnergyModel.html)
tworzenie modelu z topologii i eksport gbXML. Przydatność do rekonstrukcji
pomieszczeń z federacji elementów budowlanych wymaga testów na rzeczywistych modelach.

[PyPI 0.9.96](https://pypi.org/project/topologicpy/) podaje Python `>=3.10,<3.15`,
backend PythonOCC i LGPLv3+. Aktualny [LICENSE](https://github.com/wassimj/topologicpy/blob/main/LICENSE)
potwierdza LGPL. Starsze materiały opisują `topologic_core` i AGPL, dlatego
instrukcje należy dobierać do używanej wersji. W Windows aktualna instrukcja zaleca
odrębne środowisko Conda/Pixi, Python 3.12 i `pythonocc-core=8.0.1*`.
Przypiąć i przetestować wersje przed integracją. Ten audyt nie obejmował instalacji.
[EnergyModel wymaga OpenStudio](https://github.com/wassimj/topologicpy/blob/main/src/topologicpy/EnergyModel.py)
i używa szablonów oraz danych pogodowych. Domyślne wartości oznaczać jako założenia
wymagające dopasowania do projektu.

## Etap 4 — zewnętrzna wydmuszka CFD

Zakres to geometria przeszkód dla przepływu zewnętrznego, bez siatki objętościowej
i solvera. Wybrać modele i klasy elementów, uwzględnić ich transformacje, ustalić
zachowanie dziedzińców i przejść oraz jawnie określić zamykane szczeliny i otwory.
Uproszczenie pokazywać w metrach wraz z podglądem oryginału i wyniku.
Tworzenie szczelnej obwiedni wymaga osobnej operacji poza redukcją liczby trójkątów.

`CellComplex.ExternalBoundary` nadaje się do poprawnego kompleksu komórek.
Algorytmem odniesienia do osobnej próby jest [CGAL Alpha_wrap_3](https://doc.cgal.org/6.2/Alpha_wrap_3/group__PkgAlphaWrap3Ref.html).
Tworzy zamkniętą obwiednię typu 2-manifold, bez samoprzecięć, na podstawie zbioru
trójkątów (triangle soup). Parametry `alpha` i `offset` kontrolują szczegóły
i odległość od wejścia. Ocena tego modułu C++/GPL pozostaje osobną próbą.
Kanonicznym kernelem geometrii pozostaje kernel IFC Lite.
[OpenFOAM obsługuje STL i OBJ](https://doc.openfoam.com/2212/tools/pre-processing/mesh/generation/snappyhexmesh/geometry/).
Eksport powinien zawierać geometrię, jednostki, transformację i raport walidacji.
Raport obejmuje otwarte krawędzie, krawędzie typu non-manifold, orientację,
samoprzecięcia, składowe i objętość.

## Granice modułów, współpraca i kryteria odbioru

Geometria, walidacja i eksport zachowują kanoniczne implementacje Rust.
Viewer odpowiada za interakcję i podgląd. Opcjonalny proces Python przyjmuje
wersjonowane dane już przetworzone przez IFC Lite. Import pozostaje we wspólnej
ścieżce ładowania. Operacje aplikacyjne mają wspólny kontrakt dla UI, CLI
i przyszłego MCP. Nowe polecenia MCP należą do kolejnych etapów.
Czat AI pozostaje poza zakresem.

W danych domenowych stosować metry i IFC Z-up. Viewer używa układu Y-up.
Zachować precyzję f64 do przesunięcia początku układu współrzędnych (rebase).
Metadane pochodzenia muszą obejmować model i element, rewizję, transformację,
hash PDF, stronę, CropBox, obrót, kalibrację i wersję algorytmu. Federację obsługiwać przez
istniejące `resolveEntityRef` / `toGlobalIdFromModels`, także dla jednego modelu.
Zmiana źródła unieważnia stary podgląd. Zadania wymagają anulowania, limitów pracy
i pamięci, raportu pominięć oraz deterministycznego zwalniania zasobów WASM/PDF.

Każda mutacja modelu przechodzi istniejącą ścieżką poleceń obsługującą współpracę,
uprawnienia i historię. Synchronizację podkładów podczas pracy przez VPN trzeba
sprawdzić osobno. Pliki PDF, kalibracje i odtwarzanie zapisanego stanu sesji
wymagają testu dwóch klientów, ponownego dołączenia i restartu. Lokalny adres
`blob:` drugiej osoby nie zapewnia dostępu do współdzielonego pliku.

Odbiór etapów opierać na rzeczywistych planach i modelach użytkownika. Sprawdzić
skalibrowany PDF na dwóch poziomach, odrysowanie, eksport i ponowny import IFC,
Undo/Redo, jeden i wiele modeli oraz synchronizację dwóch klientów.
Rozpoznawanie mierzyć względem ręcznie
zatwierdzonych ścian, z pokazaniem braków i fałszywych trafień. Energetykę sprawdzić
na dwóch sąsiednich strefach i otworach, w Honeybee oraz przez rzeczywisty import
do DesignBuildera. Dla CFD uwzględnić dziedziniec, przejście, drobne detale i
nieszczelną geometrię wejściową. Niezależnie sprawdzić szczelność wyniku
i zachowanie ważnych prześwitów.
