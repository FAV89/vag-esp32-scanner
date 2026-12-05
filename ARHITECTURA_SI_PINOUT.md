# Arhitectura si Pinout - VAG ESP32 Scanner

---

## 1. Pinout Complet și Comun (ESP32 + SN65HVD230 + L9637D)

Pentru a evita conflictele de pini (cum ar fi utilizarea acelorași pini pentru UART sau SPI/I2C), alocarea pinilor pe ESP32 este strict delimitată:

| Componentă / Modul | Chip / Protocol | Pini ESP32 | Descriere / Observații |
|---|---|---|---|
| **Transceiver CAN** | SN65HVD230 (CAN Bus) | TX: GPIO 22<br>RX: GPIO 21 | Conectat la CAN-Bus comfort / diagnostic (Pins CAN_H / CAN_L). |
| **Transceiver K-Line** | L9637D (KWP1281 / ISO 9141) | TX: GPIO 17<br>RX: GPIO 16 | Seriala Hardware UART2 pe ESP32 (evită conflictele cu UART0 de debug). |
| **Indicator / Status** | LED Status / Debug | GPIO 2 | LED intern sau extern pentru stare conexiune Wi-Fi / Citire. |
| **Alimentare** | Modul / Step-Down 12V -> 5V/3.3V | 5V / VIN, GND | Alimentare stabilizată din mufa OBD2 (Pin 16 / Pin 4+5 GND). |

---

## 2. Lista de Librării PlatformIO / Arduino IDE

Pentru compilarea completă a aplicației integrate sunt necesare următoarele librării:

1. **ESP32CAN** sau **driverul nativ CAN ESP32** (pentru VW TP2.0 over CAN).
2. **HardwareSerial** (nativ ESP32 / Arduino core) pentru K-Line prin UART2.
3. **WiFi & WebServer / ESPAsyncWebServer** (pentru interfața web locală).
4. **ArduinoJson** (opțional, pentru serializarea datelor către WebSockets/HTML).
5. **KLineKWP1281Lib_ESP32** (librăria clonată local pentru diagnostic KWP1281).

---

## 3. Plan Pas cu Pas: Integrare KWP1281 + VW TP2.0 + WebServer Wi-Fi (Skoda Superb 2)

### Pasul 1: Inițializarea Hardware-ului Dual (CAN + K-Line)
- Configurați UART2 pe pinii `RX=16`, `TX=17` la baudrate-ul specific KWP1281 (de obicei 9600 sau 10400 baud, conform `KLineKWP1281Lib_ESP32`).
- Configurați controllerul CAN intern al ESP32 pe pinii `TX=22`, `RX=21` la 500kbps (standard VW TP2.0).

### Pasul 2: Implementarea Task-urilor FreeRTOS (Multitasking pe ESP32)
Deoarece ESP32 are două nuclee, separați comunicația auto de serverul Web:
- **Core 0 (Comunicație Auto):**
  - Task dedicat pentru VW TP2.0 care se conectează la Engine Control Unit (ECU - adresa 01 sau 11) și Instruments (0x17) pentru a interoga grupurile live.
- **Core 1 (Aplicație & Wi-Fi):**
  - Rulare **Access Point (AP)** sau Stație Wi-Fi locală.
  - Server HTTP + WebSockets (`AsyncWebSocket`) pentru a trimite fluxul de date live în browser fără refresh.

### Pasul 3: Interfața HTML / WebSockets (Tab "Monitorizare Motor & Ulei")
- Tab dedicat în `index.html` cu interschimbare de module (0x01 Motor / 0x17 Ceasuri de bord).
- Grupurile monitorizate live:
  1. **Modul 0x01 (Engine):**
     - Grupul 001: Turație (RPM) și cantitate injectată (mg/str)
     - Grupul 003: Debitmetru aer (MAF cerut vs actual) și EGR (%)
     - Grupul 004: Unghi sincronizare ax came (Torsion Value °KW)
     - Grupul 007: Temperatura antigel (°C), temperatura motorină (°C), temperatura aer admisie (°C)
     - Grupul 011: Presiune turbină (cerută vs reală în mbar) și N75 (%)
     - Grupul 012: Tensiune baterie / încărcare alternator (V)
     - Grupul 013: Corecție injectoare (Cyl 1-4)
     - Grupul 067: Presiune diferențială DPF și Temp. DPF
     - Grupul 068: Umplere funingine (%) și Cenușă DPF (g)
  2. **Modul 0x17 (Instruments):**
     - Grupul 006: Nivelul uleiului (mm)
     - Grupul 050: Temperatura uleiului (°C)

### Pasul 4: Validare și Testare pe Skoda Superb 2 (2008, 2.0 TDI BMP)
- Conectați pinii CAN_H și CAN_L la pinii corespunzători din mufa OBD2 (Pin 6 și 14 sau CAN Comfort).
- Alimentare prin mufa OBD2 cu protectie adecvata (regulator 12V la 5V/3.3V).
- Verificare loguri seriale și accesare IP `192.168.4.1` de pe telefon/laptop.
