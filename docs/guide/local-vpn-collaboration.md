# Lokalny viewer i współpraca przez VPN

Pełny viewer może działać na jednym komputerze, a pozostali uczestnicy otwierają
jego adres przez VPN. Ten sam host uruchamia istniejący serwer
`@ifc-lite/collab-server`. Współdzielone modele, geometria i zmiany przechodzą
przez ten serwer. Nie potrzeba wdrożenia na publicznym hostingu ani konta AI.

Ta konfiguracja zachowuje istniejące pokoje, zaproszenia i uprawnienia. Nowe
narzędzia Sustainability powinny korzystać z tych samych operacji modelowania,
które już obsługują współpracę. Obecny interfejs blokuje umieszczanie podkładów
PDF podczas aktywnej sesji. Przygotuj podkłady i model przed utworzeniem pokoju.
Synchronizację PDF sprawdź u odbiorcy. Zweryfikuj geometrię zapisaną do modelu
oraz dostępność oryginalnego PDF, jego kalibracji i ponownej edycji.
Pełny współdzielony obieg źródłowych podkładów
wymaga dalszego wdrożenia i weryfikacji.

Przed sesją wybierz sposób zachowania podkładu.

| Operacja | Co zachowuje | Co trzeba zachować osobno |
| --- | --- | --- |
| **Place reference** i eksport rejestracji | Ustawienie podkładu w przestrzeni, kalibrację i identyfikatory źródła | Obraz oraz oryginalny PDF. Plik rejestracji ich nie zawiera |
| **Save into model → Image**, następnie eksport modelu | `IfcAnnotation` z płaszczyzną i teksturą. Eksport modelu pakuje obrazy do IFCZIP | Oryginalny PDF oraz rejestrację, jeśli potrzebujesz ponownej pracy na źródłowym podkładzie |
| **Save into model → PDF vectors**, następnie eksport modelu | Obsługiwane wektory jako geometrię IFC z raportem pochodzenia i konwersji | Oryginalny PDF i rejestrację. Edycja dokumentu PDF i rozpoznawanie ścian wymagają osobnych narzędzi |

Udostępnienie gotowego modelu ma istniejącą ścieżkę przesyłania siatek,
tekstur i przenośnego źródła IFC/IFCZIP. Źródłowe dokumenty PDF pozostają
w pamięci sesji przeglądarki i wymagają osobnego zachowania. Po zamknięciu strony
do dalszej konwersji wektorów trzeba ponownie dostarczyć ten sam PDF.

## Układ usług

```text
Przeglądarki uczestników (także gospodarza)
  https://NAZWA-HOSTA-VPN/
            |
       Caddy :443 — certyfikat zaufany na każdym komputerze
            |-- /             -> apps/viewer/dist
            |-- /relay/*      -> 127.0.0.1:1234 (serwer współpracy)
```

WebGPU wymaga bezpiecznego kontekstu. Przeglądarki dopuszczają lokalne
`http://localhost`. Adres `http://ADRES-VPN` otwierany z drugiego komputera
trzeba zastąpić adresem HTTPS. Sesje WebSocket używają WSS.
[WebGPU — wymagania przeglądarki](https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API).

