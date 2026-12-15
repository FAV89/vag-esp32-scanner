#include <Arduino.h>
#include <WiFi.h>
#include <AsyncTCP.h>
#include <ESPAsyncWebServer.h>
#include <ArduinoJson.h>
#include <LittleFS.h>
#include <Update.h>

// BLE Nordic UART
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

// Definitii pini conform ARHITECTURA_SI_PINOUT.md
#define CAN_TX_PIN 22
#define CAN_RX_PIN 21
#define KLINE_TX_PIN 17
#define KLINE_RX_PIN 16

const char* AP_SSID = "VAG-Scanner";
const char* AP_PASSWORD = "vag12345";
const char* OTA_TOKEN = "vag-ota-2026";

AsyncWebServer server(80);
AsyncWebSocket ws("/ws");

enum WorkingMode { MODE_TP20, MODE_KWP1281 };
WorkingMode currentMode = MODE_TP20;
int activeModule = 0x01; // 0x01 = Engine, 0x17 = Instruments
static bool otaRequestAuthorized = false;

bool isOtaAuthorized(AsyncWebServerRequest *request) {
    if (OTA_TOKEN[0] == '\0') return true;
    if (request->hasHeader("X-OTA-Token") && request->header("X-OTA-Token") == OTA_TOKEN) return true;
    if (request->hasParam("token", true) && request->getParam("token", true)->value() == OTA_TOKEN) return true;
    if (request->hasParam("token") && request->getParam("token")->value() == OTA_TOKEN) return true;
    return false;
}

// ============================================================================
// BLE Nordic UART (compatibil cu dashboard-ul HTML universal OBD2 BLE)
// ============================================================================
#define BLE_DEVICE_NAME "VAG-Scanner-ESP32"
#define SERVICE_UUID        "6e400001-b5a3-f393-e0a9-e50e24dcca9e" // Nordic UART
#define CHARACTERISTIC_UUID_RX "6e400002-b5a3-f393-e0a9-e50e24dcca9e" // write
#define CHARACTERISTIC_UUID_TX "6e400003-b5a3-f393-e0a9-e50e24dcca9e" // notify

BLEServer* bleServer = nullptr;
BLECharacteristic* bleTxChar = nullptr;
BLECharacteristic* bleRxChar = nullptr;
bool bleClientConnected = false;
bool elmEcho = true;
bool elmSpaces = true;
bool elmHeaders = false;

// Buffer pentru comenzi ELM327 primite prin BLE
String bleCmdBuffer = "";

// ============================================================================
// Structura date live - Monitorizare Motor & Ulei
// ============================================================================
struct CarData {
    float rpm = 850.0;
    float injQty = 5.2;
    float mafRequired = 250.0;
    float mafActual = 250.0;
    float egrPct = 45.0;
    float torsionVal = 0.0;
    float coolantTemp = 88.0;
    float fuelTemp = 35.0;
    float intakeTemp = 28.0;
    float boostRequired = 1000.0;
    float boostActual = 1000.0;
    float n75Pct = 65.0;
    float batteryVoltage = 14.2;
    float inj1 = -0.15;
    float inj2 = 0.05;
    float inj3 = 0.08;
    float inj4 = -0.02;
    float dpfDiffPressure = 15.0;
    float dpfTemp = 350.2;
    float soot = 18.5;
    float ash = 45.0;
    float oilLevel = 52.0;
    float oilTemp = 92.0;
    String dtcs = "Nici o eroare stocata (ECU/Instruments OK)";
    String readiness = "EGR gata | DPF gata | O2 gata | Catalyst negat";
    String freezeFrame = "RPM 1850 | Apa 88C | Viteza 62 km/h | Sarcina 45%";
} carData;

void broadcastData();

// ============================================================================
// FUNCȚII AJUTĂTOARE PENTRU RĂSPUNSURI ELM327
// ============================================================================
String hexByte(uint8_t b) {
    char buf[3];
    sprintf(buf, "%02X", b);
    return String(buf);
}

String hexWord(uint16_t w) {
    char buf[5];
    sprintf(buf, "%04X", w);
    return String(buf);
}

