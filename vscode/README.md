# Tribaton · VS Code durum çubuğu

Tribaton 4.1 veya üstü ve Python 3.9+ gerektirir. Eklenti yerel Tribaton komutlarını kullanır. Bir model çağırmaz ve sohbet metinlerini okumaz. Menüdeki başlıklar Tribaton kayıtlarından gelir.

1. Durum çubuğunda **Tribaton** simgesine tıkla ve **Sohbet seç** komutunu kullan.
2. Başlık, klasör ve kısa kimliği kontrol et. Aynı klasördeki sohbetleri kimlik ayırır. Seçim, VS Code çalışma alanında hatırlanır. Başka bir eklentide sekme değiştirince otomatik değişmez.
3. **Bu sohbette kapat** yeni Tribaton işlerini engeller. Devam eden işler varsa bitmelerini bekleyebilir veya yeni işler için hemen uygulayabilirsin. Tekrar açtığında seçilen profil korunur.
4. **Otomatik** seçeneği proje ve genel profili izler. Ekonomik, Dengeli ve Kalite seçenekleri yalnızca seçilen sohbetin otomatik görevlerini etkiler. Elle seçilen görev seviyesi korunur.
5. **Ayarlara git** Tribaton panelinde seçilen sohbeti açar. Genel ayarlar ayrıca etiketlidir.

Sohbet kimliği vermeyen istemcilerde ortak pencere ve klasör kapsamını ayrıca belirtir. Gerçek sohbet ayrımı için istemciden gelen sabit bir kimlik veya sürece özel TRIBATON_SESSION gerekir. Tribaton, diğer eklentilerin iç ayarlarını veya kendi model seçimlerini değiştirmez.

Yeni sohbette kayıt yoksa o sohbetin ajanından `tribaton session "Başlık"` komutunu çalıştırmasını iste. Başka bir terminal farklı bir kimlik üretebilir.

## Kurulum

VS Code'da **Extensions: Install from VSIX** ile paketi seç. Gerekirse **Developer: Reload Window** komutunu aktif işlerin bitiminde kullan.
Standart kurulum bulunamazsa kullanıcı ayarlarında `tribaton.scriptPath` ve `tribaton.pythonPath` için tam yolları belirt. Güvenilmeyen çalışma alanlarında eklenti devre dışıdır.

Kaynak koddan paketlemek için depo kökünde `python vscode/package_extension.py` çalıştır. Node.js ve npm gereklidir.
