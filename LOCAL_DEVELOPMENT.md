# IFC Lite na Windows

## Uruchamianie

W PowerShellu w katalogu repozytorium wykonaj

```powershell
.\scripts\local-viewer.ps1
```

Otwórz [pełny viewer](http://127.0.0.1:5173/) w Chrome lub Edge z WebGPU.
Zatrzymasz go przez Ctrl+C w oknie serwera. Opcja `-Port 5174` zmienia port.
Ten tryb jest dostępny tylko na komputerze gospodarza. Do sesji zespołowej
służy [osobna konfiguracja VPN i zaproszeń](docs/guide/local-vpn-collaboration.md).

## Pierwszy projekt z rzutów

1. W **Sustainability** utwórz pusty model lub otwórz IFC. W trybie Model wybierz
   edytowany model i widok **Split**, żeby mieć obok siebie rzut i 3D.
2. W **Levels** ustaw nazwy, rzędne i wysokości kondygnacji. Wybierz aktywną
   kondygnację w trybie Model. Użyj **Place grids** do wstawienia osi i rozstawów.
3. Wybierz **PDF on level**, plik i stronę. Na podglądzie wskaż dwa punkty o znanej
   odległości, np. przecięcia osi na jednej linii. Podaj odległość w metrach.
   Punkt A domyślnie pokrywa się z początkiem kondygnacji, a kierunek A–B
   z jej osią X. Jeśli punkt A leży gdzie indziej, skoryguj współrzędne i obrót.
   Współrzędne podkładu są w układzie świata IFC, w metrach.
4. Sprawdź podgląd w 3D i kliknij **Place reference**. W **Plan** lub **Split**
   zobaczysz podkład pod siatką. Sprawdź jeszcze jeden wymiar. Dla każdej
   kolejnej kondygnacji powtórz wybór strony i kalibrację. Rzut uwzględnia
   widoczne podkłady na tej samej rzędnej, także z innych modeli. Po zmianie
   rzędnej lub przesunięciu modelu trzeba ponownie dopasować podkład.
5. Kliknij **Sustainability → Detect walls** albo **Detect walls** przy podkładzie
   w bibliotece. Przy kilku podkładach sprawdź nazwę i stronę. Analiza rozpoczyna
   się po wyborze rysunku. Zatwierdź wybrane ściany zgodnie z opisem poniżej.
6. Uzupełnij ściany, płyty, dachy i otwory. **Make rooms** pozwala też utworzyć
   pomieszczenia z zamkniętych obrysów ścian. Zweryfikuj wysokości i granice.
   Wyeksportuj model IFC. Eksport **Energy** korzysta z istniejących pomieszczeń
   `IfcSpace` w jednym modelu. Dostępne są HBJSON i DFJSON.

## Co można zapisać przed zamknięciem strony

Pełny [zapis projektu roboczego](docs/architecture/working-project.md) jest
w planie. **Niezatwierdzone propozycje ścian i ich poprawki znikają po
zamknięciu okna przeglądu.** Dziś można zachować osobno poniższe dane.

| Co chcesz zachować | Jak to zrobić w obecnym viewerze |
| --- | --- |
| Własny model z poziomami, siatką i utworzonymi ścianami | W **Changes** wybierz **Export modified IFC…**. Kontynuuj pracę, otwierając wyeksportowany plik. **Changes only (JSON delta)** służy do przekazania zmian. |
| Zestaw modeli branżowych | **File → Federation → Save Federation Setup** zapisuje konfigurację do pliku `.federation.json`. Zachowaj też pliki IFC. W pustej sesji wybierz **Open Federation Setup → Choose source files**, sprawdź dopasowania i kliknij **Restore federation**. |
| Ręczne obroty i przesunięcia modeli | W **File → Federation → Reposition models → Save or restore placements** wybierz **Export placements**. Przywracaj na tych samych wersjach źródeł przez **Open placement file → Import positions**. |
| Położenie i kalibrację podkładów | W bibliotece **Appearance** użyj **Export drawing registration**. JSON nie zawiera obrazów. Po **Import drawing registration** opcja **Relink original image** wymaga identycznego PNG/JPEG. Zachowaj też PDF. Sam PDF może wymagać ponownego umieszczenia strony. |

Po eksporcie zmieniony IFC ma inną zawartość. Sprawdź jego dopasowanie
i położenie, zanim zaczniesz pracować na nim w odtworzonej federacji.

Do trwałej adnotacji użyj **Save into model** i sprawdź model oraz kondygnację.
**Image** wymaga eksportu IFCZIP z teksturą. **PDF vectors** przenosi obsługiwaną
geometrię rysunku. Zapis adnotacji wymaga obsługiwanego modelu IFC4 lub IFC4X3
bez obrotu nałożonego w narzędziu Reposition. Wspólny pokój otwórz po przygotowaniu
podkładów. Źródłowe PDF-y nie są synchronizowane.

**CFD** grupuje narzędzia do zestawiania modeli, sprawdzania ich położenia
i eksportu geometrii źródłowej IFC/GLB. [Opis kolejnych etapów](docs/architecture/sustainability-cfd.md)
obejmuje rozwój rozpoznawania ścian, topologię stref, wymianę
z DesignBuilderem i uproszczoną, zamkniętą powłokę CFD.

## Sprawdzanie ścian przed utworzeniem IFC

1. Obrysy i przerywane osie to propozycje. Kliknij ścianę na podkładzie lub na
   liście. Przeciągnij oś, aby ją przesunąć, albo uchwyt na końcu, aby ją skrócić
   lub wydłużyć. **Reset wall** przywraca pierwotną propozycję.
2. Wpisz grubość w pełnych centymetrach. **Apply to selected** przenosi tę
   grubość na wszystkie zaznaczone pozycje. Przy jednoznacznym opisie w warstwie
   tekstowej, np. „gr. 24 cm”, można wybrać **Use 24 cm**. Sprawdź, czy opis
   dotyczy tej ściany. Ręczne wpisanie wysokości w metrach ustala stałą wysokość.
3. Odznacz niepotrzebne pozycje i użyj **Create selected**. **Accept all**
   obejmuje wszystkie propozycje, również odznaczone. Powstają elementy
   `IfcWall` na aktywnej kondygnacji. Jedno **Ctrl+Z** cofa całą serię.

Analiza działa lokalnie na obrazie umieszczonej strony, także na skanie.
Rozpoznaje poziome i pionowe pasma oraz pary kresek względem krawędzi arkusza.
Nie interpretuje automatycznie skosów, łuków, drzwi ani okien. Na skanie bez
warstwy tekstowej ocenia geometrię bez odczytu napisów. Zaokrąglenie do 1 cm
nie gwarantuje takiej dokładności pomiaru. Sprawdź skalę, rozdzielczość i przerwy.
W **Detection settings** podnieś próg dla jasnych kresek lub zawęź zakres
grubości i zwiększ minimalną długość, aby odsiać szrafy i linie wymiarowe. **Run again**
zastępuje bieżące propozycje i ich poprawki. Limit wynosi 200 propozycji.

## Osie w widoku Plan

W **Place grids** ustaw rozstaw **U** i **V** w metrach. Stałe pola w rogu
rzutu pozwalają też wpisać szerokość i głębokość. **Tab** zmienia pole, a
**Enter** zatwierdza wpisaną wartość. Kliknij pierwszy narożnik,
sprawdź podgląd i kliknij drugi. Rozstaw obowiązuje dla całej rodziny osi.
Ostatnie przęsło może być krótsze, żeby domknąć podany wymiar.

Po zakończeniu polecenia klawiszem **Esc** w trybie wyboru kliknij linię albo etykietę osi.
Jeżeli oś wypada poza rzutem, wybierz **Fit the plan to the view**.
Przy równoległych osiach zobaczysz wymiary przęseł. Przeciągnij kwadratowy
uchwyt w środku, żeby przesunąć całą siatkę. Rozstaw wstawionej siatki jest
tylko do odczytu. Przesuwanie pojedynczej osi po zatwierdzeniu pozostaje do dodania.

## Odtworzenie środowiska na nowym komputerze

Potrzebne są Node.js z Corepack i Git for Windows z Bash. Tu użyto Node.js 24.
Launcher korzysta z wersji pnpm przypiętej w repozytorium. Dla niestandardowej
instalacji Git dodaj `-BashPath 'pełna ścieżka do bash.exe'`.

```powershell
.\scripts\local-viewer.ps1 -Mode setup -WasmVersion 17.0.0
.\scripts\local-viewer.ps1
```

Ten checkout deklaruje 17.1.0. W czasie konfiguracji w npm była dostępna
wersja 17.0.0 silnika WASM. Jawny wybór tej wersji zachowuje kontrolę wymaganych
eksportów, ale nie gwarantuje identycznego działania wszystkich funkcji.
Po udostępnieniu zgodnego pakietu użyj `-Mode setup` bez nadpisania wersji
na czystej instalacji. Alternatywą jest [kompilacja WASM ze źródeł](docs/contributing/setup.md).

Tryb `-Mode build` tworzy `apps/viewer/dist`. Tryby `-Mode typecheck` i
`-Mode test` uruchamiają odpowiednio kontrolę typów repozytorium i testy viewera
przez Turbo. Zmienna `TEST_PATTERN` ogranicza testy do pasujących ścieżek.
