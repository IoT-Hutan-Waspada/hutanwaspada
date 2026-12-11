/*
 * ============================================================================
 *  RIMBAWASPADA - Gateway Node 3
 *  ESP32 + RFM95W 922 MHz  <->  WiFi  <->  EMQX Cloud (MQTT TLS 8883)
 *  Pasangan rimbawaspada_node2_stm32.ino (protokol LoRa v2)
 * ============================================================================
 *  Library: LoRa (Sandeep Mistry), PubSubClient (Nick O'Leary), ArduinoJson v7,
 *           Adafruit GFX + Adafruit ILI9341
 *  Kredensial ada di secrets.h (tab terpisah, jangan di-commit).
 *
 *  ------------------------- WIRING TFT ILI9341 (SPI) -------------------------
 *  Satu bus SPI dengan RFM95W, CS berbeda:
 *   TFT VCC -> 3V3   GND -> GND   LED -> 3V3 (backlight)
 *   TFT SCK -> GPIO18  MOSI(SDI) -> GPIO23  MISO(SDO) -> GPIO19
 *   TFT CS  -> GPIO13  DC -> GPIO4  RESET -> GPIO27
 *  (GPIO 5/14/2 sudah dipakai RFM95W: NSS/RESET/DIO0)
 *
 *  ------------------------------ TOPIK MQTT ---------------------------------
 *  PUBLISH
 *   forest/nodes/NODE-02/telemetry  telemetri rutin (kompatibel backend repo)
 *   forest/nodes/NODE-02/alert      perubahan state kebakaran + arahan petugas
 *   forest/nodes/NODE-02/cmd/ack    hasil perintah: delivered / failed
 *   forest/gateway/NODE-03/status   online/offline (retained, LWT)
 *  SUBSCRIBE
 *   forest/nodes/+/cmd              payload: {"cmd":"fire"} atau teks "fire"
 *                                   cmd: fire | clear | reset | water_empty | water_ok
 *
 *  Perintah juga bisa diketik di Serial Monitor: fire | clear | reset [id]
 *  Jika MQTT putus, pesan uplink disimpan sementara (antrean 20 pesan) dan
 *  dikirim ulang saat koneksi pulih.
 * ============================================================================
 */

#include <SPI.h>
#include <LoRa.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <time.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ILI9341.h>
#include "secrets.h"

// ------------------------------- Konfigurasi --------------------------------
#define NODE_ID        3
#define DEFAULT_TARGET 2
#define DEFAULT_TTL    3

#define LORA_SCK       18
#define LORA_MISO      19
#define LORA_MOSI      23
#define LORA_SS        5
#define LORA_RST       14
#define LORA_DIO0      2

#define TFT_CS         13
#define TFT_DC         4
#define TFT_RST        27

#define LORA_FREQ      922000000L
#define LORA_SF        9
#define LORA_BW        125000L
#define LORA_CR        5
#define LORA_SYNCWORD  0x2A
#define LORA_TXPOWER   17

// Protokol v2 (harus sama dengan STM32)
#define PKT_TELEM      0x01
#define PKT_ALERT      0x02
#define PKT_ACK        0x03
#define PKT_CMD        0x10
#define CMD_SIM_FIRE   0x01
#define CMD_CLEAR      0x02
#define CMD_RESET      0x03
#define CMD_WATER_EMPTY 0x04
#define CMD_WATER_OK   0x05
#define HDR_LEN        9
#define SENSOR_INVALID 0x7FFF

const char *ST_NAME[] = { "NORMAL", "INDIKASI", "TERKONFIRMASI", "PEMADAMAN", "PEMULIHAN" };

// Arahan untuk petugas/pihak berwenang per state (tampil di dashboard)
const char *ARAHAN[] = {
  "Kondisi normal. Lanjutkan pemantauan rutin.",
  "Indikasi api terdeteksi. Lakukan verifikasi lapangan dan siagakan regu patroli/Manggala Agni.",
  "Kebakaran terkonfirmasi. Segera laporkan ke BPBD dan Manggala Agni/Damkar setempat.",
  "Mitigasi awal aktif (sprinkler). Tetap kerahkan petugas pemadam; sistem bukan pengganti petugas.",
  "Api tidak lagi terdeteksi. Sprinkler pendinginan; lakukan pemeriksaan pascakejadian."
};

