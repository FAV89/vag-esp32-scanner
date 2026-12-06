# VAG ESP32 Scanner (Crystal DUDUOS Edition) — Ghid Complet de Proiect

Acest document centralizează toate informațiile tehnice, lista de piese, schema de conexiuni, grupurile de diagnoză VAG (pentru **Skoda Superb 2 2008 2.0 TDI BMP** și mașini mai vechi pe K-Line), precum și pașii de instalare și utilizare pe navigația **DUDUAUTO DUDU7** și telefon.

---

## 1. Context Tehnic & De ce nu merge Vgate iCar Pro (ELM327)
* **Mașina țintă principală:** Skoda Superb 2 (2008), motorizare **2.0 TDI cod BMP** (Pumpe-Düse, 8V, 140 CP).
* **Protocolul ECU motor (`0x01`):** Deși platforma mașinii este PQ46 (CAN-Bus), calculatorul motorului BMP folosește protocolul **VW TP 2.0 (Transport Protocol 2.0)** cu încapsulare **KWP2000**, nu noul protocol UDS.
* **De ce eșuează adaptoarele ELM327 (inclusiv Vgate iCar Pro):** Adaptoarele generice ELM327 nu gestionează la nivel de firmware alocarea dinamică a canalelor CAN (`0x200` -> `0x201`) și pachetele periodice de tip *Keep-Alive / ACK* (~500 ms) cerute de TP 2.0.
* **Compatibilitate extinsă (Mașini vechi VAG 1995–2004):** Proiectul include și suport hardware/software pentru firul **K-Line (protocol KWP1281)**, acoperind modele precum Golf 4, Passat B5/B5.5, Octavia 1, Audi A4 B5/B6.

---

## 2. Lista de Piese Necesare (BOM)

| Nr. | Componentă | Specificație / Model | Rol în circuit | Cost estimativ |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Microcontroler** | **ESP32 DevKit V1** (30 sau 38 pini) | Procesare protocoale CAN & K-Line, Wi-Fi AP, WebServer & WebSockets | ~30–40 lei *(deținut)* |
| 2 | **Transceiver CAN** | **SN65HVD230** (modul 3.3V) | Comunicație CAN High/Low pentru Superb 2 2008 (TP 2.0) | ~10–15 lei |
| 3 | **Transceiver K-Line** | **L9637D** (+ adaptor SOIC8 la DIP8) | Comunicație K-Line (12V <-> 3.3V) pentru mașini VAG vechi (KWP1281) | ~8–12 lei |
| 4 | **Rezistență Pull-Up** | **510 Ω** (0.25W sau 0.5W) | Pull-up obligatoriu între linia `K` și `+12V` pentru L9637D | ~1 leu |
| 5 | **Condensator filtrare** | **100 nF (0.1 µF)** ceramic | Decuplare alimentare pe pinul `Vs` (+12V) al cipului L9637D | ~1 leu |
| 6 | **Sursă alimentare** | **Step-Down DC-DC 12V -> 5V** (ex. MP1584EN / LM2596) | Coborâre tensiune auto (12V–14.4V) la 5.0V stabil pentru ESP32 | ~5–10 lei |
| 7 | **Mufă diagnoză** | **Mufă OBD2 TATĂ (Male) 16 pini** cu carcasă sau fire (pigtail) | Conectare în mufa mamă a mașinii (sub volan, stânga) | ~15–20 lei |

> **Atenție critică:** Dacă folosești un modul step-down reglabil (precum MP1584EN), reglează ieșirea la **exact 5.0V** folosind un multimetru **înainte** de a conecta firele la ESP32!

---

## 3. Schema de Conexiuni (Pinout Sigur ESP32 DevKit V1)

Pinii au fost aleși astfel încât să **evite pinii de strapping/boot** (`GPIO 0, 2, 5, 12, 15`) și **UART0 USB** (`GPIO 1, 3`), prevenind blocarea plăcii la pornire.

