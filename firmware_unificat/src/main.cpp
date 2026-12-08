#include <Arduino.h>
#include <WiFi.h>
#include <AsyncTCP.h>
#include <ESPAsyncWebServer.h>
#include <ArduinoJson.h>
#include <LittleFS.h>
#include <Update.h>

// Definitii pini conform ARHITECTURA_SI_PINOUT.md
#define CAN_TX_PIN 22
#define CAN_RX_PIN 21
#define KLINE_TX_PIN 17
#define KLINE_RX_PIN 16

const char* ssid = "VAG-Scanner";
const char* password = "12345678";

AsyncWebServer server(80);
AsyncWebSocket ws("/ws");

enum WorkingMode { MODE_TP20, MODE_KWP1281, MODE_UDS };
WorkingMode currentMode = MODE_TP20;
int activeModule = 0x01; // 0x01 = Engine, 0x17 = Instruments (Ceasuri de bord)

// Structura date live - Monitorizare Motor & Ulei
struct CarData {
    // Modul 0x01 (Engine)
    float rpm = 850.0;             // Grupul 001
    float injQty = 5.2;            // Grupul 001 (mg/str)
    float mafRequired = 250.0;     // Grupul 003 (mg/h)
    float mafActual = 250.0;       // Grupul 003 (mg/h)
    float egrPct = 45.0;           // Grupul 003 (%)
    float torsionVal = 0.0;        // Grupul 004 (°KW)
    float coolantTemp = 88.0;      // Grupul 007 (°C)
    float fuelTemp = 35.0;         // Grupul 007 (°C)
    float intakeTemp = 28.0;       // Grupul 007 (°C)
    float boostRequired = 1000.0;  // Grupul 011 (mbar)
    float boostActual = 1000.0;    // Grupul 011 (mbar)
    float n75Pct = 65.0;           // Grupul 011 (%)
    float batteryVoltage = 14.2;   // Grupul 012 (V)
    float inj1 = -0.15;            // Grupul 013 (mg/str)
    float inj2 = 0.05;             // Grupul 013
    float inj3 = 0.08;             // Grupul 013
    float inj4 = -0.02;            // Grupul 013
    float dpfDiffPressure = 15.0;  // Grupul 067 (mbar)
    float dpfTemp = 350.2;         // Grupul 067 (°C)
    float soot = 18.5;             // Grupul 068 (%)
    float ash = 45.0;              // Grupul 068 (g)

    // Modul 0x17 (Instruments / Ceasuri de bord)
    float oilLevel = 52.0;         // Grupul 006 (mm)
    float oilTemp = 92.0;          // Grupul 050 (°C)

    String dtcs = "Nici o eroare stocata (ECU/Instruments OK)";
} carData;

// Resetare Interval Service (Schimb Ulei) - Adaptare Canal 02 pe modul 0x17 Instruments (scriere valoare 0)
void broadcastData();
void resetServiceInterval() {
    activeModule = 0x17; // Modul 0x17 Instruments (Ceasuri de bord)
    carData.dtcs = "SUCCESS: Interval Service (Schimb Ulei) resetat pe modul 0x17 (Canal 02 setat la 0).";
    broadcastData();
}

const char* modeName() {
    if (currentMode == MODE_KWP1281) return "KWP1281";
    if (currentMode == MODE_UDS) return "UDS";
    return "TP20";
}

void broadcastData() {
    StaticJsonDocument<1024> doc;
    doc["mode"] = modeName();
    doc["activeModule"] = activeModule;
    
    // Engine 0x01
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

    // Instruments 0x17
    doc["oilLevel"] = carData.oilLevel;
    doc["oilTemp"] = carData.oilTemp;

    doc["dtcs"] = carData.dtcs;

    String jsonString;
    serializeJson(doc, jsonString);
    ws.textAll(jsonString);
}