const uint32_t CMD_ACK_TIMEOUT = 3000;
const uint8_t  CMD_RETRY       = 3;

// ------------------------------- MQTT ---------------------------------------
WiFiClientSecure tlsClient;
PubSubClient mqtt(tlsClient);
char gwStatusTopic[48];
uint32_t lastWifiTry = 0, lastMqttTry = 0;

// Antrean uplink saat MQTT putus
#define QUEUE_SIZE 20
struct QMsg { String topic, payload; };
QMsg outQ[QUEUE_SIZE];
uint8_t qHead = 0, qCount = 0;

void publishOrQueue(const String &topic, const String &payload) {
  if (mqtt.connected() && mqtt.publish(topic.c_str(), payload.c_str())) return;
  uint8_t idx = (qHead + qCount) % QUEUE_SIZE;
  if (qCount == QUEUE_SIZE) { qHead = (qHead + 1) % QUEUE_SIZE; qCount--; }  // buang tertua
  outQ[idx] = { topic, payload };
  qCount++;
  Serial.printf("[MQTT] offline, antre (%u pesan)\n", qCount);
}

void flushQueue() {
  while (qCount && mqtt.connected()) {
    QMsg &m = outQ[qHead];
    if (!mqtt.publish(m.topic.c_str(), m.payload.c_str())) break;
    qHead = (qHead + 1) % QUEUE_SIZE;
    qCount--;
  }
}

String nodeName(uint8_t id) {
  char s[10]; snprintf(s, sizeof(s), "NODE-%02u", id); return String(s);
}

String isoTime() {
  time_t now = time(nullptr);
  if (now < 1700000000) return "";                 // NTP belum sinkron
  char buf[25]; struct tm t; gmtime_r(&now, &t);
  strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &t);
  return String(buf);
}

// ============================================================================
//  TAMPILAN TFT ILI9341 320x240 (landscape)
// ============================================================================
Adafruit_ILI9341 tft(TFT_CS, TFT_DC, TFT_RST);

#define C_BG      ILI9341_BLACK
#define C_PANEL   0x18E3          // abu gelap
#define C_LABEL   ILI9341_LIGHTGREY
#define C_TEXT    ILI9341_WHITE
#define NODE_OFFLINE_MS 45000

struct NodeView {
  bool has, valid;
  int16_t t10; uint16_t h10;
  uint8_t st, led, hop, via;
  int rssi; float snr;
  uint16_t seq; uint32_t lastMs;
  bool lastWasAlert;
} nv = {};

struct { char name[10]; char status[14]; uint16_t color; } lastCmd = { "-", "", C_LABEL };

bool dirtyNode = true, dirtyCmd = true, dirtyArahan = true;
uint32_t lastTick = 0;
int8_t shownState = -2;           // state yang terakhir digambar (-1 = offline)

uint16_t stateColor(int8_t s) {
  switch (s) {
    case 0: return ILI9341_GREEN;
    case 1: return ILI9341_YELLOW;
    case 2: return ILI9341_ORANGE;
    case 3: return ILI9341_RED;
    case 4: return ILI9341_CYAN;
    default: return ILI9341_DARKGREY;   // offline / belum ada data
  }
}

void tftText(int16_t x, int16_t y, uint8_t size, uint16_t fg, uint16_t bg, const char *s) {
  tft.setTextSize(size);
  tft.setTextColor(fg, bg);
  tft.setCursor(x, y);
  tft.print(s);
}

// Teks dengan pembungkus kata, di dalam kotak (x,y,w,h), ukuran font 1
void tftWrap(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t fg, const char *s) {
  const uint8_t cw = 6, lh = 10;
  uint8_t maxChars = w / cw;
  int16_t cy = y;
  tft.setTextSize(1);
  tft.setTextColor(fg);
  while (*s && cy + 8 <= y + h) {
    uint8_t len = strlen(s), cut = len;
    if (len > maxChars) {
      cut = maxChars;
      while (cut > 0 && s[cut] != ' ') cut--;
      if (cut == 0) cut = maxChars;
    }
    tft.setCursor(x, cy);
    for (uint8_t i = 0; i < cut; i++) tft.print(s[i]);
    s += cut;
    while (*s == ' ') s++;
    cy += lh;
  }
}