### A. Legături ESP32 <-> Module
| Modul / Componentă | Pin Modul | Pin ESP32 DevKit V1 | Observații |
| :--- | :--- | :--- | :--- |
| **Sursă DC-DC (5V)** | `+OUT` (5V) | **`VIN` (sau `5V`)** | Alimentare placă ESP32 |
| **Sursă DC-DC (5V)** | `-OUT` (GND) | **`GND`** | Masă comună |
| **SN65HVD230 (CAN)** | `3V3` | **`3V3`** | Alimentare 3.3V |
| **SN65HVD230 (CAN)** | `GND` | **`GND`** | Masă comună |
| **SN65HVD230 (CAN)** | `CTX` (TX) | **`GPIO 22`** | Transmisie CAN |
| **SN65HVD230 (CAN)** | `CRX` (RX) | **`GPIO 21`** | Recepție CAN |
| **L9637D (K-Line)** | Pin 1 (`RX`) | **`GPIO 16`** | UART2 RX |
| **L9637D (K-Line)** | Pin 4 (`TX`) | **`GPIO 17`** | UART2 TX |
| **L9637D (K-Line)** | Pin 3 (`Vcc`) | **`3V3`** | Referință logică 3.3V |
| **L9637D (K-Line)** | Pin 5 (`GND`) | **`GND`** | Masă comună |
| **L9637D (K-Line)** | Pin 7 (`Vs`) | **+12V (OBD2 Pin 16)** | Alimentare 12V + condensator 100nF spre GND |

### B. Legături Module <-> Mufa OBD2 TATĂ (16 pini)
| Pin Mufă OBD2 Tată | Semnal Standard VAG | Unde se conectează |
| :--- | :--- | :--- |
| **Pin 4** | Chassis Ground (`GND`) | Masa comună (`GND`) |
| **Pin 5** | Signal Ground (`GND`) | Masa comună (`GND`) |
| **Pin 6** | **CAN High** | Pinul `CANH` de pe modulul **SN65HVD230** |
| **Pin 7** | **K-Line** | Pinul 6 (`K`) de pe **L9637D** + rezistență **510 Ω** spre Pin 16 (+12V) |
| **Pin 14** | **CAN Low** | Pinul `CANL` de pe modulul **SN65HVD230** |
| **Pin 16** | **+12V Baterie (Permanent)** | Intrarea `+IN` la sursa Step-Down (5V) și Pin 7 (`Vs`) la L9637D |

---

## 4. Grupuri de Diagnoză & Module VAG Suportate

### A. Modul Motor — `0x01` (Engine — 2.0 TDI BMP)
* **Grupul 001:** Turația motorului (`RPM`) și cantitatea de motorină injectată la relanti (normal: `4.5 – 6.5 mg/str`).
* **Grupul 003:** Debitmetru aer — `MAF Specified` vs. `MAF Actual` (`mg/str`) și gradul de deschidere `EGR (%)`.
* **Grupul 004:** Unghiul de sincronizare al axului cu came — `Torsion Value` (câmpul 4; normal: `-1.5°` până la `+0.5° KW`).
* **Grupul 007:** Temperatura motorinei (`°C`), temperatura aerului admis (`°C`) și temperatura lichidului de răcire (`°C`).
* **Grupul 011:** Presiune turbină — `Specified Boost` vs. `Actual Boost` (`mbar`) și ciclul electrovalvei `N75 (%)`.
* **Grupul 012:** Tensiunea bateriei / încărcarea alternatorului (`V`; normal cu motorul pornit: `13.8V – 14.4V`).
* **Grupul 013:** Corecțiile pe injectoarele Pumpe-Düse (normal: între `-2.8` și `+2.8 mg/str`, ideal cât mai aproape de `0.00`).
* **Grupul 018:** Status electrovalve injectoare (`000` = funcționare normală).
* **Grupul 023:** Timpul de comutare injectoare — `BIP` (normal: între `-30` și `+30`).
* **Grupul 062:** Comparație temperatură antigel motor (`G62`) vs. ieșire radiator (`G83`) — verificare termostat.
* **Grupul 067:** Temperaturile gazelor de evacuare (înainte de turbo și înainte/după DPF) și **Presiunea diferențială DPF** (câmpul 3; normal la relanti: `0 – 15 mbar`).
* **Grupul 068:** **Starea Filtrului de Particule (DPF):**
  * *Câmpul 1:* Încărcarea cu funingine (`Soot Load %` — regenerarea activă pornește peste ~40–45%; peste ~75% intră în *Limp Mode*).
  * *Câmpul 2:* **Masa de cenușă (`Oil Ash Mass` în grame)** — uzura ireversibilă a filtrului (limita maximă pentru motorul BMP este **60 g**).