// Trimite un răspuns BLE terminat cu '>' (cum așteaptă dashboard-ul)
void bleSendResponse(const String& resp) {
    if (!bleClientConnected || bleTxChar == nullptr) return;
    String out = resp + "\r>";
    bleTxChar->setValue(out.c_str());
    bleTxChar->notify();
    Serial.print("[BLE TX] ");
    Serial.println(out);
}

// ============================================================================
// PARSER COMENZI ELM327
// ============================================================================
void handleElmCommand(String cmd) {
    cmd.trim();
    cmd.toUpperCase();
    if (cmd.length() == 0) return;

    Serial.print("[BLE RX] ");
    Serial.println(cmd);

    // Comenzi AT (administrative)
    if (cmd.startsWith("AT")) {
        if (cmd == "ATZ") {
            elmEcho = true;
            elmSpaces = true;
            elmHeaders = false;
            bleSendResponse("ELM327 v1.5");
        } else if (cmd == "ATE0") {
            elmEcho = false;
            bleSendResponse("OK");
        } else if (cmd == "ATE1") {
            elmEcho = true;
            bleSendResponse("OK");
        } else if (cmd == "ATL0") {
            bleSendResponse("OK");
        } else if (cmd == "ATS0") {
            elmSpaces = false;
            bleSendResponse("OK");
        } else if (cmd == "ATS1") {
            elmSpaces = true;
            bleSendResponse("OK");
        } else if (cmd == "ATH0") {
            elmHeaders = false;
            bleSendResponse("OK");
        } else if (cmd == "ATH1") {
            elmHeaders = true;
            bleSendResponse("OK");
        } else if (cmd == "ATSP0" || cmd == "ATSP1" || cmd == "ATSP2" || cmd == "ATSP3" ||
                   cmd == "ATSP4" || cmd == "ATSP5" || cmd == "ATSP6" || cmd == "ATSP7" ||
                   cmd == "ATSP8" || cmd == "ATSP9" || cmd == "ATSPA" || cmd == "ATSPB" || cmd == "ATSPC") {
            bleSendResponse("OK");
        } else if (cmd == "ATRV") {
            // Tensiune baterie: ex. "14.2V"
            char buf[16];
            dtostrf(carData.batteryVoltage, 4, 1, buf);
            bleSendResponse(String(buf) + "V");
        } else if (cmd == "ATDP") {
            bleSendResponse("AUTO, ISO 15765-4 (CAN 11/500)");
        } else if (cmd == "ATDPN") {
            bleSendResponse("A6");
        } else if (cmd == "ATST32" || cmd.startsWith("ATST")) {
            bleSendResponse("OK");
        } else if (cmd == "ATI") {
            bleSendResponse("ELM327 v1.5 (ESP32 Simulator)");
        } else {
            bleSendResponse("OK");
        }
        return;
    }

    // Comenzi OBD2 Mode 01
    if (cmd.length() >= 4 && cmd.startsWith("01")) {
        String pid = cmd.substring(2, 4);
        String resp = "";

        if (pid == "0C") {
            // RPM: ((A*256)+B)/4
            uint16_t raw = (uint16_t)(carData.rpm * 4);
            uint8_t A = raw >> 8;
            uint8_t B = raw & 0xFF;
            resp = "410C" + hexByte(A) + hexByte(B);
        } else if (pid == "05") {
            // Coolant: A - 40
            uint8_t A = (uint8_t)(carData.coolantTemp + 40);
            resp = "4105" + hexByte(A);
        } else if (pid == "0B") {
            // MAP absolut (kPa) = boost relativ + 101.3
            uint8_t A = (uint8_t)(carData.boostActual / 10.0 + 101.3);
            resp = "410B" + hexByte(A);
        } else if (pid == "0D") {
            // Viteză: presupunem 0 (simulator staționar)
            resp = "410D00";
        } else if (pid == "10") {
            // MAF: ((A*256)+B)/100 g/s
            uint16_t raw = (uint16_t)(carData.mafActual * 100);
            uint8_t A = raw >> 8;
            uint8_t B = raw & 0xFF;
            resp = "4110" + hexByte(A) + hexByte(B);
        } else if (pid == "04") {
            // Load: A*100/255
            uint8_t A = (uint8_t)(carData.injQty * 255 / 100);
            resp = "4104" + hexByte(A);
        } else if (pid == "0F") {
            // Intake temp: A - 40
            uint8_t A = (uint8_t)(carData.intakeTemp + 40);
            resp = "410F" + hexByte(A);
        } else if (pid == "5C") {
            // Oil temp: A - 40
            uint8_t A = (uint8_t)(carData.oilTemp + 40);
            resp = "415C" + hexByte(A);
        } else if (pid == "00") {
            // PIDs suportate 01-20
            resp = "4100BE3FA813";
        } else if (pid == "20") {
            // PIDs suportate 21-40
            resp = "4120801A8001";
        } else if (pid == "40") {
            // PIDs suportate 41-60
            resp = "4140FE000000";
        } else {
            resp = "NO DATA";
        }

        // Formatare cu/fără spații conform ATS0/ATS1
        if (!elmSpaces && resp != "NO DATA") {
            bleSendResponse(resp);
        } else if (elmSpaces && resp != "NO DATA") {
            // Adaugă spații între octeți: "41 0C 0D 20"
            String spaced = "";
            for (size_t i = 0; i < resp.length(); i += 2) {
                if (i > 0) spaced += " ";
                spaced += resp.substring(i, i + 2);
            }
            bleSendResponse(spaced);
        } else {
            bleSendResponse(resp);
        }
        return;
    }

    // Comenzi OBD2 Mode 03 (DTC)
    if (cmd == "03") {
        bleSendResponse("4300");
        return;
    }
    if (cmd == "04") {
        bleSendResponse("44");
        return;
    }

    // Comandă necunoscută
    bleSendResponse("?");
}