void drawStaticLayout() {
  tft.fillScreen(C_BG);
  tft.fillRect(0, 0, 320, 22, ILI9341_NAVY);
  tftText(6, 4, 2, C_TEXT, ILI9341_NAVY, "RIMBAWASPADA GW-3");

  tft.fillRoundRect(2, 54, 156, 52, 6, C_PANEL);
  tft.fillRoundRect(162, 54, 156, 52, 6, C_PANEL);
  tftText(10, 58, 1, C_LABEL, C_PANEL, "SUHU UDARA");
  tftText(170, 58, 1, C_LABEL, C_PANEL, "KELEMBAPAN RELATIF");

  tft.drawFastHLine(0, 134, 320, ILI9341_DARKGREY);
  tft.drawFastHLine(0, 180, 320, ILI9341_DARKGREY);
  tftText(4, 184, 1, ILI9341_YELLOW, C_BG, "ARAHAN PETUGAS:");
}

void drawHeaderStatus() {
  // WiFi & MQTT indikator + antrean + jam WIB
  bool w = WiFi.status() == WL_CONNECTED, m = mqtt.connected();
  tft.fillCircle(232, 6, 4, w ? ILI9341_GREEN : ILI9341_RED);
  tftText(238, 3, 1, C_TEXT, ILI9341_NAVY, "WiFi");
  tft.fillCircle(232, 16, 4, m ? ILI9341_GREEN : ILI9341_RED);
  tftText(238, 13, 1, C_TEXT, ILI9341_NAVY, "MQTT");

  char s[12];
  time_t now = time(nullptr);
  if (now > 1700000000) {
    now += 7 * 3600;                    // WIB
    struct tm t; gmtime_r(&now, &t);
    strftime(s, sizeof(s), "%H:%M:%S", &t);
  } else {
    strcpy(s, "--:--:--");
  }
  tftText(268, 3, 1, C_TEXT, ILI9341_NAVY, s);
  snprintf(s, sizeof(s), "Q:%-2u", qCount);
  tftText(268, 13, 1, qCount ? ILI9341_ORANGE : C_TEXT, ILI9341_NAVY, s);
}

void drawBanner(int8_t st) {
  uint16_t c = stateColor(st);
  uint16_t fg = (st == 3 || st < 0) ? C_TEXT : ILI9341_BLACK;
  tft.fillRect(0, 24, 320, 28, c);
  char s[32];
  if (!nv.has)      snprintf(s, sizeof(s), "MENUNGGU DATA NODE");
  else if (st < 0)  snprintf(s, sizeof(s), "%s  OFFLINE", nodeName(DEFAULT_TARGET).c_str());
  else              snprintf(s, sizeof(s), "%s  %s", nodeName(DEFAULT_TARGET).c_str(), ST_NAME[st]);
  int16_t x = (320 - (int16_t)strlen(s) * 12) / 2;
  tftText(x < 2 ? 2 : x, 31, 2, fg, c, s);
}

void drawNodeValues() {
  char s[24];
  // Suhu & RH (font 3)
  if (nv.has && nv.valid) {
    snprintf(s, sizeof(s), "%5.1f C", nv.t10 / 10.0);
    tftText(10, 74, 3, C_TEXT, C_PANEL, s);
    snprintf(s, sizeof(s), "%5.1f %%", nv.h10 / 10.0);
    tftText(170, 74, 3, ILI9341_CYAN, C_PANEL, s);
  } else {
    tftText(10, 74, 3, C_LABEL, C_PANEL, "  --.- C");
    tftText(170, 74, 3, C_LABEL, C_PANEL, "  --.- %");
  }

  // Indikator LED api & sprinkler
  bool api = nv.has && (nv.led & 1), spr = nv.has && (nv.led & 2);
  tft.fillCircle(14, 119, 8, api ? ILI9341_RED : ILI9341_DARKGREY);
  tftText(28, 115, 1, C_TEXT, C_BG, api ? "LED API      : NYALA" : "LED API      : mati ");
  tft.fillCircle(174, 119, 8, spr ? ILI9341_BLUE : ILI9341_DARKGREY);
  tftText(188, 115, 1, C_TEXT, C_BG, spr ? "SPRINKLER : NYALA" : "SPRINKLER : mati ");

  // Kualitas link
  if (nv.has) {
    snprintf(s, sizeof(s), "RSSI %4d dBm ", nv.rssi);
    tftText(4, 140, 1, C_TEXT, C_BG, s);
    snprintf(s, sizeof(s), "SNR %5.1f dB ", nv.snr);
    tftText(100, 140, 1, C_TEXT, C_BG, s);
    snprintf(s, sizeof(s), "hop %u via %s ", nv.hop, nodeName(nv.via).c_str());
    tftText(190, 140, 1, C_TEXT, C_BG, s);
    snprintf(s, sizeof(s), "paket #%-5u %s ", nv.seq, nv.lastWasAlert ? "ALERT" : "TELEM");
    tftText(4, 152, 1, nv.lastWasAlert ? ILI9341_ORANGE : C_LABEL, C_BG, s);
  }
}