Szablon [Caddyfile](../../deploy/local-vpn/Caddyfile) obsługuje stronę i relay
pod jednym adresem. `handle_path` usuwa `/relay` przed przekazaniem żądania,
a `reverse_proxy` obsługuje także WebSocket. Dodane nagłówki COOP/COEP
zachowują izolację wymaganą przez viewer.
[Ścieżki w Caddy](https://caddyserver.com/docs/caddyfile/directives/handle_path),
[WebSocket przez proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy).

## Dane potrzebne do uruchomienia

- Nazwa hosta lub stały adres VPN, osiągalny z obu komputerów. Przykładowe
  `ifclite.example.internal` zastąp swoim adresem.
- Adres interfejsu VPN hosta, na którym Caddy ma nasłuchiwać.
- Zaufany certyfikat HTTPS dla tej nazwy, wystawiony przez firmowe albo lokalne CA
  Caddy. Uczestnicy muszą ufać jego publicznemu certyfikatowi głównemu.
- Działający build viewera, Node.js, Git for Windows, przypięty w repo pnpm oraz Caddy 2.

Szablon domyślnie nasłuchuje tylko na `127.0.0.1`. Nie zmienia zapory ani
konfiguracji VPN. Dla zespołu należy dopuścić TCP 443 na interfejsie VPN.
Port 1234 pozostaje wyłącznie lokalny. Host musi działać podczas sesji.

## 1. Przygotowanie i build viewera

Polecenia PowerShell wykonuj z katalogu głównego repozytorium. Launcher
[`local-viewer.ps1`](../../scripts/local-viewer.ps1) ustawia przypięte pnpm
i Git Bash dla istniejących skryptów repozytorium bez zmiany globalnego PATH.

```powershell
.\scripts\local-viewer.ps1 -Mode setup -WasmVersion 17.0.0
```

Jeśli środowisko jest już przygotowane, pomiń instalację. Wersja 17.0.0 jest
tymczasowym wyborem dla [tego checkoutu](../../LOCAL_DEVELOPMENT.md).
Jeżeli gotowy WASM nie zawiera wymaganych eksportów, skrypt odmówi instalacji.
Wtedy potrzebna jest kompilacja z przypiętym Rust/wasm-pack przez
`corepack pnpm build:wasm`.

Ustaw docelowy adres **przed buildem**.

```powershell
$env:IFC_VPN_HOST = 'ifclite.example.internal'
$env:VITE_COLLAB_ENABLED = 'true'
$env:VITE_COLLAB_SERVER_URL = "wss://$($env:IFC_VPN_HOST)/relay"
.\scripts\local-viewer.ps1 -Mode build
```

Zmienne `VITE_*` trafiają do statycznego builda. Po zmianie adresu hosta trzeba
go przebudować. W repo istnieją też nadpisania dla poszczególnych przeglądarek.
Pozostawione po testach mogą przesłonić powyższy adres. W takim przypadku usuń wyłącznie
klucze `ifc-lite:collab:server-url` i `ifc-lite:collab:enabled` w pamięci lokalnej
tej strony i odśwież ją.

## 2. Serwer współpracy

W pierwszym terminalu PowerShell utwórz trwały sekret podpisujący zaproszenia.
Poniższy blok tworzy go tylko raz i nie wypisuje wartości.

```powershell
$ifcLocalData = Join-Path $env:LOCALAPPDATA 'IFCLite'
New-Item -ItemType Directory -Force -Path $ifcLocalData | Out-Null
$ifcSecretFile = Join-Path $ifcLocalData 'collab-token-secret.txt'
if (-not (Test-Path -LiteralPath $ifcSecretFile)) {
    node -p "require('node:crypto').randomBytes(32).toString('hex')" |
        Set-Content -LiteralPath $ifcSecretFile -NoNewline
}
$env:COLLAB_TOKEN_SECRET = (Get-Content -LiteralPath $ifcSecretFile -Raw).Trim()
$env:COLLAB_DATA_DIR = Join-Path $ifcLocalData 'collab-data'
$env:COLLAB_HOST = '127.0.0.1'
$env:COLLAB_PORT = '1234'
$env:COLLAB_TRUST_PROXY = 'true'
.\scripts\local-viewer.ps1 -Mode collab
```

Sekret jest wymagany do działania przycisku **Share**. Viewer pobiera
podpisane zaproszenie z `/collab/token`, a anonimowy tryb serwera nie uruchamia
tej trasy. Sekret przechowuj po stronie serwera. Nie wpisuj go do zmiennych `VITE_*`.

Serwer przechowuje dzienniki pokojów, bloby geometrii oraz stan uprawnień
w `COLLAB_DATA_DIR`. Zachowuj ten katalog i sekret pomiędzy uruchomieniami.
Kopie zapasowe wykonuj po poprawnym zatrzymaniu serwera. Zmiana sekretu
unieważnia wcześniejsze linki. Pierwszy twórca pokoju otrzymuje rolę admin,
a kolejne zaproszenia mogą mieć rolę viewer, commenter lub editor.
Szczegóły opisuje [przewodnik serwera współpracy](collab-server.md).

## 3. HTTPS na interfejsie VPN

Uruchom poniższe polecenia w drugim terminalu, również z katalogu głównego repozytorium.

```powershell
$env:IFC_VPN_HOST = 'ifclite.example.internal'
$env:IFC_VPN_BIND_IP = 'ADRES_IP_INTERFEJSU_VPN'
caddy validate --config deploy/local-vpn/Caddyfile --adapter caddyfile
caddy run --config deploy/local-vpn/Caddyfile --adapter caddyfile
```

Zastąp oba przykładowe adresy rzeczywistymi. Nazwa musi rozwiązywać się na
ustawiony adres VPN także na komputerze gospodarza. Polecenia zakładają, że
`caddy` jest dostępne w PATH. Można też użyć pełnej ścieżki do `caddy.exe`.

Szablon używa `tls internal`. Caddy tworzy własne lokalne CA. Jego publiczny
certyfikat główny musi być zaufany na każdym komputerze otwierającym viewer.
Skonfiguruj to zaufanie przed pracą, aby strona otwierała się bez ostrzeżenia certyfikatu.
Administrator sieci może rozprowadzić certyfikat. Nie udostępniaj prywatnego
klucza CA. Jeśli macie już certyfikat firmowy dla hosta, zastąp `tls internal`
w lokalnej kopii konfiguracji wpisem `tls "ścieżka-do-cert.pem" "ścieżka-do-key.pem"`.
[Lokalne HTTPS w Caddy](https://caddyserver.com/docs/automatic-https#local-https),
[własny certyfikat](https://caddyserver.com/docs/caddyfile/directives/tls).

## 4. Zaproszenie drugiej osoby i sprawdzenie działania

1. Na obu komputerach otwórz `https://NAZWA-HOSTA-VPN/relay/healthz`.
   Oczekiwany wynik zawiera `"ok": true`, bez błędu certyfikatu.
2. Gospodarz otwiera `https://NAZWA-HOSTA-VPN/`, wczytuje model lub tworzy
   nowy i wybiera **Share**. Wybiera zakres (aktywny model lub wszystkie modele)
   i rolę odbiorcy, następnie tworzy link.
3. Gospodarz przekazuje link drugiej osobie. Link musi zawierać adres VPN,
   ponieważ aplikacja bierze go z aktualnego adresu strony. Link utworzony
   na `localhost` będzie wskazywał komputer odbiorcy.
4. Druga osoba otwiera link w swojej przeglądarce. Sprawdź obecność obu osób,
   wczytanie geometrii i zmianę modelu widoczną po obu stronach.
5. Dla podkładu przygotowanego **przed utworzeniem pokoju** sprawdź u odbiorcy
   położenie, skalę i widoczność zapisanych elementów. Obecne UI blokuje dodawanie
   podkładu podczas sesji. Osobno sprawdź dostępność źródłowego PDF i możliwość jego edycji.
6. Zamknij i ponownie uruchom relay z tym samym katalogiem i sekretem, następnie
   sprawdź wejście tym samym zaproszeniem. Osobno sprawdź link z rolą viewer,
   który nie powinien pozwalać na edycję.

Dwa okna tego samego profilu mogą komunikować się przez BroadcastChannel
bez udziału sieci. Odbiór wdrożenia wymaga dwóch komputerów lub przynajmniej
dwóch niezależnych profili przeglądarki. Dwa komputery pozwalają dodatkowo sprawdzić VPN,
zaporę, DNS i zaufanie certyfikatu.

## Co obejmuje ta konfiguracja

Obsługuje pełny statyczny viewer i relay współpracy. Usługi chmurowe, logowanie
do zewnętrznych źródeł oraz AI mają własne backendy i konfigurację, więc nie
stają się lokalnymi usługami przez uruchomienie tego proxy. Nie są potrzebne
do podstawowej pracy z lokalnymi modelami i zaproszeniami.

Przy braku połączenia sprawdź najpierw adres strony i relay. `404` z
`/relay/collab/token` zwykle oznacza brak `COLLAB_TOKEN_SECRET` albo niepoprawne
proxy. `502` oznacza niedostępny serwer na `127.0.0.1:1234`. Gdy podkład lub model
nie dociera do odbiorcy, sprawdź połączenie WebSocket oraz trasy `/relay/blobs/*`.

Testy istniejące w repo obejmują relay i dwóch klientów, podpisane zaproszenia,
federację oraz PDF w pokoju. Uruchom je przez Turbo z katalogu głównego repozytorium.

```powershell
corepack pnpm test --filter=@ifc-lite/collab --filter=@ifc-lite/collab-server
```

Pełne scenariusze przeglądarkowe są w
`tests/e2e/collab-federation-scope.e2e.spec.ts` i
`tests/e2e/collab-pdf-vector-room.e2e.spec.ts`.
Ich przygotowanie opisuje [przewodnik testowania](../contributing/collaboration-testing.md).
Po testach localhost wykonaj powyższe sprawdzenie na VPN.

Szablon sprawdzono 17 grudnia 2026 poleceniem `caddy adapt --pretty` na
[oficjalnym Caddy 2.11.9 dla Windows amd64](https://github.com/caddyserver/caddy/releases/tag/v2.11.9).
Archiwum zweryfikowano przez SHA-256 z metadanych wydania oraz SHA-512
z opublikowanego pliku sum. Adapter potwierdził domyślny nasłuch loopback,
podstawianie hosta/adresu VPN oraz usuwanie `/relay` przed przekazaniem żądania
do `127.0.0.1:1234`. Sprawdzono także, że klient zachowuje ten prefiks dla
tokenów, operacji na pokojach, blobów, połączeń WebSocket i potwierdzania synchronizacji.

Sprawdzenie adapterem nie uruchamia serwera i nie instaluje certyfikatów.
Walidacja oraz odbiór na docelowych komputerach pozostają do wykonania.
Konkretna sieć VPN, certyfikat i połączenie drugiego komputera nie zostały
jeszcze przetestowane.
