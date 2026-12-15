# 🚗 VAG ESP32 Scanner — DUDU7 Edition

Scanner auto wireless DIY bazat pe **ESP32 DevKit V1**, construit special pentru diagnosticarea completă a vehiculelor din grupul **VAG (Skoda, VW, Audi, Seat)** — atât generația **CAN VW TP 2.0 (2004–2009)**, cât și generația clasică **K-Line / KWP1281 (1995–2004)**.

Interfața web este inspirată din design-ul **DUDUOS Crystal (Glassmorphism)**, funcționează **100% offline** (găzduită în memoria flash LittleFS a ESP32-ului), este instalabilă ca aplicație **PWA (Progressive Web App)** pe navigația auto **DUDUAUTO DUDU7** sau pe telefon și suportă actualizări **Web OTA** prin Wi-Fi.

---

## ✨ Funcționalități Principale

* **Dual-Protocol VAG:**
  * **CAN VW TP 2.0 + KWP2000** (`SN65HVD230`) — testat pentru **Skoda Superb 2 (2008) 2.0 TDI cod BMP**, Octavia 2, Passat B6, Golf 5.
  * **K-Line KWP1281** (`L9637D`) — inițiere 5-baud pentru Golf 4, Passat B5, Octavia 1, Audi A4 B5/B6.
* **Monitorizare Live (Skoda Superb 2 2.0 TDI BMP):**
  * **DPF (Grup 067 & 068):** Încărcare cu funingine (`%`), masă cenușă ulei (`g` — limită max. `60g`), presiune diferențială (`mbar`) și temperaturi gaze evacuare (`°C`).
  * **Injectoare Pumpe-Düse (Grup 013, 018, 023):** Corecții cantitate (`mg/str`), status electrovalve și timpi BIP.
  * **Motor & Turbină (Grup 001, 003, 004, 007, 011, 012, 062):** Presiune turbină cerută vs. reală (`mbar`), N75 (`%`), debitmetru MAF, EGR (`%`), unghi distribuție *Torsion Value* (`°KW`), temperatură antigel/motorină/admisie și tensiune baterie (`V`).
  * **Ceasuri de Bord `0x17` (Grup 006 & 050):** Nivel real ulei (`mm`), temperatură ulei (`°C`) și **Resetare Interval Service (SRI)**.
  * **Scanare & Ștergere Erori (DTC):** Module `0x01` (Engine), `0x03` (ABS/ESP), `0x08` (Clima), `0x15` (Airbag), `0x17` (Instruments) + dicționar local cu cauze probabile.
* **Interfață Cockpit & Funcții Smart:**
  * **Teme OEM VAG:** *Skoda Superb 2 (SS2 vRS)*, *Skoda Octavia*, *VW Golf*, *VW Beetle/Passat*, *Audi Sport*, *DUDU VAG*.
  * **Drag & Drop Touch/Mouse:** Rearanjarea cardurilor pe ecranul tactil DUDU7 cu salvare automată în `localStorage`; buton lacăt 🔒/🔓 pentru blocare/deblocare.
  * **Turometru + temperatură apă (SVG)** cu ace realiste, zonă roșie și sweep la pornire, plus grafic live Canvas HiDPI cu grid și scală.
  * **Datalogger CSV** cu descărcare directă în browser (istoric live ~1h) + **Vgate iCar Pro BLE** (OBD2 live + DTC prin Web Bluetooth, fără ESP32).
* **Fiabilitate & Securitate:**
  * WebSocket cu reconectare automată (backoff exponențial) și indicator **„Date vechi”** când nu mai vin date.
  * AP WPA2 cu parolă configurabilă și **token obligatoriu pentru OTA** (`X-OTA-Token`).

> **Notă:** firmware-ul inclus rulează momentan în **mod simulator** (date demo); interfața, OTA, BLE și securitatea sunt funcționale, iar implementarea CAN/K-Line reală se face când hardware-ul este conectat.

---

## 🛠️ Lista de Piese (BOM)

| Componentă | Specificație / Model | Rol în circuit |
| :--- | :--- | :--- |
| **Microcontroler** | **ESP32 DevKit V1** (30/38 pini) | Procesare protocoale + Wi-Fi AP + Server Web |
| **Transceiver CAN** | Modul **SN65HVD230** (3.3V) | Comunicație CAN High/Low (Skoda Superb 2 BMP) |
| **Transceiver K-Line** | Cip **L9637D** (+ adaptor SOIC8-DIP8) | Comunicație K-Line 12V (mașini VAG 1995–2004) |
| **Sursă Alimentare** | Modul Buck Step-Down **3.3V** *(sau **5V**)* | Coboară 12V–14.4V din OBD2 la 3.3V (sau 5V) |
| **Conector Auto** | **Mufă OBD2 Tată (Male) 16 pini** | Conectare la portul de diagnoză al mașinii |
| **Piese K-Line** | 1x Rezistență **510 Ω** (0.5W) + 1x Cond. **100nF** | Pull-up obligatoriu K-Line la +12V și filtrare |
| **Protecții Safety** | Siguranță **500mA–1A**, Diodă **1N4007**, Diodă TVS **P6KE18CA**, Cond. **100µF/25V**, Rezistențe **100 Ω**, Zener **3.6V** | Protecție auto la impulsuri alternator, polaritate inversă și back-feed USB |

