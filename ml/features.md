Fitur (urutan WAJIB sama di train.py dan backend/src/classifier.js):
1. temperature  (°C)
2. humidity     (%RH)
3. vpd          (kPa) = 0.6108*exp(17.27*T/(T+237.3)) * (1 - RH/100)
4. temp_delta   (°C)  = suhu sekarang - suhu pembacaan sebelumnya pada node yang sama (0 untuk pembacaan pertama)
Label: RENDAH | SEDANG | TINGGI | SANGAT TINGGI