// ============================================================================
// CALLBACKS BLE
// ============================================================================
class BleServerCallbacks : public BLEServerCallbacks {
    void onConnect(BLEServer* s) override {
        bleClientConnected = true;
        Serial.println("[BLE] Client conectat");
    }
    void onDisconnect(BLEServer* s) override {
        bleClientConnected = false;
        Serial.println("[BLE] Client deconectat");
        // Reclame pentru următoarea conexiune
        BLEDevice::startAdvertising();
    }
};

class BleRxCallbacks : public BLECharacteristicCallbacks {
    void onWrite(BLECharacteristic* c) override {
        String value = c->getValue().c_str();
        for (size_t i = 0; i < value.length(); i++) {
            char ch = value[i];
            if (ch == '\r' || ch == '\n') {
                if (bleCmdBuffer.length() > 0) {
                    handleElmCommand(bleCmdBuffer);
                    bleCmdBuffer = "";
                }
            } else {
                bleCmdBuffer += ch;
            }
        }
    }
};

void initBLE() {
    BLEDevice::init(BLE_DEVICE_NAME);
    bleServer = BLEDevice::createServer();
    bleServer->setCallbacks(new BleServerCallbacks());

    BLEService* service = bleServer->createService(SERVICE_UUID);

    bleTxChar = service->createCharacteristic(
        CHARACTERISTIC_UUID_TX,
        BLECharacteristic::PROPERTY_NOTIFY
    );
    bleTxChar->addDescriptor(new BLE2902());

    bleRxChar = service->createCharacteristic(
        CHARACTERISTIC_UUID_RX,
        BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR
    );
    bleRxChar->setCallbacks(new BleRxCallbacks());

    service->start();

    BLEAdvertising* adv = BLEDevice::getAdvertising();
    adv->addServiceUUID(SERVICE_UUID);
    adv->setScanResponse(true);
    adv->setMinPreferred(0x06);
    adv->setMinPreferred(0x12);
    BLEDevice::startAdvertising();

    Serial.println("[BLE] Advertising pornit ca " BLE_DEVICE_NAME);
}

// ============================================================================
// RESETARE SERVICE / WEBSOCKET (neschimbat)
// ============================================================================
void resetServiceInterval() {
    activeModule = 0x17;
    carData.dtcs = "SUCCESS: Interval Service (Schimb Ulei) resetat pe modul 0x17 (Canal 02 setat la 0).";
    broadcastData();
}

