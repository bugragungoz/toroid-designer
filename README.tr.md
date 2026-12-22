<p align="center">
  <img src="src-tauri/icons/icon.svg" width="96" alt="Toroid Designer logosu: açık renkli toroid nüve ve yeşil sarım">
</p>

<h1 align="center">Toroid Designer</h1>
<p align="center"><b>DC-DC dönüştürücüler için demir tozu toroid bobin tasarımı</b> - datasheet modelleri, her adım görünür, rapora hazır grafikler.</p>

<p align="center">
  <a href="README.md">English</a> |
  <b>Türkçe</b>
</p>

<p align="center"><a href="https://github.com/bugragungoz/toroid-designer/releases/latest"><b>Windows kurulum dosyasını indir</b></a></p>

![Toroid Designer: ölçekli nüve çizimi, dönüştürücü şeması ve tasarım kontrolleriyle genel bakış sayfası](docs/screenshot-overview.png)

Toroid Designer, 4 anahtarlı buck-boost (FSBB), buck ya da boost dönüştürücüdeki demir tozu
toroid bobini boyutlandırmak için bir Windows masaüstü uygulamasıdır (Rust hesap motoru, Tauri,
Svelte). Dönüştürücü bir kez girilir; uygulama nüvenin datasheet modellerini tüm Vin-Vout
aralığında çalıştırır ve L, %µ, dalgalanma, tepe akım, akı, kayıplar ve sıcaklık artışını tüm ara
değerleriyle gösterir. Yerleşik kütüphanede 12 Micrometals güç malzemesinin tamamı ve 377 T serisi
toroid parça vardır. Kendi FSBB tasarımımın bobini (2xT90-26, 26 tur) için hesap aracı olarak
başladı; zamanla genel bir araca dönüşmesi hedefleniyor.

> [!WARNING]
> **Hâlâ geliştirme aşamasında.** Sonuçları **yalnızca T90-26 nüvesi (-26 malzeme)** için, tekli
> ve iki istifli olarak; datasheet, kendi el hesabım ve ölçülen AL ile test ettim ve doğruladım.
> Diğer malzeme ve parçalar Micrometals kataloğundan aktarıldı ve kataloğun kendi tablolarıyla
> karşılaştırıldı, ama gerçek nüvelerle denenmedi. Güvendiğiniz her sonucu datasheet ile, önemliyse
> ölçümle kontrol edin.

## Neden var

Toz nüveli bobini elle boyutlandırmak bir döngüdür: L tepe akıma bağlıdır, tepe akım dalgalanmaya,
dalgalanma L'ye; %µ de DC öngerilimle düşer. Nüve, malzeme ya da tur sayısı her değiştiğinde buck
ve boost köşeleri için döngü baştan yapılır, ardından kayıplar ve sıcaklık artışı. Toroid Designer
bu döngüyü elle yapıldığı gibi çalıştırır (ilk adım, yakınsamış sonucun yanında gösterilir) ve
sonuçları doğrudan rapora girebilecek grafiklere döker.

## Neler yapar

- **Genel bakış:** açılış sayfası "bu bobin uygun mu, neye benziyor" sorusunu yanıtlar: geçti /
  kaldı sonucu, sınırlarına göre ana değerler, seçilen nüvenin sarımıyla ölçekli çizimi (her geçiş
  katman katman yerleştirilmiş, katalog renk kodu, kalan delik, ölçüler), seçilen çalışma
  noktasındaki anahtar durumlarıyla güç katı şeması, iL / vL dalga şekli, DC öngerilim eğrisi
  üzerindeki çalışma aralığı ve her kontrol için kullanım çubuğu.
- **PCB & EMI:** bobinin kart üzerindeki manyetik yakın alanı 3B çözülür (sarım tur tur, DC
  öngerilimdeki nüve geçirgenliği, bakır düzlemdeki girdap akımları) ve bobini sürükledikçe
  yeniden çizilir. Kurban döngüde oluşan gerilimi, düşey kesiti ve uzaklığa göre alanı gösterir;
  yatay ve dik montajı, tel uçlarının üç çıkış biçimiyle karşılaştırır. Yalnızca bobinin fsw'deki
  manyetik alanıdır: anahtarlama döngüleri, SW düğümünün elektrik alanı ve ışıma dahil değildir.
- **Projeler:** ad ve notlarla `.toroid` proje dosyaları; kaydet / farklı kaydet / aç, son
  dosyalar, kaydedilmemiş değişiklik işareti, geri al ve yinele. Proje dosyasına çift tıklamak
  dosyayı açar, uygulama zaten açıksa aynı pencerede.
- **Tasarım raporu:** tek parça HTML dosyası (Ctrl+E), A4 olarak PDF'e yazdırılmaya hazır: sonuç,
  tasarım verileri, çizimler, şemalar, çalışma noktaları, grafikler, notlar, yöntem sınırları ve
  kaynaklar.
- **Kütüphane:** tüm parça ve malzemeleri süz ve sırala, herhangi bir parçayı mevcut sarımla
  önizle, yükle ya da karşılaştırmaya ekle. Kenar çubuğunda nüve arama, AWG ve metrik tel
  ön ayarları, girdi kontrolleri.
- **Çalışma noktası:** L0'dan K'ya her adım, iterasyon kaydı ve el hesabı yolu; buck en kötü
  dalgalanma noktası, boost en yüksek akım noktası ve seçilen bir nokta yan yana.
- **Topoloji:** FSBB (Vin ≥ Vout ise buck, değilse boost), yalnız buck ya da yalnız boost. Tüm
  dönüştürücü değerleri ve kabul sınırları değiştirilebilir; rapordaki değerler yalnızca
  varsayılandır.
