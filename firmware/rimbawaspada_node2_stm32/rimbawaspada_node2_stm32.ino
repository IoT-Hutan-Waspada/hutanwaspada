/*
 * ============================================================================
 *  RIMBAWASPADA - Node Lapangan 2 (STM32F103C6, flash 32 KB)
 *  DHT22 + OLED SSD1306 + LoRa RFM95W 922 MHz multi-hop
 *  + simulasi kebakaran: LED_KEBAKARAN PB10, LED_PEMADAM (sprinkler) PB11
 * ============================================================================
 *  Board: "Generic STM32F103C6/fake STM32F103C8", upload STLink
 *  Library: LoRa (Sandeep Mistry) + SPI + Wire bawaan core.
 *
 *  Wiring
 *  DHT22   : VCC 3V3, DATA PA0 (+pull-up 4,7k–10k ke 3V3, 100 nF VCC–GND)
 *  OLED    : SDA PB7, SCL PB6
 *  RFM95W  : SCK PA5, MISO PA6, MOSI PA7, NSS PA4, RESET PB0, DIO0 PB1
 *            catu 3V3 terpisah -> GND disatukan dengan GND Blue Pill
 *  LED     : PB10 -> resistor 220–330 Ω -> LED merah (kebakaran) -> GND
 *            PB11 -> resistor 220–330 Ω -> LED biru  (sprinkler)  -> GND
 *
 *  ---------------------------- PROTOKOL v2 ---------------------------------
 *  Header 9 byte (little-endian):
 *   [0]'K' [1]'H' [2]type [3]src [4]dst [5..6]seq [7]ttl [8]via
 *  Tipe:
 *   0x01 TELEM  node->gw  +[9..10]suhu x10 [11..12]RH x10 [13]state [14]led  (15 B)
 *   0x02 ALERT  node->gw  sama dgn TELEM, dikirim saat state berubah, WAJIB ACK
 *   0x03 ACK    dua arah  +[9..10]seq yang di-ACK                          (11 B)
 *   0x10 CMD    gw->node  +[9]kode perintah                                (10 B)
 *  Perintah: 0x01 SIM_FIRE, 0x02 CLEAR, 0x03 RESET, 0x04 WATER_EMPTY, 0x05 WATER_OK
 *  State   : 0 NORMAL, 1 INDIKASI, 2 TERKONFIRMASI, 3 PEMADAMAN, 4 PEMULIHAN
 *  led     : bit0 = LED kebakaran, bit1 = LED sprinkler
 *
 *  Alur (konfirmasi OTOMATIS, sesuai dokumen RIMBAWASPADA bagian 7):
 *   SIM_FIRE (XGBoost TINGGI ke atas) -> PEMADAMAN langsung (PB10 + PB11 nyala)
 *   (state INDIKASI/TERKONFIRMASI masih ada di kode, tetapi tidak lagi dimasuki lewat perintah)
 *   WATER_EMPTY -> PB11 dipaksa mati walau terbakar (air habis); WATER_OK -> normal lagi
 *   CLEAR saat INDIKASI           -> NORMAL (alarm palsu dibatalkan)
 *   CLEAR saat KONFIRMASI/PADAM   -> PEMULIHAN (PB10 mati, PB11 tetap 30 s)
 *                                    -> NORMAL
 *   RESET                         -> NORMAL, semua LED mati seketika
 * ============================================================================
 */

#include <SPI.h>
#include <Wire.h>
#include <LoRa.h>

// ------------------------------- Konfigurasi --------------------------------
#define NODE_ID         2       // node STM32 ini
#define GATEWAY_ID      3       // gateway ESP32
#define BROADCAST_ID    255
#define DEFAULT_TTL     3

#define TEMP_OFFSET_X10 0       // kalibrasi suhu, satuan 0,1 °C
#define HUM_OFFSET_X10  0       // kalibrasi RH,   satuan 0,1 %RH

#define DEBUG           0       // 1 = log ke Serial (makan flash)

#define DHTPIN          PA0
#define OLED_ADDR       0x3C
#define LED_KEBAKARAN   PB10
#define LED_PEMADAM     PB11

#define LORA_SS         PA4
#define LORA_RST        PB0
#define LORA_DIO0       PB1
#define LORA_FREQ       922000000L   // pita LPWA Indonesia 920–923 MHz
#define LORA_SF         9
#define LORA_BW         125000L
#define LORA_CR         5
#define LORA_SYNCWORD   0x2A
#define LORA_TXPOWER    17      // uji di meja: 5