void drawLastSeen() {
  if (!nv.has) return;
  char s[28];
  uint32_t ago = (millis() - nv.lastMs) / 1000;
  snprintf(s, sizeof(s), "data terakhir %4lus lalu ", (unsigned long)ago);
  tftText(160, 152, 1, ago * 1000 > NODE_OFFLINE_MS ? ILI9341_RED : C_LABEL, C_BG, s);
}

void drawCmd() {
  char s[48];
  snprintf(s, sizeof(s), "PERINTAH: %-9s %-13s", lastCmd.name, lastCmd.status);
  tftText(4, 166, 1, lastCmd.color, C_BG, s);
}

void drawArahan(int8_t st) {
  tft.fillRect(0, 196, 320, 44, C_BG);
  const char *txt = !nv.has ? "Menunggu data pertama dari node lapangan."
                  : st < 0  ? "Node tidak mengirim data >45 s. Cek baterai, antena, dan jalur relay; status lapangan TIDAK diketahui."
                  : ARAHAN[st];
  tftWrap(4, 196, 312, 44, stateColor(st < 0 ? -1 : st) == ILI9341_DARKGREY ? C_TEXT : stateColor(st), txt);
}

void tftInit() {
  tft.begin();
  tft.setRotation(1);                  // landscape 320x240
  tft.fillScreen(C_BG);
  tftText(40, 100, 2, C_TEXT, C_BG, "RIMBAWASPADA");
  tftText(40, 124, 1, C_LABEL, C_BG, "Gateway N3 - inisialisasi LoRa & WiFi...");
}

void tftService() {
  int8_t st = !nv.has ? -2 : (millis() - nv.lastMs > NODE_OFFLINE_MS ? -1 : nv.st);
  if (st != shownState) {               // state berubah -> banner + arahan
    shownState = st;
    drawBanner(st < -1 ? -1 : st);
    dirtyArahan = true;
  }
  if (dirtyNode)   { drawNodeValues(); dirtyNode = false; }
  if (dirtyCmd)    { drawCmd();        dirtyCmd = false; }
  if (dirtyArahan) { drawArahan(st < -1 ? -1 : st); dirtyArahan = false; }
  if (millis() - lastTick >= 1000) {
    lastTick = millis();
    drawHeaderStatus();
    drawLastSeen();
  }
}

void setCmdView(const char *name, const char *status, uint16_t color) {
  strncpy(lastCmd.name, name, sizeof(lastCmd.name) - 1);
  strncpy(lastCmd.status, status, sizeof(lastCmd.status) - 1);
  lastCmd.color = color;
  dirtyCmd = true;
}

// ---------------------------- Cache duplikat --------------------------------
#define DUP_SIZE 32
struct Seen { uint8_t src; uint16_t seq; bool used; };
Seen seen[DUP_SIZE];
uint8_t seenIdx = 0;
bool isDup(uint8_t s, uint16_t q) {
  for (auto &e : seen) if (e.used && e.src == s && e.seq == q) return true;
  return false;
}
void remember(uint8_t s, uint16_t q) { seen[seenIdx] = { s, q, true }; seenIdx = (seenIdx + 1) % DUP_SIZE; }

// ------------------------------- LoRa TX ------------------------------------
uint16_t txSeq = 0;

