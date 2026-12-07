// FOREST GUARD - LoRa Gateway (ESP32 + SX1278 -> WiFi -> MQTT)
// Library: "LoRa" (Sandeep Mistry), "PubSubClient" (Nick O'Leary), "ArduinoJson"
#include <SPI.h>
#include <LoRa.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>

const char* WIFI_SSID = "GANTI_SSID";
const char* WIFI_PASS = "GANTI_PASSWORD";
const char* MQTT_HOST = "192.168.1.10";   // alamat broker (broker publik: mis. xxxx.emqxsl.com)
const uint16_t MQTT_PORT = 1883;          // TLS: 8883
#define USE_TLS false                     // true untuk broker publik (port 8883)
// Tempel sertifikat CA broker (PEM) agar server diverifikasi. Kosong = TIDAK diverifikasi (hanya untuk uji).
const char* BROKER_CA = "";
const char* MQTT_USER = "";               // isi jika broker memakai autentikasi
const char* MQTT_PASS = "";

#define LORA_SCK  18
#define LORA_MISO 19
#define LORA_MOSI 23
#define LORA_SS   5
#define LORA_RST  14
#define LORA_DIO0 2
#define LORA_FREQ 433E6   // HARUS sama dengan node
#define LORA_SYNC 0xF3
#define LORA_SF   9
#define LORA_BW   125E3

WiFiClient plainClient;
WiFiClientSecure secureClient;
PubSubClient mqtt;

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long s = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - s < 15000) delay(300);
}
void connectMqtt() {
  if (mqtt.connected() || WiFi.status() != WL_CONNECTED) return;
  String cid = "fg-gateway-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  mqtt.connect(cid.c_str(), MQTT_USER, MQTT_PASS);
}

void setup() {
  Serial.begin(115200);
  SPI.begin(LORA_SCK, LORA_MISO, LORA_MOSI, LORA_SS);
  LoRa.setPins(LORA_SS, LORA_RST, LORA_DIO0);
  if (!LoRa.begin(LORA_FREQ)) { Serial.println("LoRa gagal"); while (true) delay(1000); }
  LoRa.setSyncWord(LORA_SYNC);
  LoRa.setSpreadingFactor(LORA_SF);
  LoRa.setSignalBandwidth(LORA_BW);
  LoRa.setCodingRate4(5);
  LoRa.enableCrc();
  connectWifi();
  if (USE_TLS) {
    configTime(0, 0, "pool.ntp.org");       // waktu valid dibutuhkan untuk verifikasi sertifikat
    if (strlen(BROKER_CA) > 0) secureClient.setCACert(BROKER_CA);
    else secureClient.setInsecure();
    mqtt.setClient(secureClient);
  } else {
    mqtt.setClient(plainClient);
  }
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
}

void loop() {
  connectWifi();
  connectMqtt();
  mqtt.loop();

  int size = LoRa.parsePacket();
  if (!size) return;
  String msg;
  while (LoRa.available()) msg += (char)LoRa.read();
  int rssi = LoRa.packetRssi();
  float snr = LoRa.packetSnr();

  // FG1,<nodeId>,<seq>,<suhu>,<kelembapan>
  char buf[96];
  msg.toCharArray(buf, sizeof(buf));
  char* tok[5]; int n = 0;
  for (char* p = strtok(buf, ","); p && n < 5; p = strtok(NULL, ",")) tok[n++] = p;
  if (n != 5 || strcmp(tok[0], "FG1") != 0) { Serial.println("Paket diabaikan: " + msg); return; }

  JsonDocument doc;
  doc["nodeId"] = tok[1];
  doc["seq"] = atol(tok[2]);
  doc["temperature"] = atof(tok[3]);
  doc["humidity"] = atof(tok[4]);
  doc["rssi"] = rssi;
  doc["snr"] = snr;
  doc["loraConnected"] = true;
  // Catatan: gateway TIDAK menentukan hotspot. Klasifikasi dilakukan model ML di backend.
  char out[256];
  serializeJson(doc, out);
  String topic = String("forest/nodes/") + tok[1] + "/telemetry";
  bool ok = mqtt.publish(topic.c_str(), out);
  Serial.printf("%s -> %s (%s)\n", topic.c_str(), out, ok ? "terkirim" : "GAGAL");
}