const uint32_t DHT_INTERVAL   = 2500;    // datasheet: periode baca > 2 s
const uint32_t TX_INTERVAL    = 15000;   // telemetri rutin
const uint32_t VALIDASI_MS    = 10000;   // indikasi -> terkonfirmasi
const uint32_t CEK_POMPA_MS   = 3000;    // terkonfirmasi -> pemadaman
const uint32_t HYSTERESIS_MS  = 30000;   // sprinkler tetap nyala setelah CLEAR
const uint32_t ACK_TIMEOUT    = 3000;    // tunggu ACK alert
const uint8_t  ALERT_RETRY    = 3;

#if DEBUG
  #define DBG(x)   Serial.print(x)
  #define DBGLN(x) Serial.println(x)
#else
  #define DBG(x)
  #define DBGLN(x)
#endif

// ============================================================================
//  Utilitas string ringan (pengganti snprintf)
// ============================================================================
char *sCat(char *p, const char *s) { while (*s) *p++ = *s++; *p = 0; return p; }
char *sU(char *p, uint32_t v) {
  char t[11]; uint8_t i = 0;
  do { t[i++] = '0' + v % 10; v /= 10; } while (v);
  while (i) *p++ = t[--i];
  *p = 0; return p;
}
char *sI(char *p, int32_t v) { if (v < 0) { *p++ = '-'; v = -v; } return sU(p, (uint32_t)v); }
char *sX10(char *p, int32_t v) {          // 253 -> "25.3", -5 -> "-0.5"
  if (v < 0) { *p++ = '-'; v = -v; }
  p = sU(p, v / 10); *p++ = '.'; *p++ = '0' + v % 10; *p = 0; return p;
}

// ============================================================================
//  Driver OLED SSD1306 minimal (tanpa framebuffer, tanpa Adafruit)
// ============================================================================
static const uint8_t font5x7[95][5] = {
  {0x00,0x00,0x00,0x00,0x00},{0x00,0x00,0x5F,0x00,0x00},{0x00,0x07,0x00,0x07,0x00},
  {0x14,0x7F,0x14,0x7F,0x14},{0x24,0x2A,0x7F,0x2A,0x12},{0x23,0x13,0x08,0x64,0x62},
  {0x36,0x49,0x55,0x22,0x50},{0x00,0x05,0x03,0x00,0x00},{0x00,0x1C,0x22,0x41,0x00},
  {0x00,0x41,0x22,0x1C,0x00},{0x14,0x08,0x3E,0x08,0x14},{0x08,0x08,0x3E,0x08,0x08},
  {0x00,0x50,0x30,0x00,0x00},{0x08,0x08,0x08,0x08,0x08},{0x00,0x60,0x60,0x00,0x00},
  {0x20,0x10,0x08,0x04,0x02},{0x3E,0x51,0x49,0x45,0x3E},{0x00,0x42,0x7F,0x40,0x00},
  {0x42,0x61,0x51,0x49,0x46},{0x21,0x41,0x45,0x4B,0x31},{0x18,0x14,0x12,0x7F,0x10},
  {0x27,0x45,0x45,0x45,0x39},{0x3C,0x4A,0x49,0x49,0x30},{0x01,0x71,0x09,0x05,0x03},
  {0x36,0x49,0x49,0x49,0x36},{0x06,0x49,0x49,0x29,0x1E},{0x00,0x36,0x36,0x00,0x00},
  {0x00,0x56,0x36,0x00,0x00},{0x08,0x14,0x22,0x41,0x00},{0x14,0x14,0x14,0x14,0x14},
  {0x00,0x41,0x22,0x14,0x08},{0x02,0x01,0x51,0x09,0x06},{0x32,0x49,0x79,0x41,0x3E},
  {0x7E,0x11,0x11,0x11,0x7E},{0x7F,0x49,0x49,0x49,0x36},{0x3E,0x41,0x41,0x41,0x22},
  {0x7F,0x41,0x41,0x22,0x1C},{0x7F,0x49,0x49,0x49,0x41},{0x7F,0x09,0x09,0x09,0x01},
  {0x3E,0x41,0x49,0x49,0x7A},{0x7F,0x08,0x08,0x08,0x7F},{0x00,0x41,0x7F,0x41,0x00},
  {0x20,0x40,0x41,0x3F,0x01},{0x7F,0x08,0x14,0x22,0x41},{0x7F,0x40,0x40,0x40,0x40},
  {0x7F,0x02,0x0C,0x02,0x7F},{0x7F,0x04,0x08,0x10,0x7F},{0x3E,0x41,0x41,0x41,0x3E},
  {0x7F,0x09,0x09,0x09,0x06},{0x3E,0x41,0x51,0x21,0x5E},{0x7F,0x09,0x19,0x29,0x46},
  {0x46,0x49,0x49,0x49,0x31},{0x01,0x01,0x7F,0x01,0x01},{0x3F,0x40,0x40,0x40,0x3F},
  {0x1F,0x20,0x40,0x20,0x1F},{0x3F,0x40,0x38,0x40,0x3F},{0x63,0x14,0x08,0x14,0x63},
  {0x07,0x08,0x70,0x08,0x07},{0x61,0x51,0x49,0x45,0x43},{0x00,0x7F,0x41,0x41,0x00},
  {0x02,0x04,0x08,0x10,0x20},{0x00,0x41,0x41,0x7F,0x00},{0x04,0x02,0x01,0x02,0x04},
  {0x40,0x40,0x40,0x40,0x40},{0x00,0x01,0x02,0x04,0x00},{0x20,0x54,0x54,0x54,0x78},
  {0x7F,0x48,0x44,0x44,0x38},{0x38,0x44,0x44,0x44,0x20},{0x38,0x44,0x44,0x48,0x7F},
  {0x38,0x54,0x54,0x54,0x18},{0x08,0x7E,0x09,0x01,0x02},{0x0C,0x52,0x52,0x52,0x3E},
  {0x7F,0x08,0x04,0x04,0x78},{0x00,0x44,0x7D,0x40,0x00},{0x20,0x40,0x44,0x3D,0x00},
  {0x7F,0x10,0x28,0x44,0x00},{0x00,0x41,0x7F,0x40,0x00},{0x7C,0x04,0x18,0x04,0x78},
  {0x7C,0x08,0x04,0x04,0x78},{0x38,0x44,0x44,0x44,0x38},{0x7C,0x14,0x14,0x14,0x08},
  {0x08,0x14,0x14,0x18,0x7C},{0x7C,0x08,0x04,0x04,0x08},{0x48,0x54,0x54,0x54,0x20},
  {0x04,0x3F,0x44,0x40,0x20},{0x3C,0x40,0x40,0x20,0x7C},{0x1C,0x20,0x40,0x20,0x1C},
  {0x3C,0x40,0x30,0x40,0x3C},{0x44,0x28,0x10,0x28,0x44},{0x0C,0x50,0x50,0x50,0x3C},
  {0x44,0x64,0x54,0x4C,0x44},{0x00,0x08,0x36,0x41,0x00},{0x00,0x00,0x7F,0x00,0x00},
  {0x00,0x41,0x36,0x08,0x00},{0x10,0x08,0x08,0x10,0x08}
};

