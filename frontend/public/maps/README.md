# Citra peta untuk halaman Simulasi FWI

| File | Isi | Status |
|---|---|---|
| `true-color.jpg` | Sentinel-2 L2A True color, 15 Nov 2026 | ada |
| `ndmi.png` | Citra NDMI dengan **bbox dan ukuran yang sama** dengan true-color | **belum ada, letakkan di sini** |

Selama `ndmi.png` belum ada, hotspot tetap ditampilkan di atas citra true color dan halaman memberi tahu bahwa citra NDMI belum dipasang.

## Membuat ndmi.png dari Sentinel Hub / EO Browser
Pakai area, tanggal, dan ukuran ekspor yang sama dengan citra true color, lalu pilih layer NDMI (Sentinel-2 L2A) dan unduh sebagai PNG.
Rumus: `NDMI = (B8A - B11) / (B8A + B11)` (rentang -1 sampai 1; makin tinggi makin lembap).

Custom script (opsional):
```js
//VERSION=3
function setup(){return{input:["B8A","B11","dataMask"],output:{bands:4}}}
function evaluatePixel(s){
  const v=(s.B8A-s.B11)/(s.B8A+s.B11);
  const c=v<-0.2?[0.8,0.1,0.1]:v<0?[0.95,0.6,0.2]:v<0.2?[0.95,0.9,0.4]:v<0.4?[0.5,0.8,0.5]:[0.1,0.5,0.3];
  return [...c,s.dataMask];
}
```
Nilai NDVI/NDMI numerik per node diisi di halaman Simulasi FWI (dari pembacaan citra) sampai pembacaan otomatis tersedia.
