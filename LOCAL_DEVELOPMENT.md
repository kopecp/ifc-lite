# IFC Lite na Windows

## Paczka ZIP dla Windows x64

1. Rozpakuj cały ZIP w krótkiej ścieżce z prawem zapisu, np. `C:\IFCLite`.
   W katalogu głównym znajdziesz `WINDOWS-BUNDLE.json` i dwa pliki CMD.
   Zwykłe **Download ZIP** z GitHuba zawiera same źródła i wymaga kompilacji.
2. Dwukrotnie kliknij **SETUP_WINDOWS.cmd**. Za pierwszym razem potrzebujesz
   internetu do pobrania narzędzia uv, Pythona 3.12 i bibliotek. Poczekaj na
   komunikat **Setup complete**. Gotowy viewer działa bez Git, Node.js i pnpm.
   Jeżeli chcesz dodać model AI, uruchom w tym folderze
   `.\SETUP_WINDOWS.cmd -InstallAI`. Szczegóły wyboru GPU są poniżej.
3. Dwukrotnie kliknij **START_WINDOWS.cmd**. Pozostaw okno konsoli otwarte.
   Viewer powinien otworzyć się pod adresem [127.0.0.1:5173](http://127.0.0.1:5173/).
   Użyj Chrome lub Edge z WebGPU. **Ctrl+C** w konsoli zatrzyma proces.

Obliczenia CFD, energetyczne, OCR i opcjonalne AI wykonuje lokalny proces na
komputerze osoby uruchamiającej obliczenia. Serwer analizy nasłuchuje na
`127.0.0.1:8766`. Do uruchomienia paczki zamknij poprzednią instancję zajmującą
te porty. Nie udostępniaj portu 8766 przez VPN. Sesje współpracy mają osobną
[konfigurację](docs/guide/local-vpn-collaboration.md).

Do przekazania innej osobie użyj oryginalnego ZIP-a. Po instalacji folder
zawiera lokalne środowiska i może zawierać prywatne pliki. Aktualizację
rozpakuj do nowego folderu i wykonaj ponownie instalację. Projekty przenoś
funkcją **Working project**.

### Budowanie paczki we własnym repozytorium

Na skonfigurowanym komputerze deweloperskim zatwierdź zmiany w Git i uruchom
poniższe polecenie w katalogu repozytorium. Skrypt buduje viewer i tworzy
`dist/ifc-lite-windows-<rewizja>.zip` ze źródłami z bieżącego commita,
wynikiem kompilacji i środowiskiem WASM. Sprawdza też integralność ZIP-a.
Katalogi robocze, historia Git i pobrane wagi AI pozostają na komputerze.

```powershell
& .\.venv-sustainability\Scripts\python.exe scripts/package_windows.py
```

## Uruchamianie ze źródeł

Na skonfigurowanym komputerze otwórz dwa okna PowerShell w katalogu repozytorium.
W pierwszym uruchom lokalne obliczenia dla OCR, opcjonalnej AI, stref i CFD.

```powershell
.\scripts\local-viewer.ps1 -Mode analysis
```

W drugim uruchom viewer. Sam viewer wystarcza do szkicowania, podstawowego
rozpoznawania, pracy z IFC i zapisu projektu.

```powershell
.\scripts\local-viewer.ps1
```

Otwórz [pełny viewer](http://127.0.0.1:5173/) w Chrome lub Edge z WebGPU.
Zatrzymasz go przez Ctrl+C w oknie serwera. Opcja `-Port 5174` zmienia port.
Ten tryb jest dostępny tylko na komputerze gospodarza. Do sesji zespołowej
służy [osobna konfiguracja VPN i zaproszeń](docs/guide/local-vpn-collaboration.md).
Przy niestandardowym porcie, np. 5174, przed uruchomieniem obliczeń ustaw
`$env:IFC_LITE_VIEWER_PORT = '5174'`. Serwer analizy przyjmuje żądania z lokalnego
viewera na tym samym komputerze. Każdy użytkownik uruchamia własną instancję.
Wspólny pokój zachowuje dotychczasowe uprawnienia. Przygotuj podkłady i zapisz
lokalny projekt poza pokojem. Nowe szkice, PDF-y i ich kalibracje pozostają lokalne.

## Pierwszy projekt z rzutów

1. W **Sustainability** utwórz pusty model lub otwórz IFC. W trybie Model wybierz
   edytowany model i widok **Split**, żeby mieć obok siebie rzut i 3D.
2. W **Levels** ustaw nazwy, rzędne i wysokości kondygnacji. Wybierz aktywną
   kondygnację w trybie Model. Użyj **Place grids** do wstawienia osi i rozstawów.
3. W **PDF on level** ustaw **Drawing level** i wybierz PDF, JPG lub PNG.
   Dla wielostronicowego PDF ustaw numer strony. **Pick two points on plan**
   pozwala wskazać dwa punkty bezpośrednio na rzucie. Po drugim kliknięciu
   wpisz odległość w metrach i naciśnij **Enter** lub kliknij **Apply calibration**.
   **Esc** przerywa pomiar. Zapisz podkład przyciskiem **Place reference**.
   Pierwsza kalibracja umieszcza A w początku kondygnacji, z kierunkiem A–B
   wzdłuż lokalnej osi X. Możesz też wskazać punkty na miniaturze.
4. W panelu **Level drawings** kliknij **+** przy kolejnej kondygnacji albo
   użyj **Add drawing** i zmień **Drawing level**. Lista pokazuje pliki na
   każdym poziomie. Nazwa poziomu przełącza rzut, a nazwa pliku otwiera edycję.
5. **Sustainability → Detect walls** uruchamia analizę na rzucie **Plan**.
   **Sketch walls** pozwala przejść od razu do rysowania. Przy kilku podkładach
   sprawdź nazwę i stronę. Na rysunku widzisz obrysy i osie, a z boku narzędzia
   do poprawiania ścian. Zmiana narzędzia pozostawia ten sam rzut.
6. Dodaj brakujące ściany, płyty, dachy i otwory. **Make rooms** pozwala też
   utworzyć pomieszczenia z zamkniętych obrysów. W **Sustainability → Analytical
   model** zbudujesz podgląd również z samych osi ścian.

## Edycja umieszczonego podkładu

W trybie zaznaczania kliknij podkład w widoku **Plan** lub **Split**.
Obiekty IFC i osie mają pierwszeństwo, więc przy gęstym rysunku kliknij
puste miejsce na arkuszu lub wybierz jego nazwę z listy **PDF on level**.
W panelu **Edit drawing** ustawiasz parametry tego samego pliku.

| Czynność | Obsługa |
| --- | --- |
| Przeniesienie | Zmień **Drawing level**. Położenie X i Y zostaje zachowane. Przełącznik nad rzutem służy wyłącznie do nawigacji. |
| Przesunięcie | Przeciągnij środkowy uchwyt albo wpisz współrzędne punktu A w metrach w układzie świata IFC. **Shift** ogranicza ruch do jednej osi. |
| Obrót | Przeciągnij okrągły uchwyt, z **Shift** co 15°, albo wpisz kąt w **Rotation (°)**. Obrót odbywa się wokół A. |
| Zmiana skali | **Scale (%)** odnosi się do zapisanego rozmiaru. Do ponownego pomiaru wybierz **Pick two points on plan**, wskaż A i B i wpisz rzeczywistą odległość w metrach. **Apply calibration** zachowuje położenie nowego punktu A i kierunek arkusza. |
| Zapis | **Save changes** aktualizuje istniejący podkład. **Cancel** przywraca poprzednie ustawienia i poziom. |

Przy przesuwaniu, obrocie i zmianie kondygnacji szkic ścian pozostaje
na obrazie. Po zmianie skali trzeba ponownie sprawdzić ściany. Poprzedni
szkic można odzyskać, cofając zmianę przed rozpoczęciem nowego szkicu.
Zapis ZIP pomija niedopasowany szkic i zgłasza ostrzeżenie.
Zmiany podkładu nie przesuwają wcześniej utworzonych elementów IFC.
Po zmianie rzędnej kondygnacji sprawdź przypisanie w **No matching level**.

## Sprawdzanie ścian przed utworzeniem IFC

| Czynność | Obsługa |
| --- | --- |
| Szkicowanie osi | **D**, ustaw **New wall (cm)** i klikaj kolejne punkty. Przesuń kursor, wpisz długość w metrach, np. **2,35**, i naciśnij **Enter**. **W** zmienia szerokość w cm. **Esc** kończy ciąg i pozostawia otwarty rzut. **Shift** ogranicza kierunek, **Alt** chwilowo wyłącza przyciąganie. |
| Korekta | **V**, przeciągnij oś lub jej koniec. **Ctrl** lub **Shift** z kliknięciem rozszerza wybór. Wpisz **Thickness (cm)** i zastosuj do zaznaczenia. **Delete** usuwa, **Ctrl+Z** i **Ctrl+Y** cofają i ponawiają. |
| Pomiar i podział | **M** mierzy odległość dwóch punktów w skali podkładu. **S** dzieli przy wskazanym punkcie. **H** lub środkowy przycisk przesuwa widok, kółko zmienia skalę. |
| Łączenie | Zaznacz zgodne odcinki i wybierz **Merge segments**. Dwa równoległe lica o zbliżonych końcach połączysz przez **Merge faces**. Sprawdź **Merge tolerance (cm)** i końce przy otworach. |
| Warstwy | Zaznacz **New / merged wall has layers** albo edytuj **Material layers**. Podaj nazwę, grubość w cm i opcjonalnie λ w W/(m·K). Suma grubości określa szerokość ściany. **Apply layers to selected** zastępuje układ warstw, **Make single wall** go usuwa. |
| Zatwierdzanie | **Create selected** tworzy zaznaczone ściany. **Create included** tworzy wszystkie pozycje z ptaszkiem, domyślnie całą listę. Resztę możesz dalej edytować. W modelu **Ctrl+Z** cofa serię IFC. |

**Recognized text** pokazuje warstwę tekstową PDF. Dla skanu zaznacz **Read
scanned text with local OCR**. **Show text locations** uwidacznia miejsca na
rysunku. Wskaż opis z jawną grubością, np. „gr. 24 cm”, i sprawdź właściwą ścianę
przed użyciem **Set selected to 24 cm**. Same liczby służą do kontroli wzrokowej.

Jeżeli wcześniej zapisany JPG lub PNG jest odwrócony w pionie, wstaw go ponownie.
Nowa kalibracja zachowuje kierunek góra–dół. Położenie starych podkładów i utworzonych
wcześniej ścian pozostaje bez zmian.

W PDF program sprawdza oryginalną stronę. Dla geometrii CAD czyta grubości
kresek i szuka par równoległych krawędzi, także ukośnych. Wykorzystuje obrót,
przycięcie oraz skalę podkładu. Duże obrazy na stronie mieszanej analizuje
dodatkowo jak skan. Dla JPG, PNG i skanów PDF szuka poziomych i pionowych pasm,
par linii oraz kreskowania. Przejrzyj przeszklenia, schody i meble, które mogą
zostać uznane za ściany. Sprawdź również przerwy przy otworach.

**Detection settings → Run again** przelicza rzut z nowymi ustawieniami.
Użyj tego po otwarciu starego projektu, jeśli widzisz poprzednie propozycje.
Grubości są zaokrąglane do 1 cm. To krok edycji, a dokładność zależy od
kalibracji i rozdzielczości. Limit wynosi 200 propozycji.

**Lokalna AI** jest opcjonalna dla skanów i stron mieszanych. W **Detection settings** zaznacz **Enhance
with local AI (D-FINE)**, wybierz **Analysis device** i kliknij **Run again**.
Udane ponowne rozpoznanie zastępuje bieżący szkic. Wcześniej zapisz projekt.
Po błędzie możesz wrócić przez **Resume saved review**.

- **Auto (prefer GPU)** próbuje CUDA, jeśli zainstalowano odpowiedni PyTorch,
  potem DirectML, a w razie potrzeby CPU. Przy wyniku pojawi się informacja o użytym urządzeniu.
- **GPU** wymaga faktycznej akceleracji. W trybie DirectML część konwolucyjna
  działa na karcie wskazanej przez Windows, pozostałe etapy na CPU.
- **CPU** wykonuje całe rozpoznawanie na procesorze. Wybór dotyczy modelu D-FINE.

## Co można zapisać przed zamknięciem strony

**Close review** przechowuje niedokończony szkic w sesji tej karty przeglądarki.
Przed zamknięciem karty użyj **File → Working project**.

1. Pozostaw pierwszy model jako **Editable**. Pozostałe mogą być edytowalne,
   osadzone jako **Copy · read-only** lub wskazane jako **Linked · read-only**.
   Odnośniki pozostają poza folderem. Zmiany w modelu wymagają trybu edycji.
2. **Save project** zapisuje źródła, zmiany, położenie, widoczność, kondygnację,
   umieszczone rysunki i szkice. Wskaż nowy folder i zachowaj go w całości.
   Kolejny zapis tworzy rewizję. **Save as…** tworzy wariant w innym folderze.
3. Po **Open project** odnośniki znajdziesz w **Missing links**. **Locate original**
   wymaga pliku o identycznym SHA-256. Po świadomej zmianie pliku użyj **Update
   revision**, sprawdź pozycję i zapisz projekt. **Open previous revision** otwiera
   poprzedni zapis. Zachowaj go jako nowy wariant.
4. **Download project ZIP** i **Open project ZIP** przenoszą projekt wraz z kopiami
   załadowanych linków tylko do odczytu. Przechowuj ZIP jak komplet plików źródłowych.
   Po otwarciu kliknij **Sketch walls**, żeby wrócić do szkicu.

Obsługiwane są lokalne IFC i IFCZIP, do 100 modeli. Plik zasobu może mieć do 1 GiB,
zmiany do 64 MiB na model, ZIP do 384 MiB. Zapis pomija historię cofania,
nieumieszczone zasoby i zaszyfrowane oryginały PDF, zachowując obraz strony.
Zmiany harmonogramu i georeferencji wymagają najpierw eksportu IFC. Zapisuj ręcznie
i pracuj na folderze w jednej sesji naraz. [Szczegóły projektu](docs/architecture/working-project.md).

Osobno można użyć **Changes → Export modified IFC…**. Do osadzenia podkładu
w wymianie IFC służy **Save into model**. **Image** wymaga IFCZIP z teksturą,
**PDF vectors** przenosi obsługiwaną geometrię. Zapis adnotacji wymaga IFC4 lub
IFC4X3 bez obrotu z Reposition.

## Strefy i eksport do DesignBuildera

1. **Sustainability → Analytical model**. Wskaż źródłowy IFC. **Wall axes**
   buduje strefy z zamkniętych osi na wybranych poziomach. Ustaw dopuszczalne
   niedomknięcie w cm i awaryjną wysokość w m. Przy gotowych pomieszczeniach
   wybierz **IfcSpace** albo **Space meshes** dla brył zapisanych przez powierzchnie.
2. Kliknij **Build preview**. Sprawdź **Checks and assumptions**, sąsiedztwa,
   kontakt z gruntem, dachy, otwory i objętości. Włącz **IFC context** i
   **Drawing references** albo wybierz **Energy model only**. Możesz porównać
   do czterech modeli i czterech rysunków. Kliknięcie powierzchni ujawnia jej
   dane. Dla powiązanej osi wrócisz do ściany źródłowej. Po poprawkach przelicz podgląd.
3. **Export gbXML** i **Export HBJSON** zapisują wszystkie strefy wyniku.
   Ukrycie dachu lub wybranie strefy zmienia wyłącznie widok. W DesignBuilderze
   użyj [importu modelu 3D](https://designbuilder.co.uk/helpv2025.1/Content/Import_3-D_CAD_Data.htm).
   Zweryfikuj geometrię, materiały i ustawienia cieplne w programie docelowym.

Strefy powstają z jednego modelu. Rzeczywiste odstępy między bryłami pomieszczeń
mogą pozostawić granice zewnętrzne w miejscu ściany wspólnej. Porównaj wtedy wynik
z osi. Sprawdź przyjętą wysokość oraz najniższy uwzględniony poziom jako grunt.
Model służy do wymiany geometrii. Import w konkretnej wersji DesignBuildera
pozostaje do potwierdzenia. Dotychczasowy eksport **Energy** oferuje również DFJSON.

## Zewnętrzna powłoka CFD

**Po aktualizacji ze źródeł** zatrzymaj poprzedni serwer analizy przez **Ctrl+C**.
Uruchom kolejno `.\scripts\local-viewer.ps1 -Mode setup-analysis` i
`.\scripts\local-viewer.ps1 -Mode analysis`. Pierwsza komenda instaluje biblioteki
geometrii 3D, druga uruchamia serwer z limitem sześciu minut na zadanie CFD.
W przypadku paczki ZIP rozpakuj nową wersję do osobnego folderu, wykonaj
**SETUP_WINDOWS.cmd** i uruchom **START_WINDOWS.cmd**. CFD działa lokalnie bez AI.

W **CFD → External shell** sprawdź listę modeli. Na początku zaznaczone są
widoczne modele. Program uwzględnia też ukryte elementy każdego zaznaczonego
modelu. W razie potrzeby odczytuje geometrię z lokalnej pamięci przeglądarki
(OPFS). Jeśli zgłosi niekompletne dane, ponownie otwórz plik źródłowy.
Naprawy dotyczą wyłącznie powłoki w podglądzie. Plik IFC pozostaje bez zmian.

| Ustawienie | Jak dobrać wartość |
| --- | --- |
| **Use visible elements and class filters** | Domyślnie wyłączone. Włącz, jeśli chcesz ograniczyć analizę do widocznych elementów, np. po wyizolowaniu budynku. |
| **Skip detail classes such as furniture, services, stairs and railings** | Domyślnie włączone. Pomija m.in. meble, część instalacji, schody i balustrady. Zachowuje elementy `IfcMember` i `IfcBuildingElementProxy` niezależnie od rozmiaru. Wyłącz, jeśli w pomijanych klasach masz fragmenty elewacji. |
| **Maximum hole span (m)** | Domyślnie 1 m, zakres 0–2 m. Program mierzy dłuższy bok prostokąta o najmniejszym polu otaczającego otwór w jego płaszczyźnie. Rozpoznaje też otwory bez opisów IFC. Wybierz wartość mniejszą od prześwitów ważnych dla przepływu. Zero wyłącza łatanie według rozmiaru. |
| **Seal IFC windows and doors** | Domyślnie włączone. Zamyka otwory dopasowane do okien i drzwi IFC również powyżej limitu. Po wyłączeniu szyby i drzwi mogą nadal blokować przepływ. |

Jeśli chcesz samodzielnie wybrać wszystkie otwory do zamknięcia, ustaw
**Maximum hole span (m)** na 0 i wyłącz **Seal IFC windows and doors**.
Kliknij **Generate preview**. Porównaj **Shell** i **Original** z tej samej
kamery. Włącz **Show source edges** i obejrzyj z boku nachylenie elewacji,
okapy i balkony. Program zachowuje płaszczyzny powierzchni z IFC. Łaty
opiera na istniejących wierzchołkach, również na skośnych ścianach.

### Odsłonięcie elewacji

Przy dużym modelu lub otwartej siatce podgląd pokazuje całe połączone części siatki widoczne
z zewnątrz. Może zawierać ściany wewnętrzne widoczne przez okna. Może też
pominąć fragmenty głębokich wnęk. Przed dalszą edycją porównaj z oryginałem
przejazdy, dziedzińce i uskoki. Jeśli brakuje elewacji, sprawdź liczbę
trójkątów pominiętych przez filtry widoku i filtr detali.

Po przyjęciu łaty lub wyczyszczeniu zaznaczenia możesz użyć
**Remove hidden faces**. Przy dużej siatce program sprawdza widoczność
mniejszych, prawie płaskich fragmentów i usuwa ukryte powierzchnie.
Po tej operacji mogą pozostać otwarte brzegi.

### Jak znaleźć i załatać otwór

1. W widoku **Shell** włącz **Repair holes**. Pomarańczowe krawędzie mają
   po jednym przyległym trójkącie, a czerwone co najmniej trzy.
   **Find open edges** przybliża najpierw płaskie obrysy z miejscem na łatę.
   **Select rim** zaznacza cały taki obrys i sprawdza możliwość naprawy.
   Przeglądaj pozostałe grupy przyciskami
   **Next gap** i **Previous gap**. Przeciągnij myszą, żeby obrócić widok.
   **Reset view** przywraca widok całości.
2. Kliknij dwie widoczne krawędzie tego samego otworu. Otwór na wylot
   w grubej ścianie może nie mieć wolnych krawędzi. Wtedy wskaż krawędzie
   na styku lica i ościeża. Sprawdź z obu stron zieloną propozycję łaty.
   Różowy kolor oznacza zaznaczenie. Dodaj kolejne krawędzie lub kliknij
   zaznaczoną ponownie, żeby ją odznaczyć. **Clear selection** odrzuca propozycję.
3. Jeśli chcesz uzupełnić tylko fragment, zaznacz **Connect only selected edges**.
   Dwa sąsiednie odcinki mogą wyznaczyć jeden trójkąt. Na krawędziach,
   które już łączą dwie powierzchnie, może powstać robocza łata z trzecim
   trójkątem przy brzegu. Taki styk wymaga dalszej naprawy przed eksportem STL.
4. Kliknij **Apply patch**. Przy rozpoznanym otworze przelotowym w zwykłym
   trybie program zamknie oba lica i usunie powierzchnie ościeża.
   Jeśli ościeże urywa się na wolnym brzegu, program może zaproponować
   łatę roboczą tylko na wskazanym licu i zachowa ościeże. Po każdej
   zmianie sprawdzi całą siatkę. Przy niejednoznacznym obrysie lub kolizji
   wskaż inne krawędzie tego samego otworu.

Ręczna naprawa obsługuje podglądy do miliona trójkątów i wybór od 2 do 256
krawędzi. Po przyjęciu łat sprawdź liczbę otwartych krawędzi i przecięć.
**Split intersections** rozcina powierzchnie wzdłuż przecięć. Przy otwartych
brzegach i po oczyszczeniu dużego modelu zachowuje podzielone powierzchnie
do dalszej edycji. Sam podział nie zamknie otworów. Operacja może przekroczyć
limit sześciu minut. W takim przypadku pozostaje poprzedni podgląd.
**Undo patch** lub **Undo cleanup** przywraca poprzednią siatkę wraz z wynikami kontroli.
Możesz cofnąć do ośmiu zmian, mniej przy dużych siatkach. **Change settings**
usuwa podgląd i historię zmian.

### Zapis i kontrola powłoki

Przed zapisem zatwierdź łatę lub wyczyść zaznaczenie.

- **Save mesh (OBJ)** zapisuje bieżącą siatkę do dalszej edycji także przy
  błędach. **Save geometry report** zapisuje raport JSON z początkiem
  układu, metodą i wynikami kontroli.
- **Export STL** jest dostępne po pomyślnej kontroli siatki i jej wersji
  w precyzji STL. Bursztynowy komunikat **Separate closed surfaces** oznacza
  kilka rozłącznych części. Sprawdź, czy to osobne budynki, czy skutek
  brakującego fragmentu elewacji.

Współrzędne są w lokalnych metrach z osią Z do góry. Obszar przepływu
i siatkę objętościową przygotuj w narzędziu CFD.
[Opis algorytmu i limitów](tools/sustainability/CFD.md).

## Osie w widoku Plan

W **Place grids** ustaw rozstaw **U** i **V** w metrach. Stałe pola w rogu
rzutu pozwalają też wpisać szerokość i głębokość. **Tab** zmienia pole, a
**Enter** zatwierdza wpisaną wartość. Kliknij pierwszy narożnik,
sprawdź podgląd i kliknij drugi. Rozstaw obowiązuje dla całej rodziny osi.
Ostatnie przęsło może być krótsze, żeby domknąć podany wymiar.

Po zakończeniu polecenia klawiszem **Esc** w trybie wyboru kliknij linię albo etykietę osi.
Jeżeli oś wypada poza rzutem, wybierz **Fit the plan to the view**.
Przy równoległych osiach zobaczysz wymiary przęseł. Przeciągnij kwadratowy
uchwyt w środku, żeby przesunąć całą siatkę. W nowej siatce z prostymi osiami
kliknij wymiar przęsła, wpisz np. **3,5** i zatwierdź przez **Enter**.
Pierwsza oś z etykiety pozostaje nieruchoma, druga zmienia położenie.
**Ctrl+Z** cofa tę operację. Nie można przesunąć osi przez sąsiada. Edycja
pojedynczej osi wymaga siatki utworzonej w edytorze, bez współdzielonej
geometrii i bez zależnych elementów. Importowaną siatkę przesuniesz w całości.

## Odtworzenie środowiska na nowym komputerze

Potrzebne są Node.js z Corepack i Git for Windows z Bash. Tu użyto Node.js 24.
Launcher korzysta z wersji pnpm przypiętej w repozytorium. Dla niestandardowej
instalacji Git dodaj `-BashPath 'pełna ścieżka do bash.exe'`.

```powershell
.\scripts\local-viewer.ps1 -Mode setup -WasmVersion 17.0.0
.\scripts\local-viewer.ps1 -Mode setup-analysis
.\tools\sustainability\setup-plan-ai.ps1
```

Ostatnia komenda opcjonalnie pobiera [model i środowisko AI](tools/sustainability/PLAN_AI.md).
Domyślnie instaluje DirectML dla zgodnych kart Windows. Wariant `-CpuOnly`
pomija instalację DirectML. Dla zgodnej konfiguracji NVIDIA możesz wybrać
np. `-Cuda cu128`. Instalacja wymaga internetu. Samo rozpoznawanie działa lokalnie.
Potem wykonaj obie komendy z sekcji Uruchamianie.

Ten checkout deklaruje 17.1.0. W czasie konfiguracji w npm była dostępna
wersja 17.0.0 silnika WASM. Jawny wybór tej wersji zachowuje kontrolę wymaganych
eksportów, ale nie gwarantuje identycznego działania wszystkich funkcji.
Po udostępnieniu zgodnego pakietu użyj `-Mode setup` bez nadpisania wersji
na czystej instalacji. Alternatywą jest [kompilacja WASM ze źródeł](docs/contributing/setup.md).

Tryb `-Mode build` tworzy `apps/viewer/dist`. Tryby `-Mode typecheck` i
`-Mode test` uruchamiają odpowiednio kontrolę typów repozytorium i testy viewera
przez Turbo. Zmienna `TEST_PATTERN` ogranicza testy do pasujących ścieżek.