bool oledOK = false;

void oledCmd(uint8_t c) {
  Wire.beginTransmission(OLED_ADDR);
  Wire.write((uint8_t)0x00);
  Wire.write(c);
  Wire.endTransmission();
}

void oledData(const uint8_t *d, uint16_t n) {
  while (n) {
    uint8_t k = (n > 16) ? 16 : n;          // aman untuk buffer Wire 32 byte
    Wire.beginTransmission(OLED_ADDR);
    Wire.write((uint8_t)0x40);
    for (uint8_t i = 0; i < k; i++) Wire.write(d[i]);
    Wire.endTransmission();
    d += k; n -= k;
  }
}

void oledWindow(uint8_t c0, uint8_t c1, uint8_t p0, uint8_t p1) {
  oledCmd(0x21); oledCmd(c0); oledCmd(c1);
  oledCmd(0x22); oledCmd(p0); oledCmd(p1);
}

void oledFillPage(uint8_t page, uint8_t pattern) {
  uint8_t b[16];
  memset(b, pattern, sizeof(b));
  oledWindow(0, 127, page, page);
  for (uint8_t i = 0; i < 8; i++) oledData(b, 16);
}

void oledInit() {
  Wire.beginTransmission(OLED_ADDR);
  oledOK = (Wire.endTransmission() == 0);
  if (!oledOK) return;
  static const uint8_t init[] = {
    0xAE, 0xD5, 0x80, 0xA8, 0x3F, 0xD3, 0x00, 0x40, 0x8D, 0x14,
    0x20, 0x00, 0xA1, 0xC8, 0xDA, 0x12, 0x81, 0xCF, 0xD9, 0xF1,
    0xDB, 0x40, 0xA4, 0xA6, 0xAF
  };
  for (uint8_t i = 0; i < sizeof(init); i++) oledCmd(init[i]);
  for (uint8_t p = 0; p < 8; p++) oledFillPage(p, 0x00);
}

