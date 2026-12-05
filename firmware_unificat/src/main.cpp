#include <Arduino.h>
#include <WiFi.h>
#include <AsyncTCP.h>
#include <ESPAsyncWebServer.h>
#include <ArduinoJson.h>
#include <LittleFS.h>

// Definitii pini conform ARHITECTURA_SI_PINOUT.md
#define CAN_TX_PIN 22
#define CAN_RX_PIN 21
#define KLINE_TX_PIN 17
#define KLINE_RX_PIN 16

const char* ssid = "VAG-Scanner";
const char* password = "12345678";

AsyncWebServer server(80);
AsyncWebSocket ws("/ws");

enum WorkingMode { MODE_TP20, MODE_KWP1281 };
WorkingMode currentMode = MODE_TP20;

// Structura date live
struct CarData {
    float soot = 18.5;
    float ash = 45.0;
    float temp = 350.2;
    float inj1 = -0.15;
    String dtcs = "Nici o eroare stocata (ECU OK)";
} carData;

void broadcastData() {
    StaticJsonDocument<512> doc;
    doc["mode"] = (currentMode == MODE_TP20) ? "TP20" : "KWP1281";
    doc["soot"] = carData.soot;
    doc["ash"] = carData.ash;
    doc["temp"] = carData.temp;
    doc["inj1"] = carData.inj1;
    doc["dtcs"] = carData.dtcs;

    String jsonString;
    serializeJson(doc, jsonString);
    ws.textAll(jsonString);
}

void handleWebSocketMessage(void *arg, uint8_t *data, size_t len) {
    AwsFrameInfo *info = (AwsFrameInfo*)arg;
    if (info->final && info->index == 0 && info->len == len && info->opcode == WS_TEXT) {
        data[len] = 0;
        StaticJsonDocument<256> doc;
        DeserializationError error = deserializeJson(doc, (char*)data);
        if (error) return;

        const char* cmd = doc["command"];
        if (strcmp(cmd, "SET_MODE") == 0) {
            const char* modeStr = doc["mode"];
            if (strcmp(modeStr, "TP20") == 0) currentMode = MODE_TP20;
            else if (strcmp(modeStr, "KWP1281") == 0) currentMode = MODE_KWP1281;
            broadcastData();
        } else if (strcmp(cmd, "READ_DTCS") == 0) {
            if (currentMode == MODE_TP20) {
                carData.dtcs = "TP20: P242F - DPF Ash Accumulation / P0401 - EGR Flow";
            } else {
                carData.dtcs = "KWP1281: 00519 - Intake Manifold Pressure Sensor (G71)";
            }
            broadcastData();
        } else if (strcmp(cmd, "CLEAR_DTCS") == 0) {
            carData.dtcs = "Erorile au fost sterse cu succes.";
            broadcastData();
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

void setup() {
    Serial.begin(115200);
    delay(1000);

    if(!LittleFS.begin(true)){
        Serial.println("Erore montare LittleFS!");
    }

    // Pornire AP Wi-Fi
    WiFi.softAP(ssid, password);
    Serial.print("AP IP address: ");
    Serial.println(WiFi.softAPIP());

    ws.onEvent(onEvent);
    server.addHandler(&ws);

    server.serveStatic("/", LittleFS, "/").setDefaultFile("index.html");

    server.begin();
    Serial.println("WebServer pornit.");
}

void loop() {
    static unsigned long lastUpdate = 0;
    if (millis() - lastUpdate > 2000) {
        lastUpdate = millis();
        // Simulare sau citire reala CAN / K-Line
        if (currentMode == MODE_TP20) {
            carData.soot += 0.1;
            if (carData.soot > 100) carData.soot = 10.0;
            carData.temp = 320.0 + (random(0, 50));
        } else {
            carData.temp = 85.0 + (random(0, 5));
        }
        broadcastData();
    }
    ws.cleanupClients();
}