---

## 🛡️ Protecții Electrice Auto (Safety & Automotive Grade)

Instalația electrică a unui motor diesel (în special la pornirea la rece / demaror) generează vârfuri de tensiune și căderi scurte. Pentru siguranța mașinii și a plăcii ESP32, include aceste protecții în schema ta:

1. **Siguranță fuzibilă rapidă (`F1` — 500 mA sau 1 A):** Montată în serie imediat după **Pinul 16 (+12V)** al mufei OBD2. Protejează instalația mașinii în caz de scurtcircuit accidental.
2. **Diodă de protecție la polaritate inversă & USB Back-Feed (`D1` — `1N4007`):** Montată în serie după siguranță (anod spre OBD2, catod spre sursa Step-Down). Previne arderea montajului la legare inversă și **blochează curentul din USB-ul laptopului să se întoarcă spre sursa mașinii** dacă le conectezi simultan.
3. **Diodă TVS bidirecțională (`D2` — `P6KE18CA` sau `SMBJ18CA`):** Montată între linia `+12V` (după siguranță) și `GND`. Taie instantaneu vârfurile de tensiune (*Load Dump* / impulsuri alternator/demaror) peste `18V`.
4. **Condensator tampon (`C1` — `100µF / 25V` electrolitic + `C2` — `100nF` ceramic):** Montați în paralel la intrarea modulului Step-Down (`IN+` și `GND`) pentru a preveni resetarea ESP32-ului când dai la automat.
5. **Protecție linii de date (`R2, R3, R4, R5` — `100 Ω` + `DZ1` Zener `3.6V`):**
   * Rezistențe de `100 Ω` în serie pe firele `TX` și `RX` dintre ESP32 și transceivere (`SN65HVD230` / `L9637D`).
   * O diodă Zener `3.6V` între pinul `RX` al `L9637D` (`GPIO 16`) și `GND` (catod la `GPIO 16`, anod la `GND`), garantând că semnalul nu depășește niciodată 3.3V–3.6V.

---

## 🔌 Numerotarea Pinilor Mufei OBD2 Tată (Male)

```text
   VEDERE DIN FAȚĂ (spre pinii metalici ai mufei OBD2 Tată)
      _________________________________________________
     /  1    2    3    4    5    6    7    8           \
    |  [ ]  [ ]  [ ]  [G]  [G]  [CH] [K]  [ ]           |
    |                                                   |
    |  [ ]  [ ]  [ ]  [ ]  [ ]  [CL] [ ]  [+12V]        |
     \__9___10___11___12___13___14___15___16___________/

   VEDERE DIN SPATE (unde lipești firele în interiorul mufei)
      _________________________________________________
     /  8    7    6    5    4    3    2    1           \
    |  [ ]  [K]  [CH] [G]  [G]  [ ]  [ ]  [ ]           |
    |                                                   |
    | [+12V] [ ] [CL] [ ]  [ ]  [ ]  [ ]  [ ]           |
     \_16___15___14___13___12___11___10___9___________/
```

* **Pin 4 & Pin 5 (`G`):** Masa comună (`GND`)
* **Pin 6 (`CH`):** CAN High (Skoda Superb 2 2008 BMP)
* **Pin 7 (`K`):** K-Line (Mașini VAG vechi KWP1281)
* **Pin 14 (`CL`):** CAN Low (Skoda Superb 2 2008 BMP)
* **Pin 16 (`+12V`):** Alimentare permanentă baterie (+12V / +14.4V)

---

## 🗺️ Tabel Conexiuni (Netlist pentru EasyEDA / Cirkit)

### A. Alimentare (Alege UNA dintre cele două variante de modul Buck)