const uint8_t *glyph(char c) {
  if (c < 32 || c > 126) c = '?';
  return font5x7[c - 32];
}

// Teks kecil 1 baris (21 karakter), sisa baris dikosongkan
void oledLine(uint8_t page, const char *s) {
  if (!oledOK) return;
  oledWindow(0, 127, page, page);
  uint8_t col = 0, g[6];
  while (*s && col <= 122) {
    memcpy(g, glyph(*s++), 5); g[5] = 0;
    oledData(g, 6); col += 6;
  }
  memset(g, 0, sizeof(g));
  while (col < 128) { uint8_t k = (128 - col > 6) ? 6 : 128 - col; oledData(g, k); col += k; }
}

// Teks kecil di posisi bebas (tanpa membersihkan baris)
void oledText(uint8_t col, uint8_t page, const char *s) {
  if (!oledOK) return;
  oledWindow(col, 127, page, page);
  uint8_t g[6];
  while (*s && col <= 122) {
    memcpy(g, glyph(*s++), 5); g[5] = 0;
    oledData(g, 6); col += 6;
  }
}

// Teks besar 2x (12x16 px per karakter), memakai 2 page
void oledBig(uint8_t col, uint8_t page, const char *s) {
  if (!oledOK) return;
  uint8_t buf[24];
  while (*s && col <= 116) {
    const uint8_t *g = glyph(*s++);
    memset(buf, 0, sizeof(buf));
    for (uint8_t i = 0; i < 5; i++) {
      uint16_t e = 0;
      for (uint8_t b = 0; b < 8; b++) if (g[i] & (1 << b)) e |= (3u << (2 * b));
      buf[2 * i] = buf[2 * i + 1] = e & 0xFF;            // page atas
      buf[12 + 2 * i] = buf[12 + 2 * i + 1] = e >> 8;    // page bawah
    }
    oledWindow(col, col + 11, page, page + 1);
    oledData(buf, 24);
    col += 12;
  }
}

// ============================================================================
//  Driver DHT22 minimal (sesuai timing datasheet, tanpa float)
// ============================================================================
#define DHT_TIMEOUT 2000UL   // batas iterasi loop per pulsa (± >200 µs)

static uint32_t waitWhile(uint8_t level) {
  uint32_t n = 0;
  while (digitalRead(DHTPIN) == level) if (++n >= DHT_TIMEOUT) return DHT_TIMEOUT;
  return n;
}

// Return true jika valid. t10 = suhu x10, h10 = RH x10
bool dhtRead(int16_t &t10, uint16_t &h10) {
  uint16_t cnt[80];
  uint8_t d[5] = {0, 0, 0, 0, 0};

  // Start signal: tarik LOW >= 1 ms (datasheet), lalu lepas
  pinMode(DHTPIN, OUTPUT);
  digitalWrite(DHTPIN, LOW);
  delayMicroseconds(1100);

  noInterrupts();                         // jaga timing bit (puluhan µs)
  pinMode(DHTPIN, INPUT_PULLUP);
  bool ok = waitWhile(HIGH) < DHT_TIMEOUT &&   // tunggu respons 20–40 µs
            waitWhile(LOW)  < DHT_TIMEOUT &&   // respons LOW 80 µs
            waitWhile(HIGH) < DHT_TIMEOUT;     // respons HIGH 80 µs
  if (ok) {
    for (uint8_t i = 0; i < 80; i += 2) {
      cnt[i]     = waitWhile(LOW);             // awal bit: LOW 50 µs
      cnt[i + 1] = waitWhile(HIGH);            // 26–28 µs = 0, 70 µs = 1
    }
  }
  interrupts();
  if (!ok) return false;

  for (uint8_t i = 0; i < 40; i++) {
    uint16_t lo = cnt[2 * i], hi = cnt[2 * i + 1];
    if (lo >= DHT_TIMEOUT || hi >= DHT_TIMEOUT) return false;
    d[i / 8] <<= 1;
    if (hi > lo) d[i / 8] |= 1;                // HIGH lebih lama dari LOW -> '1'
  }

  if ((uint8_t)(d[0] + d[1] + d[2] + d[3]) != d[4]) return false;   // checksum

  h10 = ((uint16_t)d[0] << 8) | d[1];
  t10 = (int16_t)((((uint16_t)d[2] & 0x7F) << 8) | d[3]);
  if (d[2] & 0x80) t10 = -t10;

  // Rentang kerja datasheet: -40..80 °C, 0..100 %RH
  return (t10 >= -400 && t10 <= 800 && h10 <= 1000);
}

