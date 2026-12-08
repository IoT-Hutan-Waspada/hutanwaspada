// HUTANWASPADA - Sensor Node 02 (STM32 Blue Pill STM32F103C8T6 + DHT22 + SX1278)
// Arduino IDE: install STM32 MCU based boards, LoRa by Sandeep Mistry,
// DHT sensor library by Adafruit, and Adafruit Unified Sensor.
// Paket kompatibel dengan firmware gateway: FG1,NODE-02,<seq>,<suhu>,<RH>

#include <SPI.h>
#include <LoRa.h>
#include <DHT.h>

#define NODE_ID       "NODE-02"
#define SEND_INTERVAL 10000UL

// Wiring default untuk STM32 Blue Pill (SPI1)
// SX1278: NSS=PA4, SCK=PA5, MISO=PA6, MOSI=PA7, RST=PB0, DIO0=PA1
// DHT22 DATA=PB1 (gunakan pull-up 4.7k-10k ke 3.3V bila modul tidak memilikinya)
#define DHT_PIN  PB1
#define DHT_TYPE DHT22
#define LORA_SS  PA4
#define LORA_RST PB0
#define LORA_DIO0 PA1

#define LORA_FREQ  433E6
#define LORA_SYNC  0xF3
#define LORA_SF    9
#define LORA_BW    125E3
#define LORA_TXPWR 17

DHT dht(DHT_PIN, DHT_TYPE);
uint32_t sequenceNumber = 0;
unsigned long lastSend = 0;

void setup() {
  Serial.begin(115200);
  delay(500);
  dht.begin();

  // STM32 Blue Pill menggunakan SPI1 default: PA5/PA6/PA7.
  SPI.begin();
  LoRa.setPins(LORA_SS, LORA_RST, LORA_DIO0);

  if (!LoRa.begin(LORA_FREQ)) {
    Serial.println("LoRa SX1278 gagal diinisialisasi. Periksa wiring dan suplai 3.3V.");
    while (true) delay(1000);
  }

  LoRa.setSyncWord(LORA_SYNC);
  LoRa.setSpreadingFactor(LORA_SF);
  LoRa.setSignalBandwidth(LORA_BW);
  LoRa.setCodingRate4(5);
  LoRa.setTxPower(LORA_TXPWR);
  LoRa.enableCrc();

  Serial.println("HutanWaspada NODE-02 STM32 siap.");
}

void loop() {
  if (millis() - lastSend < SEND_INTERVAL) return;
  lastSend = millis();

  float humidity = dht.readHumidity();
  float temperature = dht.readTemperature();
  if (isnan(humidity) || isnan(temperature)) {
    delay(1500);
    humidity = dht.readHumidity();
    temperature = dht.readTemperature();
  }
  if (isnan(humidity) || isnan(temperature)) {
    Serial.println("DHT22 gagal dibaca; paket tidak dikirim.");
    return;
  }

  char packet[80];
  snprintf(packet, sizeof(packet), "FG1,%s,%lu,%.1f,%.1f",
           NODE_ID, (unsigned long)sequenceNumber++, temperature, humidity);

  LoRa.beginPacket();
  LoRa.print(packet);
  int result = LoRa.endPacket();
  Serial.println(result == 1 ? packet : "Pengiriman LoRa gagal.");
}
