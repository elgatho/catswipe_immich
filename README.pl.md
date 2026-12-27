<p align="center">
  <img src="frontend/public/icon.svg" alt="Catswipe logo" width="120">
</p>

<h1 align="center">Catswipe</h1>

[English](README.md)

Mała aplikacja webowa (PWA) do sprzątania biblioteki [Immich](https://immich.app) z telefonu: pokazuje losowe zdjęcie z Twojej osi czasu, **w lewo – do kosza**, **w prawo – zostaje**. Jeden kontener Docker na własnym serwerze, interfejs po polsku i angielsku.

Niezależny projekt, niezwiązany z zespołem Immich.

<p align="center">
  <img src="docs/screenshots/pl-deck.png" alt="Karta ze zdjęciem" width="24%">
  <img src="docs/screenshots/pl-trash.png" alt="W lewo: kosz" width="24%">
  <img src="docs/screenshots/pl-keep.png" alt="W prawo: zostaje" width="24%">
  <img src="docs/screenshots/pl-menu.png" alt="Menu z dwoma kontami" width="24%">
</p>

## Co robi

- Losowe zdjęcia z całej osi czasu, bez powtórek, z postępem. Archiwum i folder zablokowany są pomijane.
- Ulubione i filmy są domyślnie ukryte; oba można włączyć w menu.
- **W lewo** = po 5 sekundach do kosza Immich, z przyciskiem **Cofnij**. **W prawo** = nie pokazuj więcej (pamiętane dla użytkownika Immich, wspólne dla jego urządzeń; można zresetować).
- Zamiast gestu można użyć przycisków i klawiszy (←, →, Z); szczypanie powiększa.
- Decyzje zapisują się najpierw na serwerze, więc zamknięcie aplikacji ani restart kontenera ich nie gubi.

## Jak działają konta

Żeby przełączyć się na inną osobę, **logujesz się jako ona, jej e-mailem i hasłem**, jeden raz. Immich nie ma podszywania się pod użytkownika, nawet dla administratora, i ta aplikacja go nie udaje. Potem konta przełącza się jednym dotknięciem.

- Lista kont należy do urządzenia. Drugi telefon startuje z pustą listą.
- Hasło trafia do Immich i nie jest zapisywane; przechowywany jest tylko token sesji, zaszyfrowany.
- **Zdjęcia partnera nigdy się nie pokazują**, nawet przy udostępnianiu partnerowi na osi czasu. Pokazać i usunąć można tylko zasoby należące do aktywnego konta.
- Serwer Immich musi mieć włączone logowanie hasłem.

### Kilka kont naraz: także zdjęcia partnera

Immich nie pozwala usunąć zdjęć, które udostępnia Ci partner. W Catswipe możesz dodać na jednym urządzeniu kilka kont (swoje i partnera, każde z własnym hasłem) i wybrać **Wszystkie na przemian**: karty z kont pojawiają się po kolei, a każde zdjęcie trafia do kosza z konta, do którego należy. Dzięki temu posprzątasz obie biblioteki za jednym razem. Rób to tylko za zgodą właściciela; jego zdjęcia trafiają do jego kosza w Immich.

## Usuwanie nie jest trwałe

Aplikacja tylko przenosi zasoby do **kosza Immich**; można je przywrócić w Immich, dopóki kosz nie zostanie opróżniony (domyślnie 30 dni). Nigdy nie usuwa trwale i nigdy nie opróżnia kosza. Gdy kosz na serwerze jest wyłączony, usuwanie jest zablokowane.

## Instalacja

Wymagania: Docker z Compose, osiągalny serwer Immich (rozwijane z wersją 4.0), amd64 lub arm64.

1. Pobierz [`compose.yaml`](compose.yaml) i [`.env.example`](.env.example) do pustego katalogu i wykonaj `cp .env.example .env`.
2. W `.env` ustaw `IMMICH_URL` i wybierz `TLS_MODE` (niżej).
3. Utwórz katalog danych **przed pierwszym startem** i nadaj go użytkownikowi, na którym działa kontener (`PUID`/`PGID`, domyślnie 1000):

   ```sh
   mkdir -p data/certs
   sudo chown -R 1000:1000 data
   ```

4. `docker compose up -d`, potem sprawdź przez `docker compose ps`, że kontener ma stan `healthy`.

Własna budowa obrazu: `docker build -f docker/Dockerfile -t ghcr.io/elgatho/catswipe:latest .`

| Zmienna | Domyślnie | Znaczenie |
|---|---|---|
| `IMMICH_URL` | wymagana | Adres Immich widziany z kontenera |
| `TLS_MODE` | `files` | `files`: aplikacja sama obsługuje HTTPS; `proxy`: zwykłe HTTP za reverse proxy |
| `PORT` | `8443` | Port w kontenerze (w `compose.yaml` stały 8443; zmieniaj `HOST_PORT`) |
| `UNDO_MS` | `5000` | Opóźnienie przed przeniesieniem do kosza |
| `LOGIN_LIMIT` | `10` | Próby logowania na minutę z jednego adresu |
| `TRUST_PROXY` | brak | Tryb proxy: lista IP/CIDR zaufanego reverse proxy |
| `LOG_LEVEL` | `warn` | `error`, `warn`, `info`, `debug` |
| `DATA_DIR` | `/data` | Baza, klucz szyfrujący, certyfikaty |
| `STATIC_DIR` | `/app/public` | Zbudowany interfejs (ustawia obraz) |

## HTTPS

HTTPS jest konieczne: ciasteczko logowania ma atrybut `Secure`, a telefony instalują PWA tylko z zaufanego HTTPS.

### Własny certyfikat (`TLS_MODE=files`), np. z mkcert

Na dowolnym komputerze z [mkcert](https://github.com/FiloSottile/mkcert), z nazwą, którą otworzysz na telefonie:

```sh
mkcert -install
mkcert -cert-file cert.pem -key-file key.pem catswipe.home.arpa
```

Włóż oba pliki do `data/certs/`, zadbaj, by użytkownik kontenera mógł je odczytać (`sudo chown 1000:1000 data/certs/*.pem`), i skieruj tę nazwę w DNS na serwer. Otwórz `https://catswipe.home.arpa:8443` (albo ustaw `HOST_PORT=443`). Brak lub nieczytelny certyfikat zatrzymuje kontener z komunikatem wskazującym plik. Podmieniony certyfikat jest wczytywany w ciągu 12 godzin albo od razu: `docker compose kill -s HUP catswipe`.

Każdy telefon musi ufać Twojemu certyfikatowi głównemu mkcert (`rootCA.pem` w katalogu z `mkcert -CAROOT`). Kopiuj **tylko** `rootCA.pem`, nigdy `rootCA-key.pem`.

- **iPhone:** wyślij plik na telefon, zainstaluj profil w Ustawieniach, potem włącz go w Ogólne → To urządzenie → Ustawienia zaufania certyfikatów.
- **Android:** Ustawienia → Zabezpieczenia → Szyfrowanie i dane logowania → Zainstaluj certyfikat → Certyfikat CA (nazwy menu bywają różne).

### Reverse proxy (`TLS_MODE=proxy`)

Proxy kończy HTTPS i przekazuje ruch po HTTP na port 8443. **Musi przekazywać oryginalny nagłówek `Host`** (inaczej zapisy są odrzucane). Gdy proxy działa na tym samym hoście, ustaw `BIND_ADDRESS=127.0.0.1`. Ustaw `TRUST_PROXY` na IP lub CIDR proxy, a proxy niech wysyła `X-Forwarded-For`; bez tego limit logowań jest wspólny dla wszystkich za proxy. Podaj adres widziany przez kontener: dla proxy na hoście Dockera to zwykle brama sieci Dockera kontenera, a nie `127.0.0.1` (przy `LOG_LEVEL=info` i pustym `TRUST_PROXY` widać go w logu jako `remoteAddress`). Ufaj tylko samemu proxy: zaufany adres może podać się za dowolnego klienta. Aplikacja musi być pod głównym adresem nazwy, nie w podkatalogu.

nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8443;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

## Instalacja na telefonie

- **iPhone / iPad:** otwórz adres w Safari → Udostępnij → **Do ekranu początkowego**.
- **Android:** otwórz w Chrome → menu ⋮ → **Zainstaluj aplikację** (lub **Dodaj do ekranu głównego**).

Nie ma trybu offline: interfejs może się otworzyć, ale zdjęcia wymagają sieci.

## Bezpieczeństwo

- Aplikacja jest przeznaczona do **sieci domowej lub VPN**. Nie wystawiaj jej do internetu.
- Przeglądarka nigdy nie łączy się z Immich i nie dostaje jego tokenów. Adres Immich pochodzi wyłącznie z `IMMICH_URL`.
- Każde urządzenie ma losowe ciasteczko `HttpOnly; Secure; SameSite=Strict`; zapisywany jest tylko jego hash. Kto ma odblokowany, zalogowany telefon, może używać jego kont.
- Tokeny są szyfrowane (AES-256-GCM) kluczem `data/secret.key`. Kto ma i klucz, i bazę, może użyć sesji: chroń i archiwizuj `data/` odpowiednio.
- Zdjęcia mają `Cache-Control: private` i service worker ich nie zapisuje.
- Kontener działa bez roota, z systemem plików tylko do odczytu, bez uprawnień (capabilities) i z limitami zasobów.

Zgłaszanie podatności: [SECURITY.md](SECURITY.md).

## Rozwój

Node.js 22+. Testy i rozwój używają wyłącznie **atrapy Immich**, nigdy prawdziwego serwera.

```sh
docker compose -f compose.dev.yaml up --build   # aplikacja i atrapa na http://localhost:8443
```

Konta atrapy: `anna@example.com` / `anna-pass`, `jan@example.com` / `jan-pass`.

Bez Dockera:

```sh
cd backend && npm ci
npm run mock                      # terminal 1: atrapa Immich na :2283
IMMICH_URL=http://127.0.0.1:2283 TLS_MODE=proxy DATA_DIR=./data npm run dev   # terminal 2

cd frontend && npm ci && npm run dev   # terminal 3, /api kierowane na :8443
```

Sprawdzenia: `npm run check`, `npm test`, `npm run build` w `backend/` i `frontend/`.

Testy end-to-end (Playwright, Chromium) są w `e2e/`:

```sh
cd e2e && npm ci && npx playwright install --with-deps chromium
npm test              # atrapa + zbudowany backend i frontend (najpierw `npm run build` w obu)
npm run test:docker   # obraz produkcyjny z docker/Dockerfile + atrapa
```

Aby przetestować coś, co już działa, ustaw `E2E_BASE_URL` i `E2E_MOCK_URL` (oraz `E2E_RESTART_CMD` dla testu restartu); adres musi być `https://` albo `localhost`, aplikacja podłączona do atrapy i z wysokim `LOGIN_LIMIT`. Zobacz [CONTRIBUTING.md](CONTRIBUTING.md).

## Licencja

[MIT](LICENSE)