// ============================================================================
//  Filter median + status
// ============================================================================
#define N_SAMPLE 5
int16_t tBuf[N_SAMPLE];
uint16_t hBuf[N_SAMPLE];
uint8_t bufIdx = 0, bufCount = 0, dhtFail = 0;
bool dataValid = false;
int16_t suhu10 = 0;
uint16_t rh10 = 0;

int32_t median5(const int32_t *v, uint8_t n) {
  int32_t t[N_SAMPLE];
  for (uint8_t i = 0; i < n; i++) t[i] = v[i];
  for (uint8_t i = 1; i < n; i++) {
    int32_t k = t[i]; int8_t j = i - 1;
    while (j >= 0 && t[j] > k) { t[j + 1] = t[j]; j--; }
    t[j + 1] = k;
  }
  return (n & 1) ? t[n / 2] : (t[n / 2 - 1] + t[n / 2]) / 2;
}

void readSensor() {
  int16_t t; uint16_t h;
  if (!dhtRead(t, h)) {
    if (dhtFail < 255) dhtFail++;
    if (dhtFail >= 3) dataValid = false;
    DBGLN(F("[DHT] gagal"));
    return;
  }
  dhtFail = 0;
  tBuf[bufIdx] = t; hBuf[bufIdx] = h;
  bufIdx = (bufIdx + 1) % N_SAMPLE;
  if (bufCount < N_SAMPLE) bufCount++;

  int32_t a[N_SAMPLE], b[N_SAMPLE];
  for (uint8_t i = 0; i < bufCount; i++) { a[i] = tBuf[i]; b[i] = hBuf[i]; }
  suhu10 = median5(a, bufCount) + TEMP_OFFSET_X10;
  int32_t hh = median5(b, bufCount) + HUM_OFFSET_X10;
  rh10 = (hh < 0) ? 0 : (hh > 999 ? 999 : hh);
  dataValid = true;
}

// ============================================================================
//  State simulasi kebakaran & protokol
// ============================================================================
enum { ST_NORMAL = 0, ST_INDIKASI, ST_TERKONFIRMASI, ST_PEMADAMAN, ST_PEMULIHAN };
const char *const ST_NAME[] = { "NORMAL", "INDIKASI", "KONFIRMASI", "PEMADAMAN", "PEMULIHAN" };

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
#define SENSOR_INVALID 0x7FFF   // suhu x10 bila DHT22 tidak valid

uint8_t  fireState  = ST_NORMAL;
uint32_t stateSince = 0;
bool     ledPump    = false;
bool     waterEmpty = false;   // shortcut: hilang saat node reboot, web mengirim ulang saat level air berubah
uint16_t txSeq = 0, relayCount = 0;

struct AlertQueue {
  bool active;
  uint16_t firstSeq, seq;   // tiap kirim ulang pakai seq baru (agar relay meneruskan)
  uint8_t tries;
  uint32_t lastTx;
} alertQ = { false, 0, 0, 0, 0 };

// ============================================================================
//  Tampilan
// ============================================================================
void drawHeader() {
  char s[32], *p = sCat(s, "N");
  p = sU(p, NODE_ID); p = sCat(p, " "); p = sCat(p, ST_NAME[fireState]);
  p = sCat(p, " #"); sU(p, txSeq);
  oledLine(0, s);
}

void drawSensor() {
  if (!oledOK) return;
  oledFillPage(3, 0); oledFillPage(4, 0);
  if (!dataValid) {
    oledText(0, 3, dhtFail >= 3 ? "DHT22 error! cek kabel" : "Membaca...");
    return;
  }
  char s[12];
  sX10(s, suhu10); oledBig(0, 3, s);  oledText(48, 4, "C");
  sX10(s, rh10);   oledBig(66, 3, s); oledText(114, 4, "%");
}

void drawStatus(const char *l1, const char *l2) {
  oledLine(6, l1);
  oledLine(7, l2);
}

// ============================================================================
//  Cache duplikat
// ============================================================================
#define DUP_SIZE 16
struct Seen { uint8_t src; uint16_t seq; bool used; };
Seen seen[DUP_SIZE];
uint8_t seenIdx = 0;

bool isDup(uint8_t src, uint16_t seq) {
  for (uint8_t i = 0; i < DUP_SIZE; i++)
    if (seen[i].used && seen[i].src == src && seen[i].seq == seq) return true;
  return false;
}
void remember(uint8_t src, uint16_t seq) {
  seen[seenIdx].src = src; seen[seenIdx].seq = seq; seen[seenIdx].used = true;
  seenIdx = (seenIdx + 1) % DUP_SIZE;
}