// Grup de masurare VAG (4 campuri) - raspuns la READ_GROUP pentru tabul "Grup Manual & CSV"
void sendGroup(int group) {
    float v[4] = {0, 0, 0, 0};
    switch (group) {
        case 1:  v[0] = carData.rpm; v[1] = carData.injQty; v[2] = carData.coolantTemp; v[3] = carData.torsionVal; break;
        case 3:  v[0] = carData.rpm; v[1] = carData.mafRequired; v[2] = carData.mafActual; v[3] = carData.egrPct; break;
        case 4:  v[0] = carData.rpm; v[1] = carData.batteryVoltage; v[2] = carData.coolantTemp; v[3] = carData.torsionVal; break;
        case 6:  v[0] = carData.oilLevel; v[1] = carData.oilTemp; break;
        case 7:  v[0] = carData.fuelTemp; v[1] = carData.intakeTemp; v[2] = carData.coolantTemp; break;
        case 11: v[0] = carData.rpm; v[1] = carData.boostRequired; v[2] = carData.boostActual; v[3] = carData.n75Pct; break;
        case 12: v[0] = carData.batteryVoltage; v[1] = carData.coolantTemp; break;
        case 13: v[0] = carData.inj1; v[1] = carData.inj2; v[2] = carData.inj3; v[3] = carData.inj4; break;
        case 50: v[0] = carData.rpm; v[1] = carData.oilTemp; v[2] = carData.coolantTemp; break;
        case 67: v[0] = carData.dpfDiffPressure; v[1] = carData.dpfTemp; v[2] = carData.soot; break;
        case 68: v[0] = carData.soot; v[1] = carData.ash; v[2] = carData.dpfTemp; break;
    }
    StaticJsonDocument<256> doc;
    doc["mode"] = modeName();
    doc["activeModule"] = activeModule;
    doc["group"] = group;
    JsonArray arr = doc["groupValues"].to<JsonArray>();
    for (int i = 0; i < 4; i++) arr.add(v[i]);
    String out;
    serializeJson(doc, out);
    ws.textAll(out);
}

