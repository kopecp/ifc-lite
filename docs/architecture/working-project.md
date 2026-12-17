# Projekt roboczy IFC Lite

**Stan wdrożenia** opisują [aktualny zakres](sustainability-cfd.md)
i [instrukcja obsługi](../../LOCAL_DEVELOPMENT.md#co-można-zapisać-przed-zamknięciem-strony).
Folder z rewizjami, odnośniki i ZIP są dostępne w **File → Working project**.
Poniżej zachowano historyczną propozycję dla wersji `f7c37c2fd` z 17 grudnia 2026,
w tym kierunki dalszego rozwoju. Nazwy plików i ograniczenia bieżącego formatu
określa [implementacja zapisu](../../apps/viewer/src/lib/working-project/storage.ts).

## Jak ma wyglądać praca

1. Zaczynam od pustego modelu albo otwieram własny IFC. Dodaję poziomy,
   osie i PDF. Konstrukcję oraz fasadę podłączam jako modele odniesienia.
2. W trakcie poprawiania propozycji ścian wybieram **Zapisz projekt**.
   Za pierwszym razem wskazuję folder. Widzę, które pliki trafią do środka,
   które pozostaną linkami i ile miejsca potrzeba. Mogę zamknąć przeglądarkę.
3. Przez **Otwórz projekt** wracam do rzutu tej samej kondygnacji. Widzę
   zaakceptowane ściany w modelu. **Wznów sprawdzanie** otwiera pozostałe
   propozycje z moimi poprawkami, bez ponownego rozpoznawania strony.
4. Gdy konstruktor dostarczy nową rewizję, sprawdzam ją w panelu **Modele
   podłączone** i decyduję o aktualizacji. Mogę też utworzyć wariant przez
   **Zapisz projekt jako** w osobnym folderze.
5. **Eksportuj IFC** tworzy samodzielny plik własnego modelu z zatwierdzonymi
   zmianami. Dalsza praca trwa w projekcie. Eksport pozostawia zarówno pliki
   branżowe, jak i bazę zapisanych edycji bez zmian.

## Co już zapewnia IFC Lite

| Obszar | Ustalenie i konsekwencja dla projektu |
| --- | --- |
| Nowy model | [Start blank](../../apps/viewer/src/hooks/startBlankModel.ts) tworzy w pamięci [początkowy IFC4](../../apps/viewer/src/utils/createBlankIfc.ts). Zachować dokładnie te bajty. Ponowne utworzenie pustego modelu zmieniłoby tożsamość bazy. |
| Edycje | [Dokumentacja IFC Lite](https://ifclite.dev/docs/guide/mutations/#persisting-an-overlay) i [implementacja](../../packages/mutations/src/overlay-snapshot.ts) udostępniają `snapshotOverlay` i `restoreOverlay` w `@ifc-lite/mutations`. Nakładka JSON obejmuje m.in. nowe i usunięte elementy, zmienione atrybuty, dziennik i stan przydzielania identyfikatorów. Brakuje spięcia odczytu z całym viewerem. [Eksport delty](../../apps/viewer/src/components/viewer/export-changes-json.ts) zawiera wybrane zmiany. |
| Federacja | [Plik konfiguracji](../../apps/viewer/src/lib/federation/federationSetupFile.ts) i [odtwarzanie](../../apps/viewer/src/hooks/useFederationSetup.ts) obsługują kolejność, widoczność, zwinięcia, tagi i model odniesienia. Użytkownik ponownie wskazuje źródła. Dopasowanie po nazwie lub próbkowanym odcisku wystarcza do podpowiedzi. |
| Położenie | [Dokumentacja federacji](https://ifclite.dev/docs/guide/federation/#repositioning-models-and-pointclouds) i [manifest położeń](../../apps/viewer/src/lib/model-placement/manifest.ts) rozdzielają automatyczne wyrównanie od ręcznego przesunięcia i obrotu. Pozycje mogą wrócić z pamięci przeglądarki. Projekt musi odtwarzać własny układ także na innym komputerze. |
| Podkłady | [Dokumentacja rysunków](https://ifclite.dev/docs/guide/appearance/#drawing-references-in-2d-and-3d) i [zapis rejestracji](../../apps/viewer/src/lib/appearance/references/persistence.ts) obejmują położenie, skrót obrazu i kalibrację. [Oryginał PDF](../../apps/viewer/src/lib/appearance/pdf/source-document.ts) żyje w sesji. [Propozycje i korekty](../../apps/viewer/src/components/viewer/sustainability/WallReview.tsx) żyją w oknie przeglądu. |
| Gotowy model | [Eksporter zmienionego modelu](../../apps/viewer/src/lib/export/changed-model-export.ts) uwzględnia edycje i geometrię. [IFCZIP](https://ifclite.dev/docs/guide/exporting/#textured-ifc-in-the-web-viewer) pozwala dołączyć tekstury. Położenie robocze federacji pozostaje osobne. |

[Warstwy IFCX](https://ifclite.dev/docs/guide/layer-stack/) dotyczą kompozycji IFC5.
[Rejestr modeli](https://ifclite.dev/docs/guide/local-registry/) pozwala publikować
i otwierać konkretne wersje IFC. [Automatyczny zapis BCF](../guide/bcf.md) obejmuje zgłoszenia.
Żadna z tych funkcji nie przywraca razem lokalnej federacji, PDF-ów i szkiców ścian.
W przyszłości wersja z rejestru mogłaby być jednym z typów odnośnika.

## Wybór formatu

**Domyślnie folder projektu z wersjonowanym spisem plików w JSON.** Duże dane
zapisujemy raz i wykorzystujemy w kolejnych rewizjach. Po korekcie grubości
ściany wystarczy zapisać zmieniony szkic i spis nowej rewizji. Folder można
kopiować i archiwizować. Kopia folderu zawiera jedynie odnośniki do zewnętrznych IFC.
Do przekazania kompletu innej osobie przewidzieć później ZIP z wybranymi
źródłami w środku, oparty na tym samym formacie.

| Rozważana technologia | Zastosowanie |
| --- | --- |
| [Parquet](https://parquet.apache.org/docs/overview/) i [BOS w IFC Lite](https://ifclite.dev/docs/guide/exporting/#parquet-export) | Tabele do analiz i zestawień. Eksporter pobiera geometrię z osobnego wyniku obliczeń. [Przewodnik](../guide/exporting.md#parquet-export) odsyła do STEP lub IFC5 przy zmianach geometrii. Trzeba byłoby dodatkowo zaprojektować zapis stanu edytora. |
| [GZIP](https://www.rfc-editor.org/rfc/rfc1952) | Opcjonalna kompresja dużych plików JSON po pomiarach. Reguły powiązań i wersji nadal określa projekt. |
| [SQLite](https://www.sqlite.org/useovernet.html) | Warto rozważyć jako lokalny indeks przy dużej liczbie wyników. Otwieranie jednej bazy do zapisu z kilku komputerów przez udział sieciowy stwarza ryzyko problemów z blokadami. |
| [Cache IFC Lite](https://ifclite.dev/docs/guide/native-cache/#what-a-native-cache-leaves-out) | Opcjonalne przyspieszenie. Część danych trzeba odczytać z oryginału. Usunięcie pamięci podręcznej ma pozostawić projekt w pełni odtwarzalny. |

### Proponowany układ folderu

```text
Projekt/
  project.ifclite.json
  revisions/<id-rewizji>.json
  objects/<id-zasobu>.ifc
  objects/<id-zasobu>.json
  objects/<id-zasobu>.pdf
  objects/<id-zasobu>.png
```

Plik główny określa wersję formatu, identyfikator projektu, bieżącą i poprzednią
rewizję. Rewizja wskazuje rodzica, modele, podkłady, szkice, stan widoku i listę
zasobów z typem, rozmiarem oraz skrótem zawartości. Pliki w `objects` są niezmienne.
Jeden PDF może obsłużyć wiele stron i kondygnacji. Nazwy plików generuje aplikacja.
Do identyfikatorów w nazwach stosować znaki bezpieczne także pod Windows.

### Trzy sposoby dołączenia modelu

| Tryb | Zapis i aktualizacja |
| --- | --- |
| Własny model | Zachować bazowy IFC/IFCZIP i osobną nakładkę zmian. Dotyczy też modelu utworzonego od zera. Każdy zapis działa bez ręcznego eksportu. |
| Link branżowy | Domyślnie tylko odczyt. Projekt zawiera wskazówkę lokalizacji, pełny skrót, rolę, ustawienia i położenie. Duży plik może zostać w katalogu branżysty. |
| Kopia w projekcie | Zamrozić wybraną wersję zewnętrznego pliku do pracy offline. Aby ją edytować, jawnie utworzyć własny model na tej bazie. Nigdy nie nadpisywać źródła. |

Każde wystąpienie dostaje trwały identyfikator w projekcie. Dwie kopie tego
samego IFC mogą mieć różne położenia. Elementy z `GlobalId` wskazywać przez parę
identyfikatora wystąpienia i `GlobalId`. Numery STEP mają znaczenie wewnątrz
konkretnej bazy i jej nakładki. Przy wznowieniu powiązać identyfikatory
dziennika z właściwym modelem. Identyfikatory renderera i `idOffset` są ulotne.

## Odczyt i aktualizacja źródeł

1. **Sprawdź projekt przed zmianą sesji.** Zweryfikuj wersje, rozmiary,
   skróty, odwołania i dostęp do źródeł. Nowszy nieobsługiwany format
   odrzuć bez zapisu. Migrację wykonuj na kopii. Nie otwieraj automatycznie
   adresów sieciowych ani ścieżek wychodzących poza wybrane foldery.
2. **Rozróżnij trzy sytuacje.** Zgodny [pełny skrót źródła](../../apps/viewer/src/lib/model-placement/source-identity.ts)
   (`placement-sha256-1m-v1`, wszystkie bajty pliku) pozwala ponownie wskazać
   plik po zmianie nazwy. Brak pliku pozostawia wpis do naprawy.
   Inny skrót oznacza nową rewizję, nawet przy identycznej
   nazwie i rozmiarze. Pokaż różnice i zależności przed przyjęciem zmiany.
   Nakładkę wolno przywrócić wyłącznie na dokładnie zgodną bazę.
3. **Zachowaj brakujące dane.** Pozwól otworzyć resztę projektu z listą braków.
   Brak modelu odniesienia blokuje zastosowanie zależnych położeń i rysunków
   do czasu potwierdzenia układu. Zachowaj niedostępne wpisy przy kolejnym
   zapisie. Brak własnej bazy lub uszkodzona nakładka wymaga odzyskania
   zgodnej wersji. Nie zastępuj jej pustym modelem.
4. **Odtwórz modele sekwencyjnie** przez [`useIfcLoader.loadFile(file, target)`](../../apps/viewer/src/hooks/useIfcLoader.ts).
   Potwierdź zgodność załadowanych bajtów. Przywróć nakładki na przygotowanych
   widokach przez [`restoreOverlay`](../guide/mutations.md#persisting-an-overlay).
   Odbuduj geometrię, drzewo, osie i stan edytora. Sprawdź również elementy
   usunięte. Pierwsza wersja rozpoczyna nową historię cofania po otwarciu.
   Zachowanie wcześniejszego Undo/Redo wymaga osobnych testów poleceń viewera.
5. **Odtwórz układ raz.** Przywróć kotwicę i wyrównanie federacji, następnie
   ręczne transformacje z manifestu w metrach, IFC Z-up. Nie dodawaj ponownie
   położeń zapamiętanych lokalnie. Sprawdź `frameKey`, jawnie przypisz duplikaty
   i dopiero wtedy odtwórz podkłady, aktywny model, poziom, tryb Plan/Split i widok.
6. **Przy zmianie rewizji** sprawdź układ odniesienia i zależne elementy,
   oznacz szkice oraz wyniki energii i CFD wymagające weryfikacji. Zapisz
   poprzedni skrót. Powrót do starszej rewizji linku wymaga dostępu do starych
   bajtów. Przed podmianą zaproponuj zachowanie kopii, jeśli jest dostępna.

## Podkłady i niezatwierdzone ściany

- Zachować [rejestrację](../../apps/viewer/src/lib/appearance/references/types.ts),
  dokładny PNG/JPEG, narożniki, skalę, widoczność, blokadę, przezroczystość oraz
  powiązanie z modelem i `IfcBuildingStorey.GlobalId`. Zapisać [parametry strony](../../apps/viewer/src/lib/appearance/references/pdf-lineage.ts)
  wraz z kadrem i obrotem. Przy braku powiązania z poziomem pozostawić współrzędne
  świata. Sama wysokość nie rozstrzyga, który model jest celem.
- Domyślnie proponować zachowanie oryginału PDF. Dopuścić link do PDF i pracę
  na samym rastrze z informacją o niedostępnych tekstach i wektorach.
  Nie przechowywać hasła. Przy zaszyfrowanym PDF wymagać świadomej decyzji
  przed zapisaniem odszyfrowanego obrazu strony.
- Przenieść szkic z okna do stanu projektu. Przechować wersję detektora,
  ustawienia, oryginalne i poprawione końce osi we współrzędnych obrazu 0–1,
  grubości w pełnych centymetrach, wybór ścian, sposób ustalenia wysokości,
  skrót obrazu i kalibracji oraz rewizję celu. Pozwolić zapisać z otwartego okna.
- Po wznowieniu ponownie wyznaczyć [cel tworzenia ścian](../../apps/viewer/src/lib/sustainability/commit-walls.ts)
  i sprawdzić uprawnienia. Zmiana skali, podkładu lub poziomu wymaga kontroli.
  Po zatwierdzeniu powiązać propozycje z utworzonymi `IfcWall` w tej samej
  rewizji. Otwarcie projektu nigdy nie wywołuje tworzenia ścian.

## Zapis, awarie i współpraca

- Oddzielić format i migracje od dostępu do dysku i od sterowania viewerem.
  Polecenia otwarcia, zapisu i aktualizacji linku mają wspólną implementację
  dla interfejsu i przyszłego MCP. Dostęp do plików pozostaje po stronie
  aplikacji. Każdy moduł zgłasza swoje zmiany i zależności.
- Rozróżnić zmiany od ostatniego zapisu projektu i od ostatniego eksportu IFC.
  Jeśli poza nakładką pozostają edytowane tekstury, harmonogram lub zmiany
  georeferencji, zapisać je osobno lub uprzedzić o brakach. Przy pominięciu
  zmian pozostawić ostrzeżenie o niezapisanych danych.
- W [obsługiwanej przeglądarce](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker)
  wybrać katalog w bezpiecznym kontekście. Zapamiętane w IndexedDB uchwyty są
  lokalnym ułatwieniem. [Uprawnienia mogą wygasnąć](https://developer.chrome.com/docs/capabilities/web-apis/file-system-access).
  Dla linków przechowywać ścieżki względem wskazanego katalogu branżowego
  lub nazwę do ponownego wskazania. Nie zapisywać tokenów, adresów `blob:`
  ani prywatnych ścieżek bezwzględnych. Bez obsługi folderów przewidzieć
  pobieranie i otwieranie przenośnej kopii ZIP.
- Zapisywać spójny stan po zakończeniu transakcji. Najpierw nowe zasoby,
  potem sprawdzoną rewizję, na końcu plik główny. Zachować poprzednią poprawną
  rewizję i możliwość jej wyboru przy uszkodzeniu pliku głównego.
  Nie usuwać zasobów potrzebnych do otwarcia zachowanych rewizji. Gdy podczas
  zapisu pojawi się kolejna edycja, pozostawić wskaźnik niezapisanych zmian.
  Przy konflikcie wersji zaproponować osobną kopię. Stosować limity parserów,
  w tym domyślny limit 64 MiB na nakładkę, oraz limity rozpakowanych danych ZIP.
- Pierwsza wersja zakłada jednego zapisującego. [Współpraca przez VPN](../guide/local-vpn-collaboration.md)
  nadal korzysta z pokoju. Zapis stanu pokoju wymaga ustalenia wspólnej rewizji
  i uprawnień gospodarza. Samo zaproszenie nie daje dostępu do folderów ani PDF-ów.
  Nie obiecywać jednoczesnego zapisu na udział sieciowy. Późniejsze odzyskiwanie
  lokalne po awarii ma pokazywać datę kopii i pytać przed jej otwarciem.

## Kolejność wdrożenia i próby odbiorowe

| Krok | Warunek odbioru |
| --- | --- |
| 1. Własny IFC | Zacząć od zera, utworzyć poziomy, siatkę i ściany, zmienić i usunąć element. Zamknąć przeglądarkę, otworzyć projekt w czystym profilu, sprawdzić geometrię i identyfikatory, dodać ścianę, wyeksportować i ponownie otworzyć IFC. Powtórzyć na istniejącym modelu. |
| 2. Sustainability | Umieścić skan i eksport CAD na dwóch poziomach. Przerwać korektę osi i grubości. Wznowić bez rozpoznawania, zatwierdzić część, zapisać i otworzyć dwukrotnie. Zweryfikować brak duplikatów, zgodność skali i zachowanie bez oryginału PDF. |
| 3. Linki | Przenieść projekt na inny komputer. Sprawdzić trzy branże, dwa wystąpienia jednego IFC, ręczny obrót, zmianę nazwy, brak kotwicy, utratę uprawnień i podmianę pliku na inny o tym samym rozmiarze. Źródła mają zachować identyczne bajty. |
| 4. Odporność | Przerwać zapis w każdej fazie, zasymulować brak miejsca, uszkodzony JSON i drugiego zapisującego. Otworzyć ostatnią poprawną rewizję. Sprawdzić, czy nieobsługiwane dane są widoczne w raporcie. |
| 5. Przenoszenie i zespół | Otworzyć spakowaną kopię offline, bez cache. Sprawdzić dwóch klientów VPN, ponowne dołączenie i restart gospodarza. Potwierdzić zakres synchronizacji osobno dla modeli, położeń, PDF-ów i szkiców. |