// ============================================================================
//  LoRa tingkat rendah (TX dengan timeout + diagnosa)
// ============================================================================
#define REG_OP_MODE    0x01
#define REG_IRQ_FLAGS  0x12
#define REG_VERSION    0x42
#define IRQ_TX_DONE    0x08

uint8_t sxRead(uint8_t reg) {
  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
  digitalWrite(LORA_SS, LOW);
  SPI.transfer(reg & 0x7F);
  uint8_t v = SPI.transfer(0x00);
  digitalWrite(LORA_SS, HIGH);
  SPI.endTransaction();
  return v;
}

void sxWrite(uint8_t reg, uint8_t val) {
  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
  digitalWrite(LORA_SS, LOW);
  SPI.transfer(reg | 0x80);
  SPI.transfer(val);
  digitalWrite(LORA_SS, HIGH);
  SPI.endTransaction();
}

char *sHex(char *p, uint8_t v) {
  const char *h = "0123456789ABCDEF";
  *p++ = h[v >> 4]; *p++ = h[v & 0x0F]; *p = 0; return p;
}

bool loraSetup() {
  LoRa.setPins(LORA_SS, LORA_RST, LORA_DIO0);
  if (!LoRa.begin(LORA_FREQ)) return false;
  LoRa.setSpreadingFactor(LORA_SF);
  LoRa.setSignalBandwidth(LORA_BW);
  LoRa.setCodingRate4(LORA_CR);
  LoRa.setPreambleLength(8);
  LoRa.setSyncWord(LORA_SYNCWORD);
  LoRa.setTxPower(LORA_TXPOWER, PA_OUTPUT_PA_BOOST_PIN);
  LoRa.enableCrc();                     // mode polling, tanpa ISR
  return true;
}

bool loraSend(const uint8_t *b, uint8_t len) {
  LoRa.beginPacket();
  LoRa.write(b, len);
  LoRa.endPacket(true);                 // async, ditunggu dengan timeout

  uint32_t t0 = millis();
  while (millis() - t0 < 1500) {
    if (sxRead(REG_IRQ_FLAGS) & IRQ_TX_DONE) {
      sxWrite(REG_IRQ_FLAGS, IRQ_TX_DONE);
      return true;
    }
  }
  uint8_t ver = sxRead(REG_VERSION), op = sxRead(REG_OP_MODE), irq = sxRead(REG_IRQ_FLAGS);
  char l2[32], *p = sCat(l2, "v");
  p = sHex(p, ver); p = sCat(p, " op"); p = sHex(p, op);
  p = sCat(p, " irq"); sHex(p, irq);
  drawStatus("TX TIMEOUT! reinit", l2);
  delay(3000);
  LoRa.end();
  loraSetup();
  return false;
}

// ============================================================================
//  Pembuatan & pengiriman paket
// ============================================================================
uint8_t putHeader(uint8_t *b, uint8_t type, uint8_t dst, uint16_t seq) {
  b[0] = 'K'; b[1] = 'H'; b[2] = type; b[3] = NODE_ID; b[4] = dst;
  b[5] = seq & 0xFF; b[6] = seq >> 8; b[7] = DEFAULT_TTL; b[8] = NODE_ID;
  return HDR_LEN;
}

uint8_t ledBits() {
  uint8_t b = 0;
  if (fireState >= ST_INDIKASI && fireState <= ST_PEMADAMAN) b |= 0x01;
  if (ledPump) b |= 0x02;
  return b;
}

uint8_t buildStatus(uint8_t *b, uint8_t type, uint16_t seq) {
  uint8_t n = putHeader(b, type, GATEWAY_ID, seq);
  uint16_t t = dataValid ? (uint16_t)suhu10 : SENSOR_INVALID;
  uint16_t h = dataValid ? rh10 : 0xFFFF;
  b[n++] = t & 0xFF; b[n++] = t >> 8;
  b[n++] = h & 0xFF; b[n++] = h >> 8;
  b[n++] = fireState;
  b[n++] = ledBits();
  return n;                              // 15 byte
}

void sendTelemetry() {
  uint8_t b[16];
  uint16_t seq = ++txSeq;
  uint8_t n = buildStatus(b, PKT_TELEM, seq);
  remember(NODE_ID, seq);

  char l1[32], *p = sCat(l1, "TX>> GW N");
  p = sU(p, GATEWAY_ID); p = sCat(p, " #"); sU(p, seq);
  drawHeader();
  drawStatus(l1, "Mengirim...");
  if (!loraSend(b, n)) return;

  char l2[32];
  if (dataValid) {
    p = sCat(l2, "OK "); p = sX10(p, suhu10); p = sCat(p, "C ");
    p = sX10(p, rh10); sCat(p, "%");
  } else {
    sCat(l2, "OK (DHT22 invalid)");
  }
  drawStatus(l1, l2);
}