struct {
  bool active; uint8_t target, cmd, tries;
  uint16_t firstSeq, seq; uint32_t lastTx;
} cmdQ = {};

const char *cmdName(uint8_t c) {
  return c == CMD_SIM_FIRE ? "SIM_FIRE" : c == CMD_CLEAR ? "CLEAR" : c == CMD_RESET ? "RESET" :
         c == CMD_WATER_EMPTY ? "AIR_HABIS" : c == CMD_WATER_OK ? "AIR_ADA" : "?";
}

uint8_t putHeader(uint8_t *b, uint8_t type, uint8_t dst, uint16_t seq) {
  b[0] = 'K'; b[1] = 'H'; b[2] = type; b[3] = NODE_ID; b[4] = dst;
  b[5] = seq & 0xFF; b[6] = seq >> 8; b[7] = DEFAULT_TTL; b[8] = NODE_ID;
  return HDR_LEN;
}

void loraSend(const uint8_t *b, uint8_t n) {
  LoRa.beginPacket();
  LoRa.write(b, n);
  LoRa.endPacket();
}

void sendAck(uint8_t dst, uint16_t ackSeq) {
  uint8_t b[12];
  uint16_t seq = ++txSeq;
  uint8_t n = putHeader(b, PKT_ACK, dst, seq);
  b[n++] = ackSeq & 0xFF; b[n++] = ackSeq >> 8;
  remember(NODE_ID, seq);
  delay(50);
  loraSend(b, n);
}

void publishCmdResult(const char *status) {
  bool ok = !strcmp(status, "delivered");
  setCmdView(cmdName(cmdQ.cmd), ok ? "-> diterima" : "-> GAGAL", ok ? ILI9341_GREEN : ILI9341_RED);
  JsonDocument d;
  d["nodeId"] = nodeName(cmdQ.target);
  d["cmd"] = cmdName(cmdQ.cmd);
  d["status"] = status;
  d["tries"] = cmdQ.tries;
  d["timestamp"] = isoTime();
  String out; serializeJson(d, out);
  publishOrQueue("forest/nodes/" + nodeName(cmdQ.target) + "/cmd/ack", out);
}

void transmitCmd() {
  uint8_t b[12];
  cmdQ.seq = ++txSeq;
  cmdQ.tries++;
  uint8_t n = putHeader(b, PKT_CMD, cmdQ.target, cmdQ.seq);
  b[n++] = cmdQ.cmd;
  remember(NODE_ID, cmdQ.seq);
  loraSend(b, n);
  cmdQ.lastTx = millis();
  char st[14]; snprintf(st, sizeof(st), "kirim ke-%u", cmdQ.tries);
  setCmdView(cmdName(cmdQ.cmd), st, ILI9341_YELLOW);
  Serial.printf("[CMD>>] %s ke N%u (seq %u, kirim ke-%u)\n",
                cmdName(cmdQ.cmd), cmdQ.target, cmdQ.seq, cmdQ.tries);
}

void queueCmd(uint8_t target, uint8_t cmd) {
  cmdQ.active = true; cmdQ.target = target; cmdQ.cmd = cmd;
  cmdQ.tries = 0; cmdQ.firstSeq = txSeq + 1;
  transmitCmd();
}

void serviceCmd() {
  if (!cmdQ.active || millis() - cmdQ.lastTx < CMD_ACK_TIMEOUT) return;
  if (cmdQ.tries >= CMD_RETRY) {
    cmdQ.active = false;
    Serial.printf("[CMD!!] %s ke N%u GAGAL: tidak ada ACK\n", cmdName(cmdQ.cmd), cmdQ.target);
    publishCmdResult("failed");
    return;
  }
  transmitCmd();
}

uint8_t parseCmdWord(String w) {
  w.trim(); w.toLowerCase();
  if (w == "fire" || w == "sim_fire") return CMD_SIM_FIRE;
  if (w == "clear") return CMD_CLEAR;
  if (w == "reset") return CMD_RESET;
  if (w == "water_empty") return CMD_WATER_EMPTY;
  if (w == "water_ok") return CMD_WATER_OK;
  return 0;
}

