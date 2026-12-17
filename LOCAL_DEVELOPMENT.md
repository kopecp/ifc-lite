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
5. Odrysuj ściany, płyty, dachy i otwory. **Make rooms** pozwala też utworzyć
   pomieszczenia z zamkniętych obrysów ścian. Zweryfikuj wysokości i granice.
   Zapisz model IFC. Eksport **Energy** korzysta z istniejących pomieszczeń
   `IfcSpace` w jednym modelu. Dostępne są HBJSON i DFJSON.

**Przed zamknięciem strony** zachowaj oryginalny PDF. Samo **Place reference**
umieszcza podkład w sesji. Wyeksportuj rejestrację, aby zachować kalibrację.
Do trwałej adnotacji użyj **Save into model** i sprawdź model oraz kondygnację.
**Image** wymaga eksportu IFCZIP z teksturą. **PDF vectors** przenosi obsługiwaną
geometrię rysunku. Zapis adnotacji wymaga obsługiwanego modelu IFC4 lub IFC4X3
bez obrotu nałożonego w narzędziu Reposition. Wspólny pokój otwórz po przygotowaniu
podkładów. Źródłowe PDF-y nie są synchronizowane.

**CFD** grupuje narzędzia do zestawiania modeli, sprawdzania ich położenia
i eksportu geometrii źródłowej IFC/GLB. [Opis kolejnych etapów](docs/architecture/sustainability-cfd.md)
obejmuje rozpoznawanie ścian ze skanów i wektorów, topologię stref, wymianę
z DesignBuilderem i uproszczoną, zamkniętą powłokę CFD.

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