void sendAck(uint8_t dst, uint16_t ackSeq) {
  uint8_t b[12];
  uint16_t seq = ++txSeq;
  uint8_t n = putHeader(b, PKT_ACK, dst, seq);
  b[n++] = ackSeq & 0xFF; b[n++] = ackSeq >> 8;
  remember(NODE_ID, seq);
  loraSend(b, n);
}

void transmitAlert() {
  uint8_t b[16];
  alertQ.seq = ++txSeq;
  alertQ.tries++;
  uint8_t n = buildStatus(b, PKT_ALERT, alertQ.seq);
  remember(NODE_ID, alertQ.seq);

  char l1[32], *p = sCat(l1, "ALERT>> "); sCat(p, ST_NAME[fireState]);
  drawHeader();
  drawStatus(l1, "Mengirim...");
  bool ok = loraSend(b, n);
  alertQ.lastTx = millis();
  if (!ok) return;

  char l2[32]; p = sCat(l2, "kirim ke-"); p = sU(p, alertQ.tries); sCat(p, ", tunggu ACK");
  drawStatus(l1, l2);
}

void sendAlert() {
  delay(150);                            // beri jeda bila baru saja kirim ACK
  alertQ.active = true;
  alertQ.tries = 0;
  alertQ.firstSeq = txSeq + 1;
  transmitAlert();
}

void serviceAlert() {
  if (!alertQ.active || millis() - alertQ.lastTx < ACK_TIMEOUT) return;
  if (alertQ.tries >= ALERT_RETRY) {
    alertQ.active = false;
    drawStatus("ALERT GAGAL!", "tdk ada ACK gateway");
    return;
  }
  transmitAlert();
}

// ============================================================================
//  State machine kebakaran (konfirmasi otomatis)
// ============================================================================
void applyLeds() {
  bool fire;
  if (fireState == ST_INDIKASI) fire = (millis() / 250) & 1;       // kedip 2 Hz
  else fire = (fireState == ST_TERKONFIRMASI || fireState == ST_PEMADAMAN);
  ledPump = (fireState == ST_PEMADAMAN || fireState == ST_PEMULIHAN) && !waterEmpty;
  digitalWrite(LED_KEBAKARAN, fire ? HIGH : LOW);
  digitalWrite(LED_PEMADAM,  ledPump ? HIGH : LOW);
}

void setState(uint8_t s) {
  if (s == fireState) return;
  fireState = s;
  stateSince = millis();
  applyLeds();
  drawHeader();
  sendAlert();                           // perubahan state = alert ke gateway
}

void updateStateMachine() {
  uint32_t dt = millis() - stateSince;
  switch (fireState) {
    case ST_INDIKASI:      if (dt >= VALIDASI_MS)   setState(ST_TERKONFIRMASI); break;
    case ST_TERKONFIRMASI: if (dt >= CEK_POMPA_MS)  setState(ST_PEMADAMAN);     break;
    case ST_PEMULIHAN:     if (dt >= HYSTERESIS_MS) setState(ST_NORMAL);        break;
    default: break;
  }
  applyLeds();
}

void handleCommand(uint8_t cmd) {
  switch (cmd) {
    case CMD_SIM_FIRE:
      setState(ST_PEMADAMAN);              // LED merah + sprinkler langsung nyala
      break;
    case CMD_CLEAR:
      if (fireState == ST_INDIKASI) setState(ST_NORMAL);            // alarm palsu
      else if (fireState == ST_TERKONFIRMASI || fireState == ST_PEMADAMAN)
        setState(ST_PEMULIHAN);
      break;
    case CMD_RESET:
      setState(ST_NORMAL);
      break;
    case CMD_WATER_EMPTY:
    case CMD_WATER_OK:
      waterEmpty = (cmd == CMD_WATER_EMPTY);
      applyLeds();
      sendAlert();                         // laporkan status LED sprinkler baru ke gateway
      break;
  }
}