void broadcastData() {
    JsonDocument doc;
    doc["mode"] = (currentMode == MODE_TP20) ? "TP20" : "KWP1281";
    doc["activeModule"] = activeModule;

    doc["rpm"] = carData.rpm;
    doc["injQty"] = carData.injQty;
    doc["mafReq"] = carData.mafRequired;
    doc["mafAct"] = carData.mafActual;
    doc["egr"] = carData.egrPct;
    doc["torsion"] = carData.torsionVal;
    doc["coolantTemp"] = carData.coolantTemp;
    doc["fuelTemp"] = carData.fuelTemp;
    doc["intakeTemp"] = carData.intakeTemp;
    doc["boostReq"] = carData.boostRequired;
    doc["boostAct"] = carData.boostActual;
    doc["n75"] = carData.n75Pct;
    doc["battery"] = carData.batteryVoltage;
    doc["inj1"] = carData.inj1;
    doc["inj2"] = carData.inj2;
    doc["inj3"] = carData.inj3;
    doc["inj4"] = carData.inj4;
    doc["dpfDiffPress"] = carData.dpfDiffPressure;
    doc["dpfTemp"] = carData.dpfTemp;
    doc["soot"] = carData.soot;
    doc["ash"] = carData.ash;
    doc["oilLevel"] = carData.oilLevel;
    doc["oilTemp"] = carData.oilTemp;
    doc["dtcs"] = carData.dtcs;
    doc["readiness"] = carData.readiness;
    doc["freezeFrame"] = carData.freezeFrame;

    String jsonString;
    serializeJson(doc, jsonString);
    ws.textAll(jsonString);
}

void handleWebSocketMessage(void *arg, uint8_t *data, size_t len) {
    AwsFrameInfo *info = (AwsFrameInfo*)arg;
    if (info->final && info->index == 0 && info->len == len && info->opcode == WS_TEXT) {
        if (len >= 512) return;
        char buf[512];
        memcpy(buf, data, len);
        buf[len] = '\0';

        JsonDocument doc;
        DeserializationError error = deserializeJson(doc, buf);
        if (error) return;

        const char* cmd = doc["command"] | "";
        if (cmd[0] == '\0') return;

        if (strcmp(cmd, "SET_MODE") == 0) {
            const char* modeStr = doc["mode"] | "";
            if (strcmp(modeStr, "TP20") == 0) currentMode = MODE_TP20;
            else if (strcmp(modeStr, "KWP1281") == 0) currentMode = MODE_KWP1281;
            broadcastData();
        } else if (strcmp(cmd, "SET_MODULE") == 0) {
            activeModule = doc["module"] | 0x01;
            broadcastData();
        } else if (strcmp(cmd, "READ_DTCS") == 0) {
            if (currentMode == MODE_TP20) {
                carData.dtcs = (activeModule == 0x01) ?
                    "TP20 [0x01 Engine]: P242F - DPF Ash / P0401 - EGR Flow" :
                    "TP20 [0x17 Instruments]: 00771 - Fuel Level Sensor (G) - Open/Short";
            } else {
                carData.dtcs = "KWP1281: 00519 - Intake Manifold Pressure Sensor (G71)";
            }
            char ff[192];
            snprintf(ff, sizeof(ff), "RPM %d | Apa %.0fC | Viteza 62 km/h | Sarcina 45%%",
                     (int)carData.rpm, carData.coolantTemp);
            carData.freezeFrame = ff;
            carData.readiness = "EGR gata | DPF gata | O2 gata | Catalyst negat";
            broadcastData();
        } else if (strcmp(cmd, "CLEAR_DTCS") == 0) {
            carData.dtcs = "Erorile au fost sterse cu succes.";
            broadcastData();
        } else if (strcmp(cmd, "RESET_SERVICE") == 0) {
            resetServiceInterval();
        }
    }
}

void onEvent(AsyncWebSocket *server, AsyncWebSocketClient *client, AwsEventType type, void *arg, uint8_t *data, size_t len) {
    if (type == WS_EVT_CONNECT) {
        broadcastData();
    } else if (type == WS_EVT_DATA) {
        handleWebSocketMessage(arg, data, len);
    }
}

String currentProtocol = "AUTO";

void autoDetectProtocol() {
  // TODO: Implementare reală CAN/K-Line când ai hardware-ul
}