// ------------------------------- MQTT RX ------------------------------------
// Topik: forest/nodes/NODE-02/cmd
void onMqttMessage(char *topic, byte *payload, unsigned int len) {
  String t(topic);
  int a = t.indexOf("NODE-");
  if (a < 0) return;
  uint8_t target = t.substring(a + 5).toInt();
  if (target == 0 || target == NODE_ID) return;

  String body; body.reserve(len);
  for (unsigned int i = 0; i < len; i++) body += (char)payload[i];

  String word = body;
  JsonDocument d;
  if (!deserializeJson(d, body) && d["cmd"].is<const char *>()) word = d["cmd"].as<String>();

  uint8_t cmd = parseCmdWord(word);
  Serial.printf("[MQTT<<] %s : %s\n", topic, body.c_str());
  if (!cmd) { Serial.println(F("[MQTT] cmd tidak dikenal (fire|clear|reset)")); return; }
  queueCmd(target, cmd);
}

// ----------------------------- Koneksi jaringan -----------------------------
void serviceWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  if (millis() - lastWifiTry < 10000) return;      // non-blocking, LoRa tetap jalan
  lastWifiTry = millis();
  Serial.println(F("[WiFi] menghubungkan..."));
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}

void serviceMqtt() {
  if (mqtt.connected() || WiFi.status() != WL_CONNECTED) return;
  if (millis() - lastMqttTry < 5000) return;
  lastMqttTry = millis();

  String clientId = "rw-gateway-n3-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  Serial.println(F("[MQTT] menghubungkan ke EMQX..."));
  // LWT: status offline (retained) bila gateway putus tiba-tiba
  if (mqtt.connect(clientId.c_str(), MQTT_USER, MQTT_PASS,
                   gwStatusTopic, 1, true, "{\"status\":\"offline\"}")) {
    Serial.println(F("[MQTT] terhubung"));
    mqtt.publish(gwStatusTopic, "{\"status\":\"online\"}", true);
    mqtt.subscribe("forest/nodes/+/cmd", 1);
    flushQueue();
  } else {
    Serial.printf("[MQTT] gagal, state %d\n", mqtt.state());
  }
}

// ------------------------------- LoRa RX ------------------------------------
void handlePacket(int size) {
  uint8_t b[32];
  int n = 0;
  while (LoRa.available() && n < (int)sizeof(b)) b[n++] = LoRa.read();
  while (LoRa.available()) LoRa.read();
  int rssi = LoRa.packetRssi();
  float snr = LoRa.packetSnr();

  if (n < HDR_LEN || b[0] != 'K' || b[1] != 'H') return;
  uint8_t  type = b[2], src = b[3], dst = b[4], ttl = b[7], via = b[8];
  uint16_t seq = b[5] | (b[6] << 8);
  if (src == NODE_ID) return;
  if (dst != NODE_ID && dst != 255) return;

  bool dup = isDup(src, seq);
  if (!dup) remember(src, seq);
  int hop = DEFAULT_TTL - ttl + 1;

  if ((type == PKT_TELEM || type == PKT_ALERT) && n >= 15) {
    if (type == PKT_ALERT) sendAck(src, seq);      // ACK juga untuk kiriman ulang
    if (dup) return;

    int16_t  t10 = (int16_t)(b[9] | (b[10] << 8));
    uint16_t h10 = b[11] | (b[12] << 8);
    uint8_t  st  = b[13] < 5 ? b[13] : 0;
    uint8_t  led = b[14];
    bool valid   = ((uint16_t)t10 != SENSOR_INVALID);

    if (src == DEFAULT_TARGET) {            // tampilkan node lapangan di TFT
      nv.has = true; nv.valid = valid; nv.t10 = t10; nv.h10 = h10;
      nv.st = st; nv.led = led; nv.hop = hop; nv.via = via;
      nv.rssi = rssi; nv.snr = snr; nv.seq = seq; nv.lastMs = millis();
      nv.lastWasAlert = (type == PKT_ALERT);
      dirtyNode = true;
    }

    JsonDocument d;
    d["nodeId"] = nodeName(src);
    d["seq"] = seq;
    if (valid) { d["temperature"] = t10 / 10.0; d["humidity"] = h10 / 10.0; }
    else       { d["temperature"] = nullptr;    d["humidity"] = nullptr; }
    d["fireState"] = ST_NAME[st];
    d["ledFire"] = (bool)(led & 1);
    d["ledSprinkler"] = (bool)(led & 2);
    d["hop"] = hop;
    d["via"] = nodeName(via);
    d["rssi"] = rssi;
    d["snr"] = snr;
    d["gateway"] = nodeName(NODE_ID);
    d["timestamp"] = isoTime();
    if (type == PKT_ALERT) d["arahan"] = ARAHAN[st];

    String out; serializeJson(d, out);
    String topic = "forest/nodes/" + nodeName(src) + (type == PKT_ALERT ? "/alert" : "/telemetry");
    publishOrQueue(topic, out);
    Serial.printf("[%s] %s\n", type == PKT_ALERT ? "ALERT" : "TELEM", out.c_str());

  } else if (type == PKT_ACK && n >= HDR_LEN + 2) {
    if (dup) return;
    uint16_t a = b[9] | (b[10] << 8);
    if (cmdQ.active && src == cmdQ.target && a >= cmdQ.firstSeq && a <= cmdQ.seq) {
      cmdQ.active = false;
      Serial.printf("[ACK<<] N%u menerima %s | RSSI %d\n", src, cmdName(cmdQ.cmd), rssi);
      publishCmdResult("delivered");
    }
  }
}

