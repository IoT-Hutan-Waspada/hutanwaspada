
// =====================================================
// FOREST GUARD - LoRa Gateway
// ESP32 + SX1278 -> WiFi -> EMQX Cloud MQTT TLS
//
// Libraries:
// 1. LoRa - Sandeep Mistry
// 2. PubSubClient - Nick O'Leary
// 3. ArduinoJson
// =====================================================

#include <SPI.h>
#include <LoRa.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>

// =====================================================
// WIFI CONFIGURATION
// =====================================================

const char* WIFI_SSID = "GANTI_SSID";
const char* WIFI_PASS = "GANTI_PASSWORD";

// =====================================================
// EMQX CLOUD CONFIGURATION
// =====================================================

const char* MQTT_HOST =
    "f6c0d16f.ala.asia-southeast1.emqxsl.com";

const uint16_t MQTT_PORT = 8883;

const char* MQTT_USER = "GANTI_USERNAME_EMQX";
const char* MQTT_PASS = "GANTI_PASSWORD_EMQX";

// TLS enabled
#define USE_TLS true

// Untuk pengujian awal, koneksi menggunakan TLS
// tetapi belum memverifikasi sertifikat broker.
// Gunakan CA certificate untuk deployment sebenarnya.

// =====================================================
// LORA CONFIGURATION
// =====================================================

#define LORA_SCK  18
#define LORA_MISO 19
#define LORA_MOSI 23
#define LORA_SS   5
#define LORA_RST  14
#define LORA_DIO0 2

#define LORA_FREQ 433E6
#define LORA_SYNC 0xF3
#define LORA_SF   9
#define LORA_BW   125E3

// =====================================================
// MQTT CLIENT
// =====================================================

WiFiClient plainClient;
WiFiClientSecure secureClient;

PubSubClient mqtt;

// Reconnect interval
unsigned long lastMqttAttempt = 0;
const unsigned long MQTT_RECONNECT_INTERVAL = 5000;

// =====================================================
// WIFI CONNECTION
// =====================================================

void connectWifi() {

  if (WiFi.status() == WL_CONNECTED) {
    return;
  }

  Serial.println("Menghubungkan ke WiFi...");

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  unsigned long startTime = millis();

  while (WiFi.status() != WL_CONNECTED &&
         millis() - startTime < 15000) {

    delay(300);
    Serial.print(".");
  }

  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {

    Serial.println("WiFi berhasil terhubung!");
    Serial.print("IP Gateway: ");
    Serial.println(WiFi.localIP());

  } else {

    Serial.println("WiFi gagal terhubung!");
  }
}

// =====================================================
// MQTT CONNECTION
// =====================================================

void connectMqtt() {

  if (mqtt.connected() ||
      WiFi.status() != WL_CONNECTED) {
    return;
  }

  if (millis() - lastMqttAttempt <
      MQTT_RECONNECT_INTERVAL) {
    return;
  }

  lastMqttAttempt = millis();

  Serial.println("Menghubungkan ke EMQX Cloud...");

  String clientId =
      "fg-gateway-" +
      String((uint32_t)ESP.getEfuseMac(), HEX);

  bool connected = mqtt.connect(
      clientId.c_str(),
      MQTT_USER,
      MQTT_PASS
  );

  if (connected) {

    Serial.println("MQTT berhasil terhubung ke EMQX!");

  } else {

    Serial.print("MQTT gagal terhubung. State: ");
    Serial.println(mqtt.state());
  }
}

// =====================================================
// SETUP
// =====================================================

void setup() {

  Serial.begin(115200);

  // Initialize SPI for LoRa
  SPI.begin(
      LORA_SCK,
      LORA_MISO,
      LORA_MOSI,
      LORA_SS
  );

  LoRa.setPins(
      LORA_SS,
      LORA_RST,
      LORA_DIO0
  );

  if (!LoRa.begin(LORA_FREQ)) {

    Serial.println("LoRa gagal dimulai!");

    while (true) {
      delay(1000);
    }
  }

  LoRa.setSyncWord(LORA_SYNC);
  LoRa.setSpreadingFactor(LORA_SF);
  LoRa.setSignalBandwidth(LORA_BW);
  LoRa.setCodingRate4(5);
  LoRa.enableCrc();

  Serial.println("LoRa berhasil dimulai!");

  // Connect WiFi
  connectWifi();

  // Configure MQTT transport
  if (USE_TLS) {

    secureClient.setInsecure();

    mqtt.setClient(secureClient);

    Serial.println("MQTT menggunakan TLS");

  } else {

    mqtt.setClient(plainClient);

    Serial.println("MQTT tanpa TLS");
  }

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setKeepAlive(60);
  mqtt.setSocketTimeout(10);
  mqtt.setBufferSize(512);

  Serial.println("Gateway Forest Guard siap!");
}

// =====================================================
// MAIN LOOP
// =====================================================

void loop() {

  connectWifi();

  connectMqtt();

  mqtt.loop();

  // Receive LoRa packet
  int size = LoRa.parsePacket();

  if (!size) {
    return;
  }

  String msg;

  while (LoRa.available()) {
    msg += (char)LoRa.read();
  }

  int rssi = LoRa.packetRssi();
  float snr = LoRa.packetSnr();

  Serial.println("---------------------------");
  Serial.println("Data LoRa diterima:");
  Serial.println(msg);

  // Expected format:
  // FG1,<nodeId>,<seq>,<suhu>,<kelembapan>

  char buf[96];

  msg.toCharArray(buf, sizeof(buf));

  char* tok[5];
  int n = 0;

  for (
      char* p = strtok(buf, ",");
      p && n < 5;
      p = strtok(NULL, ",")
  ) {
    tok[n++] = p;
  }

  if (n != 5 ||
      strcmp(tok[0], "FG1") != 0) {

    Serial.println("Paket LoRa tidak valid!");
    return;
  }

  // Build JSON telemetry
  JsonDocument doc;

  doc["nodeId"] = tok[1];
  doc["seq"] = atol(tok[2]);
  doc["temperature"] = atof(tok[3]);
  doc["humidity"] = atof(tok[4]);
  doc["rssi"] = rssi;
  doc["snr"] = snr;
  doc["loraConnected"] = true;
  doc["timestamp"] = "";

  char output[256];

  serializeJson(doc, output, sizeof(output));

  // MQTT topic
  String topic =
      String("forest/nodes/") +
      tok[1] +
      "/telemetry";

  // Publish to EMQX
  if (mqtt.connected()) {

    bool success = mqtt.publish(
        topic.c_str(),
        output
    );

    Serial.printf(
        "%s -> %s (%s)\n",
        topic.c_str(),
        output,
        success ? "TERKIRIM" : "GAGAL"
    );

  } else {

    Serial.println(
        "MQTT belum terhubung. Data belum dikirim!"
    );
  }

  Serial.println("---------------------------");
}