* **Varianta 1 — Cu modulul tău Step-Down de `3.3V` (Recomandat):**
  * `OBD2 Pin 16` -> `Siguranță 1A` -> `Diodă 1N4007 (A->K)` -> `Nod +12V_PROT`
  * `Nod +12V_PROT` -> `Diodă TVS P6KE18CA` -> `GND`
  * `Nod +12V_PROT` -> `Cond. 100µF/25V (+)` + `Cond. 100nF` -> `GND`
  * `Nod +12V_PROT` -> `Buck 3.3V (IN+)`
  * `Buck 3.3V (OUT+)` -> **`ESP32 Pin 3V3`** + `SN65HVD230 (3V3)` + `L9637D Pin 3 (Vcc)`
* **Varianta 2 — Cu modul Step-Down de `5.0V`:**
  * Aceeași protecție până la `Buck 5V (IN+)`.
  * `Buck 5V (OUT+)` -> **`ESP32 Pin VIN (5V)`**.
  * `ESP32 Pin 3V3` -> alimentează `SN65HVD230 (3V3)` și `L9637D Pin 3 (Vcc)`.

### B. Semnale Date (Pini siguri ESP32 DevKit V1 — fără strapping/UART0)

| Modul / Cip | Pin Modul | Componentă Protecție | Pin Destinație |
| :--- | :--- | :--- | :--- |
| **SN65HVD230 (CAN)** | `CTX` (TX) | Rezistență `100 Ω` | **ESP32 `GPIO 22`** |
| **SN65HVD230 (CAN)** | `CRX` (RX) | Rezistență `100 Ω` | **ESP32 `GPIO 21`** |
| **SN65HVD230 (CAN)** | `CANH` | Direct | **OBD2 `Pin 6` (CAN High)** |
| **SN65HVD230 (CAN)** | `CANL` | Direct | **OBD2 `Pin 14` (CAN Low)** |
| **SN65HVD230 (CAN)** | `GND` | Direct | **Masa comună `GND`** |
| **L9637D (K-Line)** | `Pin 1 (RX)` | Rez. `100 Ω` + Zener `3.6V` la GND | **ESP32 `GPIO 16` (UART2 RX)** |
| **L9637D (K-Line)** | `Pin 4 (TX)` | Rezistență `100 Ω` | **ESP32 `GPIO 17` (UART2 TX)** |
| **L9637D (K-Line)** | `Pin 3 (Vcc)` | Direct | **`+3.3V`** |
| **L9637D (K-Line)** | `Pin 5 (GND)` | Direct | **Masa comună `GND`** |
| **L9637D (K-Line)** | `Pin 7 (Vs)` | Cond. `100nF` la GND | **`Nod +12V_PROT`** |
| **L9637D (K-Line)** | `Pin 6 (K)` | Rez. Pull-Up `510 Ω` către `+12V_PROT` | **OBD2 `Pin 7` (K-Line)** |

---

## 🚀 Instalare Firmware & Utilizare pe DUDUAUTO DUDU7

### 1. Scriere Firmware pe ESP32 direct din Browser (ESP Web Tools)
1. Conectează **ESP32 DevKit V1** prin cablu USB la PC (Chrome sau Edge).
2. Accesează pagina de instalare: **`https://fav89.github.io/vag-esp32-scanner/`**.
3. Apasă **„Instalează Firmware”**, alege portul serial (`CP2102` / `CH340`) și așteaptă finalizarea.

### 2. Conectare pe Navigația Auto DUDUAUTO DUDU7 (cu cartelă 4G)
1. Introdu mufa scannerului în portul OBD2 al mașinii și pune contactul.
2. Pe DUDU7, păstrează **Datele Mobile 4G** active (pentru Waze/Spotify), deschide **Wi-Fi** și conectează-te la:
   * **Rețea (SSID):** `VAG-Scanner`
   * **Parolă:** `vag12345`
3. La notificarea Android *„Rețeaua nu are acces la internet”*, bifează **Păstrează conexiunea**.
4. Deschide Chrome pe DUDU7 la adresa **`http://192.168.4.1`** -> Meniu (3 puncte) -> **Instalează aplicația / Adaugă pe ecranul de pornire** pentru a o rula ca aplicație PWA Full-Screen sau Split-Screen.

### 3. Actualizări viitoare prin Wi-Fi (Web OTA)
* Descarcă fișierele `firmware.bin` sau `littlefs.bin` din GitHub Actions/Pages și încarcă-le din secțiunea **Sistem & Update OTA** a aplicației (`http://192.168.4.1`).
* OTA cere tokenul implicit **`vag-ota-2026`** (se schimbă din `OTA_TOKEN` în `firmware_unificat/src/main.cpp`); fără token serverul răspunde `401`.

---

## 📡 Vgate iCar Pro BLE (Web Bluetooth)

Dashboard-ul se poate conecta direct la dongle-ul **Vgate iCar Pro** (BLE, nume `IOS-Vlink`) din browser, fără ESP32.