// ------------------------------- Serial -------------------------------------
void readSerial() {
  static String line;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\r') continue;
    if (c != '\n') { line += c; continue; }
    line.trim();
    if (line.length()) {
      int sp = line.indexOf(' ');
      uint8_t cmd = parseCmdWord(sp > 0 ? line.substring(0, sp) : line);
      uint8_t target = sp > 0 ? line.substring(sp + 1).toInt() : DEFAULT_TARGET;
      if (cmd) queueCmd(target, cmd);
      else Serial.println(F("Perintah: fire | clear | reset  [id_node]"));
    }
    line = "";
  }
}

// ------------------------------- Setup/loop ---------------------------------
void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println(F("\n=== RIMBAWASPADA Gateway N3 (LoRa <-> EMQX) ==="));

  SPI.begin(LORA_SCK, LORA_MISO, LORA_MOSI, LORA_SS);
  pinMode(LORA_SS, OUTPUT); digitalWrite(LORA_SS, HIGH);   // bus SPI dipakai bersama
  pinMode(TFT_CS, OUTPUT);  digitalWrite(TFT_CS, HIGH);
  tftInit();

  LoRa.setPins(LORA_SS, LORA_RST, LORA_DIO0);
  while (!LoRa.begin(LORA_FREQ)) {
    Serial.println(F("[ERR] LoRa gagal init, cek wiring"));
    tftText(40, 140, 1, ILI9341_RED, C_BG, "LoRa GAGAL init - cek wiring SPI");
    delay(2000);
  }
  LoRa.setSpreadingFactor(LORA_SF);
  LoRa.setSignalBandwidth(LORA_BW);
  LoRa.setCodingRate4(LORA_CR);
  LoRa.setPreambleLength(8);
  LoRa.setSyncWord(LORA_SYNCWORD);
  LoRa.setTxPower(LORA_TXPOWER);
  LoRa.enableCrc();
  Serial.println(F("[LoRa] siap 922 MHz"));

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  lastWifiTry = millis();

  configTime(0, 0, "pool.ntp.org", "time.google.com");   // timestamp UTC

  // Uji awal: TLS tanpa verifikasi sertifikat. Untuk demo/produksi,
  // ganti dengan tlsClient.setCACert(<CA EMQX dari console>).
  tlsClient.setInsecure();
  snprintf(gwStatusTopic, sizeof(gwStatusTopic), "forest/gateway/%s/status", nodeName(NODE_ID).c_str());
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMqttMessage);
  mqtt.setBufferSize(768);
  mqtt.setKeepAlive(60);
  mqtt.setSocketTimeout(5);

  drawStaticLayout();
  drawBanner(-1);
  drawCmd();
}

void loop() {
  serviceWifi();
  serviceMqtt();
  mqtt.loop();
  if (mqtt.connected() && qCount) flushQueue();

  readSerial();
  int size = LoRa.parsePacket();
  if (size > 0) handlePacket(size);
  serviceCmd();
  tftService();
}
