# Tribaton 4.0 · Görev yönetimi

Tribaton kendi başlattığı yardımcı ajanları yönlendirir. Açık sohbetin modelini veya kullandığın uygulamanın efor ayarını değiştirmez.
Mevcut Codex, Claude ve Gemini bağdaştırıcıları aynı komut satırı motorunu kullanır. Modüller kodla birlikte gelir.
Panel dışarıdan eklenti indirip çalıştırmaz.

## Bir görev hazırla

```text
Goal: Filtrelenen sonuç sayısını liste başlığında göster.
Read: ui/list.js, tests/list.test.js
Edit: ui/list.js, tests/list.test.js
Do not: Veri biçimini değiştirme.
Done when: `node --test tests/list.test.js` geçer.
Report: Değişen davranışı ve kontrol sonucunu bildir.
```

Dosyayı UTF-8 olarak kaydet. Yalnızca onayladığın kontrol komutlarını yaz. Çalıştırma sırasında Tribaton bu komutu kabukta yürütür.

```sh
tribaton plan --brief is.md --kind code
tribaton run filtre --tier auto --kind code --brief is.md
tribaton modules
```

Önizleme ağ çağrısı yapmaz. Yol sayısını, klasörleri, belirtilen dosyaların boyutunu, riskleri, bağımlılıkları ve kontrol bilgisini değerlendirir.
Model adaylarını yapılandırmadan alır. Gerçek seçim sırasında oturum, kota ve uygunluk da denetlenir.
`keep_with_lead` küçük işi mevcut sohbette bitirme önerisidir. Açık bir `run` komutu yine ajan çalıştırır.

- Dar kapsamlı salt okunur listeleme hafif seviyeye uygundur. Ekonomik profil tek dosyalık basit düzenlemelerde otomatik kontrol de ister.
- Belirsiz işler orta seviyeden başlar. Geniş kapsam, mimari ve yüksek risk ağır seviyeye taşır.
- Kalite profilinde ağır seviyenin eşiği 6 puandan 4 puana iner. Puanlar yerel kurallardan gelir. Hatalı sınıflandırma mümkündür.
- Gerekirse `--scope critical` veya `--scope broad` ekle. Elle belirlenen `light`, `medium`, `heavy` seviyeleri otomatik akışa girmez.
- `--effort` açıkça seçildiğinde desteklenen sağlayıcı karşılığı kullanılır. Kontrol başarısız olursa mevcut düzeltme sınırları içinde üst seviye denenebilir.
- Rol talimatları `--kind` ile seçilir. Yardımcı sınırı mevcut üst sınırı aşmaz. Claude dışındaki bazı CLI'larda yardımcı sınırı talimat olarak iletilir.
- Geçmişten seçim varsayılan olarak kapalıdır. Açıldığında aynı çalışma dizini, iş türü, okuma/yazma biçimi ve seviyedeki son 200 kayıt içinde her aday için en az 10 sonuç ve en az %90 doğrulama gerekir. Yalnızca tek denemeli ve ölçülmüş geçmiş karşılaştırılır. Ağır görevlerde bu tercih uygulanmaz.
- Tekrar koruması aynı oturumdaki aynı salt okunur araştırma, belge ve toplu analiz işlerine uygulanır. Aktif işin kimliği `duplicate_of` alanında döner. Engellenen ikinci çağrı başarısız koduyla çıkar. Önceki çıktılar otomatik kabul edilmez.

## Çalışırken ayar değiştir

Ayarlar ekranında ana anahtar, profiller, proje istisnaları, modüller, tüketim ve önceki ayara dönme seçeneği bulunur.
Görev ayrıntısında seçim gerekçesi, ayar sürümü ve deneme başına model görünür.

1. Sunucu değişikliği önce inceler. İlgili aktif veya sıradaki işleri gösterir.
2. **Bitince uygula** bu işleri bekler. Bu arada başlayan işler mevcut ayarları alır. Bekleyen tek bir değişiklik tutulur.
3. **Zorla uygula** onaydan sonra yeni görevlerde hemen geçerli olur. Mevcut süreçler kesilmez. Eski ve yeni paralellik ayarları geçici olarak birlikte çalışabilir.
4. **Beklemeyi iptal et** kayıtlı ayarı korur. **Önceki ayara dön** en son uygulanan ayarı geri getirir.
5. Sürüm çakışırsa güncel durumu kontrol edip değişikliği tekrarla. Bekleyen değişiklik iş çıkışında, sonraki ayar okumasında veya yeni iş kabulünde değerlendirilir.

```sh
tribaton modules --profile balanced
tribaton modules --profile quality --directory .
tribaton modules --profile inherit --directory .
tribaton modules --disable helpers
tribaton modules --enable helpers --force --confirm
tribaton modules --cancel --confirm
tribaton modules --activate --confirm
tribaton modules --rollback
```

Bunlar ayrı örneklerdir. Dizin istisnası tam çalışma dizinine uygulanır. Tek seferlik `--profile` önceliklidir.
Ana anahtar kapandığında otomatik işlerin uzman rolü, kısa devir, yardımcı sınırı, öğrenme ve tekrar koruması kapanır.
Otomatik seçim orta seviyeyi kullanır, yüksek riskli kapsam için ağır seviye korunur.
Temel kontroller, bütçe ve çalışma dizini korumaları bağımsızdır. `routing.json` dosyasını dışarıdan düzenlemek sürümlü ayar mekanizmasını kullanmaz.

## Ölçüm ve sınırlar

Panel son 200 kayıttaki görünür tamamlanmış görevleri toplar. Günlük uyarı, kayıt defterinde o gün tamamlanan denemeleri kullanır.
Önbellek okuması sağlayıcı bildirdiğinde gösterilir. Eski işlerde eksik deneme bilgisi yeniden üretilemez.
Ana sohbetin harcaması, abonelik kotası ve gerçek fatura bu toplamdan çıkarılamaz. Günlük uyarı çalışan işi durdurmaz.
Doğrulanan görev başına toplam tokenı, başarısız kontrolleri ve sonradan reddedilen değişiklikleri denk görevlerde karşılaştır.
Eksik ölçümleri sıfır kabul etme. %50 tasarruf ölçülmüş bir sonuç değildir.

## Adaptive routing in brief

Use `plan` for offline tier advice and `run --tier auto` to delegate. Explicit tiers bypass automatic policy.
In Settings, defer behind the listed jobs, cancel the pending change, or confirm immediate activation for new jobs.
Already admitted jobs keep their worker limits and policy. No live process is killed by a module switch.
Usage covers recorded worker attempts only. The daily target is advisory. Compare verified work on equivalent tasks before claiming savings.