void setup() {
    setCpuFrequencyMhz(160);
    Serial.begin(115200);
    delay(1000);

    if (!LittleFS.begin(true)) {
        Serial.println("Eroare montare LittleFS!");
    }

    // WiFi AP pentru dashboard-ul web + OTA
    WiFi.setTxPower(WIFI_POWER_11dBm);
    WiFi.softAP(AP_SSID, AP_PASSWORD);
    Serial.print("AP IP address: ");
    Serial.println(WiFi.softAPIP());

    // BLE OBD2 universal
    initBLE();

    // WebSocket
    ws.onEvent(onEvent);
    server.addHandler(&ws);

    auto handleResetService = [](AsyncWebServerRequest *request){
        resetServiceInterval();
        request->send(200, "application/json", "{\"status\":\"success\",\"message\":\"Interval Service resetat.\"}");
    };
    server.on("/reset-service", HTTP_GET, handleResetService);
    server.on("/reset-service", HTTP_POST, handleResetService);
    server.on("/api/reset-service", HTTP_GET, handleResetService);
    server.on("/api/reset-service", HTTP_POST, handleResetService);
    server.on("/reset_service", HTTP_GET, handleResetService);

    server.serveStatic("/", LittleFS, "/").setDefaultFile("index.html");

    server.on("/update", HTTP_POST, [](AsyncWebServerRequest *request){
        if (!otaRequestAuthorized || !isOtaAuthorized(request)) {
            AsyncWebServerResponse *response = request->beginResponse(401, "application/json",
                "{\"status\":\"error\",\"message\":\"Token OTA invalid.\"}");
            response->addHeader("Connection", "close");
            request->send(response);
            return;
        }
        bool success = !Update.hasError();
        AsyncWebServerResponse *response = request->beginResponse(success ? 200 : 500, "application/json",
            success ? "{\"status\":\"success\",\"message\":\"Update success! Rebooting...\"}"
                    : "{\"status\":\"error\",\"message\":\"Update failed!\"}");
        response->addHeader("Connection", "close");
        request->send(response);
        if (success) {
            delay(500);
            ESP.restart();
        }
    }, [](AsyncWebServerRequest *request, const String& filename, size_t index, uint8_t *data, size_t len, bool final){
        if (index == 0) {
            otaRequestAuthorized = isOtaAuthorized(request);
            if (!otaRequestAuthorized) {
                Serial.println("OTA refuzat: token invalid.");
                return;
            }
            Serial.printf("Update Start: %s\n", filename.c_str());
            int type = U_FLASH;
            if (request->hasParam("type", true)) {
                String t = request->getParam("type", true)->value();
                if (t == "spiffs" || t == "filesystem" || t == "fs") type = U_SPIFFS;
            } else if (filename.indexOf("spiffs") >= 0 || filename.indexOf("littlefs") >= 0) {
                type = U_SPIFFS;
            }
            if (!Update.begin(UPDATE_SIZE_UNKNOWN, type)) {
                Update.printError(Serial);
            }
        }
        if (!otaRequestAuthorized) return;
        if (!Update.hasError()) {
            if (Update.write(data, len) != len) Update.printError(Serial);
        }
        if (final) {
            if (Update.end(true)) Serial.printf("Update Success: %uB\n", index + len);
            else Update.printError(Serial);
        }
    });

    autoDetectProtocol();
    server.begin();
    Serial.println("WebServer pornit.");
}

void loop() {
    static unsigned long lastUpdate = 0;
    if (millis() - lastUpdate > 2000) {
        lastUpdate = millis();

        // Simulare date live avansate
        if (currentMode == MODE_TP20) {
            carData.rpm = 850.0 + random(-20, 25);
            carData.injQty = 4.8 + (random(0, 10) / 10.0);
            carData.mafActual = carData.mafRequired + random(-10, 10);
            carData.coolantTemp = 87.5 + (random(0, 15) / 10.0);
            carData.boostActual = carData.boostRequired + random(-30, 30);
            carData.batteryVoltage = 14.1 + (random(0, 3) / 10.0);
            carData.soot += 0.05;
            if (carData.soot > 100) carData.soot = 10.0;
            carData.dpfTemp = 340.0 + random(0, 40);
            carData.oilTemp = 90.0 + (random(0, 20) / 10.0);
            carData.oilLevel = 51.0 + (random(0, 5) / 10.0);
        } else {
            carData.coolantTemp = 85.0 + (random(0, 5));
            carData.oilTemp = 88.0;
        }
        broadcastData();
    }
    ws.cleanupClients();
}