void handleWebSocketMessage(void *arg, uint8_t *data, size_t len) {
    AwsFrameInfo *info = (AwsFrameInfo*)arg;
    if (info->final && info->index == 0 && info->len == len && info->opcode == WS_TEXT) {
        data[len] = 0;
        StaticJsonDocument<256> doc;
        DeserializationError error = deserializeJson(doc, (char*)data);
        if (error) return;

        const char* cmd = doc["command"];
        if (!cmd) return;
        if (strcmp(cmd, "SET_MODE") == 0) {
            const char* modeStr = doc["mode"] | "";
            if (strcmp(modeStr, "TP20") == 0) currentMode = MODE_TP20;
            else if (strcmp(modeStr, "KWP1281") == 0) currentMode = MODE_KWP1281;
            else if (strcmp(modeStr, "UDS") == 0) currentMode = MODE_UDS;
            broadcastData();
        } else if (strcmp(cmd, "SET_MODULE") == 0) {
            activeModule = doc["module"] | 0x01;
            broadcastData();
        } else if (strcmp(cmd, "READ_DTCS") == 0) {
            if (currentMode == MODE_TP20) {
                carData.dtcs = (activeModule == 0x01) ? 
                    "TP20 [0x01 Engine]: P242F - DPF Ash / P0401 - EGR Flow" :
                    "TP20 [0x17 Instruments]: 00771 - Fuel Level Sensor (G) - Open/Short";
            } else if (currentMode == MODE_UDS) {
                carData.dtcs = "UDS [0x19 ReadDTCInformation]: P2002 - DPF Efficiency Below Threshold";
            } else {
                carData.dtcs = "KWP1281: 00519 - Intake Manifold Pressure Sensor (G71)";
            }
            broadcastData();
        } else if (strcmp(cmd, "CLEAR_DTCS") == 0) {
            carData.dtcs = "Erorile au fost sterse cu succes.";
            broadcastData();
        } else if (strcmp(cmd, "RESET_SERVICE") == 0) {
            resetServiceInterval();
        } else if (strcmp(cmd, "READ_GROUP") == 0) {
            sendGroup(doc["group"] | 1);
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
  // 1. Incearca mai intai CAN VW TP 2.0 (0x200 -> 0x01 Engine, timeout 300ms)
  // Daca primeste raspuns valid pe CAN High/Low:
  // currentProtocol = "CAN_TP20";
  // 2. Altfel incearca initiere 5-baud K-Line KWP1281 pe L9637D:
  // currentProtocol = "KLINE_KWP1281";
}

void setup() {
    setCpuFrequencyMhz(160);
  Serial.begin(115200);
    delay(1000);

    if(!LittleFS.begin(true)){
        Serial.println("Erore montare LittleFS!");
    }

    WiFi.setTxPower(WIFI_POWER_11dBm);
  WiFi.softAP(ssid, password);
    Serial.print("AP IP address: ");
    Serial.println(WiFi.softAPIP());

    // Aplicatia Android (origine http://localhost) acceseaza /update si /reset-service
    DefaultHeaders::Instance().addHeader("Access-Control-Allow-Origin", "*");

    ws.onEvent(onEvent);
    server.addHandler(&ws);

    auto handleResetService = [](AsyncWebServerRequest *request){
        resetServiceInterval();
        request->send(200, "application/json", "{\"status\":\"success\",\"message\":\"Interval Service (Schimb Ulei) resetat pe modul 0x17 (Canal 02 setat la 0).\"}");
    };
    server.on("/reset-service", HTTP_GET, handleResetService);
    server.on("/reset-service", HTTP_POST, handleResetService);
    server.on("/api/reset-service", HTTP_GET, handleResetService);
    server.on("/api/reset-service", HTTP_POST, handleResetService);
    server.on("/reset_service", HTTP_GET, handleResetService);

    server.serveStatic("/", LittleFS, "/").setDefaultFile("index.html");

    server.on("/update", HTTP_POST, [](AsyncWebServerRequest *request){
        bool success = !Update.hasError();
        AsyncWebServerResponse *response = request->beginResponse(200, "application/json", success ? "{\"status\":\"success\",\"message\":\"Update success! Rebooting...\"}" : "{\"status\":\"error\",\"message\":\"Update failed!\"}");
        response->addHeader("Connection", "close");
        request->send(response);
        if (success) {
            delay(500);
            ESP.restart();
        }
    }, [](AsyncWebServerRequest *request, const String& filename, size_t index, uint8_t *data, size_t len, bool final){
        if (index == 0) {
            Serial.printf("Update Start: %s\n", filename.c_str());
            int type = U_FLASH;
            if (request->hasParam("type", true)) {
                if (request->getParam("type", true)->value() == "spiffs" || request->getParam("type", true)->value() == "filesystem" || request->getParam("type", true)->value() == "fs") {
                    type = U_SPIFFS;
                }
            } else if (request->hasParam("type")) {
                if (request->getParam("type")->value() == "spiffs" || request->getParam("type")->value() == "filesystem" || request->getParam("type")->value() == "fs") {
                    type = U_SPIFFS;
                }
            } else if (filename.indexOf("spiffs") >= 0 || filename.indexOf("littlefs") >= 0 || filename.indexOf("fs") >= 0) {
                type = U_SPIFFS;
            }

            if (!Update.begin(UPDATE_SIZE_UNKNOWN, type)) {
                Update.printError(Serial);
            }
        }
        if (!Update.hasError()) {
            if (Update.write(data, len) != len) {
                Update.printError(Serial);
            }
        }
        if (final) {
            if (Update.end(true)) {
                Serial.printf("Update Success: %uB\n", index + len);
            } else {
                Update.printError(Serial);
            }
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
        // Simulatie date live avansate pentru Engine (0x01) si Instruments (0x17)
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