// ============================================================================
//  Penerimaan paket (perintah, ACK, relay multi-hop)
// ============================================================================
void handleIncoming(int size) {
  uint8_t b[24];
  if (size < HDR_LEN || size > (int)sizeof(b)) { while (LoRa.available()) LoRa.read(); return; }
  for (int i = 0; i < size; i++) b[i] = LoRa.read();
  int rssi = LoRa.packetRssi();

  if (b[0] != 'K' || b[1] != 'H') return;
  uint8_t  type = b[2], src = b[3], dst = b[4], ttl = b[7];
  uint16_t seq = b[5] | (b[6] << 8);
  if (src == NODE_ID || isDup(src, seq)) return;
  remember(src, seq);

  char l1[32], l2[32], *p;

  if (dst == NODE_ID || dst == BROADCAST_ID) {
    if (type == PKT_CMD && size >= HDR_LEN + 1) {
      uint8_t cmd = b[9];
      sendAck(src, seq);                 // ACK dulu supaya gateway tidak kirim ulang
      p = sCat(l1, "CMD<< ");
      sCat(p, cmd == CMD_SIM_FIRE ? "SIM_FIRE" : cmd == CMD_CLEAR ? "CLEAR" :
              cmd == CMD_RESET ? "RESET" : cmd == CMD_WATER_EMPTY ? "AIR HABIS" :
              cmd == CMD_WATER_OK ? "AIR ADA" : "TIDAK DIKENAL");
      p = sCat(l2, "RSSI"); p = sI(p, rssi); sCat(p, " ACK terkirim");
      drawStatus(l1, l2);
      handleCommand(cmd);
    } else if (type == PKT_ACK && size >= HDR_LEN + 2) {
      uint16_t a = b[9] | (b[10] << 8);
      if (alertQ.active && a >= alertQ.firstSeq && a <= alertQ.seq) {
        alertQ.active = false;
        p = sCat(l1, "ALERT "); sCat(p, ST_NAME[fireState]);
        p = sCat(l2, "ACK gateway OK RSSI"); sI(p, rssi);
        drawStatus(l1, l2);
      }
    }
    if (dst == NODE_ID) return;          // paket untuk node ini berhenti di sini
  }

  // Relay multi-hop (semua tipe paket)
  if (ttl <= 1) return;
  b[7] = ttl - 1;
  b[8] = NODE_ID;
  delay(random(80, 400));
  if (!loraSend(b, size)) return;
  relayCount++;
  p = sCat(l1, "FWD N"); p = sU(p, src); p = sCat(p, ">N"); p = sU(p, dst);
  p = sCat(p, " #"); sU(p, seq);
  p = sCat(l2, "RELAY TTL"); sU(p, ttl - 1);
  drawStatus(l1, l2);
}

// ============================================================================
//  Setup & loop
// ============================================================================
uint32_t lastDht = 0, lastTx = 0;

void setup() {
#if DEBUG
  Serial.begin(115200);
#endif
  pinMode(LED_KEBAKARAN, OUTPUT);
  pinMode(LED_PEMADAM, OUTPUT);
  pinMode(DHTPIN, INPUT_PULLUP);
  uint32_t powerOn = millis();          // datasheet DHT22: tunggu >= 1 s

  // Uji LED saat boot
  digitalWrite(LED_KEBAKARAN, HIGH); digitalWrite(LED_PEMADAM, HIGH);

  Wire.begin();
  oledInit();
  oledLine(0, "RIMBAWASPADA N2");
  oledLine(2, "Uji LED + init LoRa");

  while (!loraSetup()) {
    oledLine(2, "LoRa GAGAL!");
    oledLine(3, "Cek SPI & GND");
    delay(2000);
  }

  randomSeed(analogRead(PA1) ^ (NODE_ID * 7919UL));
  for (uint8_t i = 0; i < DUP_SIZE; i++) seen[i].used = false;

  while (millis() - powerOn < 2000) {}
  digitalWrite(LED_KEBAKARAN, LOW); digitalWrite(LED_PEMADAM, LOW);

  oledFillPage(2, 0); oledFillPage(3, 0);
  drawHeader();
  oledFillPage(1, 0x08);
  oledLine(2, "Suhu       Lembab");
  oledFillPage(5, 0x10);
  drawStatus("LoRa siap 922MHz", "Menunggu data...");

  stateSince = millis();
  lastDht = millis() - DHT_INTERVAL;
  lastTx  = millis() - TX_INTERVAL + 7000 + NODE_ID * 1000UL;
}

void loop() {
  int size = LoRa.parsePacket();
  if (size > 0) handleIncoming(size);

  updateStateMachine();
  serviceAlert();

  if (millis() - lastDht >= DHT_INTERVAL) {
    lastDht = millis();
    readSensor();
    drawSensor();
  }

  if (millis() - lastTx >= TX_INTERVAL) {
    lastTx = millis() - random(0, 1500);
    sendTelemetry();
  }
}