* **Grupul 073:** Kilometri și timp de la ultima regenerare DPF reușită.

### B. Modul Ceasuri de Bord — `0x17` (Instruments)
* **Grupul 006 & Grupul 050:** **Nivelul uleiului (`mm`)** și **Temperatura uleiului (`°C`)** citite de senzorul G266 din baia de ulei.
* **Canalul 02 (Adaptation):** Resetare Interval Service / Schimb Ulei (scriere valoare `0`).

### C. Alte Module Scanate pentru Erori (DTC)
* **`0x03`** — ABS / ESP (senzori roți, pompă ABS)
* **`0x08`** — Climatronic (presiune freon, clapete)
* **`0x15`** — Airbag (senzori impact, mufe scaune)

---

## 5. Funcționalități Software & Interfață Web (Crystal Style)

Proiectul este salvat pe GitHub în repozitoriul **`FAV89/vag-esp32-scanner`**:
* **Design Crystal / Glassmorphism (DUDUOS Style):** Fundal întunecat (`#070b14`), carduri translucide cu blur, ceasuri radiale SVG animate și grafic live HTML5 Canvas (100% offline, fără dependențe externe).
* **Teme OEM VAG:** Skoda Superb 2 (`SS2` - verde vRS), Skoda Octavia, VW Golf, VW Beetle/Passat, Audi Sport și DUDU Crystal.
* **Layout Personalizabil (Drag & Drop):** Buton *Aranjează Carduri (Blocat/Deblocat)* compatibil cu ecranul tactil (touchscreen) și mouse, cu salvare automată în `localStorage`.
* **Funcții Interactive & Siguranță:**
  * **Mod Demo Live:** Simulează datele unui motor 2.0 TDI în mers pentru testarea bordului fără mașină.
  * **Asistent Vocal (TTS):** Anunță vocal în română pornirea/oprirea regenerării DPF și alertele de temperatură (`>105°C` antigel).
  * **Carduri Explicative & Dicționar Erori:** Explicații în română cu intervale normale și cauze probabile pentru codurile VAG comune.
  * **Datalogger CSV:** Înregistrare și descărcare fișier `.csv` direct în browser.
* **Web OTA (Over-The-Air):** Actualizare firmware (`firmware.bin`) și interfață (`littlefs.bin`) prin Wi-Fi direct din pagina scannerului (`/update`).

---

## 6. Ghid de Instalare & Utilizare pe DUDUAUTO DUDU7

### Pasul 1: Scrierea inițială pe ESP32 (din Browser)
1. Conectează placa **ESP32 DevKit V1** prin cablu USB la un PC/laptop (folosind **Google Chrome** sau **Microsoft Edge**).
2. Accesează pagina de instalare GitHub Pages: `https://fav89.github.io/vag-esp32-scanner/`
3. Apasă butonul **„Instalează Firmware”**, selectează portul serial USB (`CP2102` / `CH340`) și așteaptă finalizarea scrierii (`bootloader`, `partitions`, `firmware` și `littlefs`).

### Pasul 2: Conectarea pe Navigația DUDU7 (cu Internet 4G activ)
1. Introdu mufa OBD2 a scannerului în mașină și pune contactul.
2. Pe **DUDU7**, cartela **4G** rămâne activă pentru internet (Waze, Spotify, YouTube).
3. Intră în setările **Wi-Fi** de pe DUDU7 și conectează-te la rețeaua emisă de ESP32:
   * **SSID:** `VAG-Scanner`
   * **Parolă:** `12345678`
4. Când Android afișează notificarea *„Rețeaua nu are acces la internet”*, apasă **„Păstrează conexiunea (Nu mai întreba)”**.
5. Deschide Chrome pe DUDU7 și accesează IP-ul fix: **`http://192.168.4.1`**
6. Apasă pe meniul Chrome (cele 3 puncte) -> **„Adaugă pe ecranul de pornire (Install App)”** pentru a instala aplicația ca **PWA Full-Screen** (fără bară de adresă), pregătită inclusiv pentru modul **Split-Screen** lângă Waze.