### Utilizare
1. Introdu Vgate în portul OBD2 și pune contactul.
2. Deschide dashboard-ul în **Chrome sau Edge pe Android/Desktop** (Web Bluetooth nu merge pe iOS): **`https://fav89.github.io/vag-esp32-scanner/dashboard.html`**.
3. Dashboard-ul trebuie servit în **context sigur**: `https://...` sau `http://localhost`. La `http://192.168.4.1` (AP-ul ESP32) browserul **blochează** Web Bluetooth (acolo se folosește sursa ESP32, iar butonul BLE este ascuns).
4. Apasă **„Vgate BLE: OFF”** -> alege `IOS-Vlink` din lista Bluetooth.
5. Inițializare automată: `ATZ` (4s), `ATE0`, `ATL0`, `ATS0`, `ATH0`, `ATSP0`, apoi probe `0100` (până la 20s pentru auto-detectarea protocolului) și `ATST32`. Comenzile așteaptă `>` sau un răspuns final, fără a întrerupe `SEARCHING...`.
6. Date live (1 Hz): `ATRV` (tensiune), `010C` (RPM), `0105` (apă), `015C` (ulei), `010B` (MAP), `0110` (MAF), `0104` (sarcină), `010D` (viteză), `010F` (IAT). `NO DATA` afișează `--`.
7. **Citește Erori** / **Șterge Erori** scanează Motor (`7E0`/`7E8`), Airbag (`715`/`77F`), ABS (`713`/`77D`), Cluster (`714`/`77E`), apoi revine la `ATSH 7DF` + `ATAR`. Ștergerea cere confirmare.

### BLE UUID-uri
| Serviciu | RX (notify) | TX (write) |
| :--- | :--- | :--- |
| `000018f0-0000-1000-8000-00805f9b34fb` (primar) | `2af0` | `2af1` |
| `0000fff0-0000-1000-8000-00805f9b34fb` (fallback) | `fff1` | `fff2` |

### Pinout OBD2 Male (vedere din fața pinilor, ca portul mașinii)
```
        +---------------------------+
        |  1   2   3   4   5   6   7   8  |
        |  9  10  11  12  13  14  15  16  |
        +---------------------------+
```
| Pin | Semnal | Folosit în proiect |
| :--- | :--- | :--- |
| `4` | Chassis GND | Nu (masă auto) |
| `5` | Signal GND | Masa comună `GND` |
| `6` | CAN High | `SN65HVD230 CANH` |
| `7` | K-Line | `L9637D K` (pull-up 510 Ω) |
| `14` | CAN Low | `SN65HVD230 CANL` |
| `16` | +12V (baterie) | Intrare protecție `+12V_PROT` |

Vedere din spate (pini spre cablu): coloanele sunt inversate (`8 7 6 5 4 3 2 1` / `16 15 14 13 12 11 10 9`).

### Alimentare 3.3V / 5V (Buck) — protecții
Lanț obligatoriu: `OBD2 Pin 16` -> `Siguranță 1A` -> `1N4007` (A->K, blochează întoarcerea de la USB/buck) -> `Nod +12V_PROT`.

| Componentă | Rol | Poziție |
| :--- | :--- | :--- |
| Siguranță `1A` | Limitare curent defect | Serie, imediat după Pin 16 |
| Diodă `1N4007` | Protecție polaritate inversă + back-feed | Serie, A la siguranță, K la `+12V_PROT` |
| TVS `P6KE18CA` | Supresie vârfuri load-dump | `+12V_PROT` la `GND` |
| Condensator `100µF/25V` | Filtrare la intrarea buck | `+12V_PROT` la `GND` (plus `100nF` lângă buck) |
| Rezistență `100 Ω` | Limitare curent pe linii de date | Serie pe `CTX`, `CRX`, `L9637D Pin 1` |
| Zener `3.6V` | Limitare tensiune RX K-Line la 3.3V | `L9637D Pin 1` la `GND` (după rezistența de 100 Ω) |

* **Varianta 3.3V:** `Nod +12V_PROT` -> `Buck 3.3V IN+`, `OUT+` -> `ESP32 3V3`.
* **Varianta 5V:** `Nod +12V_PROT` -> `Buck 5V IN+`, `OUT+` -> `ESP32 VIN`.
* Ambele: verifică tensiunea cu multimetrul **înainte** de a conecta ESP32.

### Note de siguranță
* Nu conecta 12V direct pe pinii ESP32 (3.3V logic). Zenerul și rezistențele sunt obligatorii pe RX.
* Nu scoate/introduce OBD2 cu contactul pornit în timpul scrierii DTC.
* Ștergerea DTC modifică memoria calculatoarelor auto: folosește doar când ești sigur.
