// FOREST GUARD - Sensor Node (ESP32 + DHT22 + LoRa SX1278)
// Library: "DHT sensor library" (Adafruit) + "Adafruit Unified Sensor", "LoRa" (Sandeep Mistry)
// Format paket (ASCII): FG1,<nodeId>,<seq>,<suhu>,<kelembapan>
#include <SPI.h>
#include <LoRa.h>
#include <DHT.h>

// ===== Konfigurasi per node: ubah NODE_ID untuk node kedua =====
#define NODE_ID        "NODE-01"      // "NODE-01" atau "NODE-02"
#define SEND_INTERVAL  10000UL        // ms
// ===== Pin (sesuaikan dengan wiring) =====
#define DHT_PIN   4
#define DHT_TYPE  DHT22
#define LORA_SCK  18
#define LORA_MISO 19
#define LORA_MOSI 23
#define LORA_SS   5
#define LORA_RST  14
#define LORA_DIO0 2
// ===== Parameter radio: HARUS sama dengan gateway =====
#define LORA_FREQ   433E6
#define LORA_SYNC   0xF3
#define LORA_SF     9
#define LORA_BW     125E3
#define LORA_TXPWR  17

DHT dht(DHT_PIN, DHT_TYPE);
uint32_t seq = 0;
unsigned long lastSend = 0;

void setup() {
  Serial.begin(115200);
  dht.begin();
  SPI.begin(LORA_SCK, LORA_MISO, LORA_MOSI, LORA_SS);
  LoRa.setPins(LORA_SS, LORA_RST, LORA_DIO0);
  if (!LoRa.begin(LORA_FREQ)) {
    Serial.println("LoRa gagal diinisialisasi, cek wiring SX1278");
    while (true) delay(1000);
  }
  LoRa.setSyncWord(LORA_SYNC);
  LoRa.setSpreadingFactor(LORA_SF);
  LoRa.setSignalBandwidth(LORA_BW);
  LoRa.setCodingRate4(5);
  LoRa.setTxPower(LORA_TXPWR);
  LoRa.enableCrc();
  Serial.println("Node siap: " NODE_ID);
}

void loop() {
  if (millis() - lastSend < SEND_INTERVAL) return;
  lastSend = millis();

  float h = dht.readHumidity();
  float t = dht.readTemperature();
  if (isnan(h) || isnan(t)) {            // jangan kirim data palsu saat sensor gagal
    delay(2000);
    h = dht.readHumidity();
    t = dht.readTemperature();
    if (isnan(h) || isnan(t)) {
      Serial.println("DHT22 gagal dibaca, paket dilewati");
      return;
    }
  }

  char buf[64];
  snprintf(buf, sizeof(buf), "FG1,%s,%lu,%.1f,%.1f", NODE_ID, (unsigned long)seq++, t, h);
  LoRa.beginPacket();
  LoRa.print(buf);
  LoRa.endPacket();
  Serial.println(buf);
}