- **Karşılaştırma:** istenen sayıda tasarım; malzeme, parça, istif sayısı, tur, AL, tel. Hazır
  seçimler aynı nüvede tüm malzemeleri, bir tur aralığını ya da 1-2-3 istifi karşılaştırır. Ipk ve
  OCP çizgileri ve kesişim noktalarıyla L-I ve %µ-I eğrileri, tura göre K, kayıplar ve en iyi
  değeri işaretli metrik tablosu.
- **Nüve bulucu:** her parça ve istif sayısı için iki K sınırını sağlayan en küçük tur, ardından
  kayıp, ΔT, akım yoğunluğu ve sarımın sığması. Bir tıkla sonuç çalışma tasarımına yüklenir.
- **N taraması, Vin-Vout haritası** (K, ΔI, Ipk, H, %µ, Leff, Bpk, kayıplar, ΔT) ve geçti / kaldı
  tablolu **kayıp** sayfası.
- **Sıcaklıklar:** ortam sıcaklığı girdisi; Rdc her çalışma noktasında ortam + sıcaklık artışında
  çözülür (ya da sabit bir bakır sıcaklığında). Nüve sıcaklığı kataloğun 75 °C ısıl yaşlanma
  eşiğiyle, nüve kaybı da bakır kaybıyla (nüvenin bu eşiğe ulaştığı noktalarda, yoksa en sıcak
  noktada) karşılaştırılır; ikisi de notlu bilgi satırı olarak gösterilir.
- **Veri** sayfası: her katsayı kaynak sayfasıyla, model-datasheet karşılaştırmaları.
- **Dışa aktarma:** Ayarlar'da seçilen klasöre tek tıkla, şablondan dosya adıyla
  (`{design}_{chart}_{date}` → `2xT90-26_N26_l-i-curves_2026-11-29.svg`) ya da kaydetme
  penceresiyle. Grafikler SVG ya da PNG (4x'e kadar), tablolar CSV. Dışa aktarılan grafikler beyaz
  rapor stilinde ya da herhangi bir uygulama temasında olabilir.
- **Temalar:** Bugra koyu (varsayılan), Bugra açık ve Monochrome. Dosya ve Yardım menüleri,
  klavye kısayolları (F1) ve elle güncelleme denetimi.
- Kendi malzeme ve nüveleriniz yeniden derlemeden JSON dosyası olarak eklenir.

| PCB & EMI | Karşılaştırma |
|---|---|
| ![PCB & EMI: bobin ve kurban döngüyle kart üzerindeki yakın alan](docs/screenshot-field.png) | ![Karşılaştırma: aynı devrede 2xT90 nüvede yedi Micrometals malzemesi](docs/screenshot-compare.png) |

| Çalışma noktası | Nüve bulucu |
|---|---|
| ![Çalışma noktası: buck, boost ve seçilen nokta yan yana](docs/screenshot-point.png) | ![Nüve bulucu: geçen her parça için hacim ve kayıp](docs/screenshot-finder.png) |

## İndirme

[**Toroid Designer kurulumu**](https://github.com/bugragungoz/toroid-designer/releases/latest)
Releases sayfasında: kullanıcı başına kurulum, yönetici izni gerekmez. Windows 10 ya da 11,
64 bit, WebView2 ile (Windows 11'de hazır gelir). Kurulum dosyası kod imzalı değildir; Windows
SmartScreen uyarı gösterirse "Ek bilgi" ve "Yine de çalıştır" ile devam edilir.

## Model

Bağıntılar, sınırlar ve veri ekleme için [İngilizce README](README.md) ve
doğrulama notları için [docs/VERIFICATION.md](docs/VERIFICATION.md).

## Lisans ve yasal bildirim

Kaynak kod [MIT Lisansı](LICENSE) ile yayımlanır. Copyright (c) 2026 Buğra Güngöz.

- **Bağımsız proje.** Toroid Designer'ın Micrometals, Inc. ya da Texas Instruments Incorporated
  ile bağlantısı yoktur; onlar tarafından onaylanmamış ya da desteklenmemiştir. "Micrometals" ve
  parça adları (örneğin T90-26) sahiplerinin ticari markaları ya da ürün kodlarıdır ve burada
  yalnızca verinin hangi parçaya ait olduğunu belirtmek için kullanılır.
- **Üçüncü taraf belgesi yok.** Depoda ve kurulum dosyasında Micrometals ya da TI kataloğu,
  datasheet'i, uygulama notu, şekli veya metni bulunmaz. Geliştirmede kullanılan PDF'ler
  dağıtılmaz. Yalnızca sayısal bilgiler (boyutlar, AL değerleri, yayımlanmış eğri uydurmalarının
  katsayıları) vardır; her biri okunduğu açık belgenin sayfasına referansla verilir, böylece her
  değer asıl belgeyle karşılaştırılabilir.
- **Asıl belgeyi kullanın.** Yetkili kaynak üreticinin güncel datasheet'idir. Buradaki değerlerde
  aktarma hatası olabilir ya da güncelliğini yitirmiş olabilirler; Micrometals ürünlerini ve
  verilerini haber vermeden değiştirebilir. Datasheet'leri üreticiden edinin.
- **Garanti yok.** Program "olduğu gibi", hiçbir garanti verilmeden sunulur ([LICENSE](LICENSE)).
  Bir hesap yardımcısıdır, mühendislik onayı değildir; tasarımdan ve sonuçların datasheet ve
  ölçümle kontrolünden kullanıcı sorumludur.
- **Talep üzerine kaldırma.** Bir hak sahibi depodaki herhangi bir içeriğin haklarını ihlal
  ettiğini düşünürse [issue açabilir](https://github.com/bugragungoz/toroid-designer/issues);
  içerik incelenir ve haklıysa kaldırılır.
