# Yol Hasarı Bildirim ve Takip Sistemi

Haritadan konum seçerek yol hasarı bildirmeyi, fotoğrafı incelemeyi ve onarıma kadar durumu takip etmeyi sağlayan Türkçe bir demo. Kullanıcı bir fotoğraf ve konum gönderir. Yetkili fotoğrafı, konum kontrollerini ve model önerilerini değerlendirip bildirimin durumunu günceller. Kullanıcı her değişiklikte e-posta alır.

**React · Leaflet · Node.js · PostGIS · Redis · BullMQ · Python · Docker Compose**

[Hızlı başlangıç](#hızlı-başlangıç) · [Uygulama akışı](#bildirim-nasıl-işlenir) · [Model seçenekleri](#fotoğraf-analizi) · [İşletim ve doğrulama kılavuzu](docs/OPERATIONS.md)

## Kim ne yapabilir?

| Rol | İşlemler |
| --- | --- |
| **Kullanıcı** | Kayıt olur, konumu haritada işaretler, fotoğraf yükler ve kendi bildirimlerini takip eder. |
| **Yetkili** | Gelen bildirimleri inceler, temiz fotoğrafı indirir, gerekçe ekler ve durum değiştirir. |
| **Admin** | Yetki alanını haritada çizer, doğrulanmış kullanıcılara yetkili rolü verir veya geri alır ve denetim günlüğünü görüntüler. Yetkili işlemlerini de yapabilir. |

Kullanıcı ve yetkili girişinde e-posta OTP’si kullanılır. İlk admin, boş veritabanında `ADMIN_EMAIL` ve `ADMIN_PASSWORD` ile oluşturulur ve e-posta ile parolasıyla doğrudan giriş yapar. Giriş ekranındaki **Şifremi unuttum** akışı, e-posta alabilen doğrulanmış hesaplara kod gönderir. Rol ve kayıt erişimi her korumalı istekte sunucuda denetlenir.

## Mimari

```mermaid
flowchart LR
  U["Kullanıcı, yetkili, admin"] -->|HTTPS| W["Nginx ve ModSecurity"]
  W --> R["Web sunucusu, React ve Leaflet"]
  R -->|API istekleri| A["Node.js API"]
  A <--> P[("PostgreSQL ve PostGIS")]
  A <--> Q[("Redis ve BullMQ")]
  P <--> J["Fotoğraf ve bildirim işçisi"]
  Q <--> J
  J --> C["ClamAV"]
  J --> M["Python model servisi"]
  A --> E["Mailpit veya SMTP"]
  J --> E
  A -. API metrikleri .-> G["Prometheus ve Grafana"]
  J -. İşçi metrikleri .-> G
```

PostGIS, seçilen noktanın admin tarafından çizilen poligonun içinde veya sınırında olduğunu kontrol eder. PostgreSQL bildirimleri, fotoğrafları, durum geçmişini ve e-posta gönderim kuyruğunu tutar. Redis oturumları ve BullMQ işlerini taşır. Yapay zekâ ayrı bir Python servisinde çalışır.

## Hızlı başlangıç

**Gerekenler** Docker Desktop veya Docker Engine ve Compose v2. Aşağıdaki Windows örneğinde PowerShell 7.4 veya üstü kullanılır. Komutları depo kökünde, `compose.yaml` dosyasının bulunduğu klasörde çalıştırın.

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File .\ops\init-demo.ps1
notepad .env
```

Betik `.env` dosyasını ve yerel HTTPS sertifikasını oluşturur. Mevcut ayarları üzerine yazmadan yeniden çalıştırılabilir. İlk başlatmadan önce `ADMIN_EMAIL` ve `ADMIN_PASSWORD` değerlerini kontrol edin. Seed, mevcut admin hesabını sonraki başlatmalarda güncellemez. İlk açılışta Docker imajları, ClamAV imzaları ve model ağırlıkları indirilebilir.

```powershell
docker compose config --quiet
docker compose build api web model
docker compose up -d
docker compose ps
curl.exe --fail --show-error --cacert .\tls\server.crt https://localhost:8443/api/health
```

Sağlık kontrolünün beklenen yanıtı `{"ok":true}`. Yerel sertifika için tarayıcınızda güven ayarı gerekebilir.

| Ekran | Adres | Kullanım |
| --- | --- | --- |
| Uygulama | [localhost:8443](https://localhost:8443/) | Bildirim gönderme, takip, inceleme ve admin işlemleri |
| Mailpit | [127.0.0.1:8025](http://127.0.0.1:8025) | Demo OTP ve durum e-postalarını okuma |
| Sistem metrikleri | [Grafana · Yol Hasarı](http://127.0.0.1:3001/d/road-demo) | API gecikmesi, 5xx oranı, işçi ve kuyruk durumu |
| Olay izleme | [Grafana · Güvenlik Olayları](http://127.0.0.1:3001/d/road-security) | Alloy ve Loki üzerinden WAF olayları ve Wazuh alarmları |

Grafana kullanıcı adı `admin`, parolası `.env` içindeki `GRAFANA_PASSWORD`. Wazuh alarm akışını da başlatmak için `docker compose --profile wazuh up -d wazuh` kullanın.

### İlk bildirimi deneyin

1. Admin olarak giriş yapın. **Yetki alanı** haritasında en az üç köşe seçip alanı kaydedin.
2. Normal kullanıcı hesabı oluşturun. Varsayılan SMTP ayarlarıyla OTP’yi Mailpit’ten alın.
3. Bir JPEG veya PNG yükleyin ve poligon içindeki konumu işaretleyin. Dosya sınırı **8 MiB**.
4. Takip numarasıyla durumu izleyin. Yetkili veya admin olarak **İncelemede** durumundaki bildirimi açın ve gerekçesiyle güncelleyin.

## Bildirim nasıl işlenir?

```mermaid
flowchart TD
  A["Konum, açıklama ve fotoğraf"] --> B{"Yetki alanı içinde mi?"}
  B -->|Hayır| C["Yetki alanımız dışında"]
  B -->|Evet| D["Alındı ve fotoğraf karantinada"]
  D --> E{"ClamAV taraması temiz mi?"}
  E -->|Zararlı veya tarama tamamlanamadı| F["Reddedildi, indirme kapalı"]
  E -->|Temiz| G{"Var olan EXIF alanı uyuşmuyor mu?"}
  G -->|Evet| F
  G -->|Hayır| H["Meta verileri kaldırılmış JPEG ve model analizi"]
  H --> I["İncelemede"]
  I -->|Yetkili reddeder| F
  I -->|Yetkili onaylar| J["Onaylandı"]
  J -->|Onarım kaydedilir| K["Çözüldü"]
```

EXIF GPS veya çekim tarihi eksikse kayıt incelemeye gider. Model hiç aday döndürmese de yetkili fotoğrafı inceleyebilir. Önceki durum, yeni durum, işlemi yapan hesap ve gerekçe denetim kaydına yazılır. Durum değişikliği ile e-posta kuyruğu kaydı aynı veritabanı işlemi içinde oluşturulur.

```mermaid
sequenceDiagram
  actor Y as Yetkili
  participant API as Uygulama API
  participant DB as PostgreSQL
  participant Isci as Bildirim işçisi
  participant Posta as Mailpit veya SMTP
  Y->>API: Yeni durum ve gerekçe
  API->>DB: Durumu, denetim kaydını ve e-posta işini yaz
  DB-->>API: İşlem tamamlandı
  API-->>Y: Durum güncellendi
  Isci->>DB: Gönderilmeyi bekleyen e-postayı al
  Isci->>Posta: Durum bildirimini gönder
  Isci->>DB: Teslimi veya yeniden deneme zamanını kaydet
```

### Fotoğraf analizi

| Ayar | Değer veya varsayılan |
| --- | --- |
| `ROAD_YOLO_MODEL=yolo11s` | Varsayılan. RDD2022 ağırlığı, 640 piksel çıkarım boyutu, %20 güven eşiği. |
| `ROAD_YOLO_MODEL=yolo12s-800` | RDD2022 ağırlığı, 800 piksel çıkarım boyutu, %10 güven eşiği. CPU’da daha fazla işlem gerektirebilir. |
| YOLO sonucu boşsa | SegFormer önce tam kareyi, gerekirse alt bölümü inceler. Aday hasar türü ve model skoru kayda yazılır. |
| `GPS_TOLERANCE_METERS` | 150 metre. |
| `PHOTO_MAX_AGE_HOURS` | 48 saat. Gelecekteki çekim saatleri için 5 dakika tolerans uygulanır. |
| `EXIF_TIMEZONE` | EXIF saat dilimi yoksa `Europe/Istanbul`. |

Ağırlıklar sabit sürümlerden indirilir ve çıkarım Docker içinde yapılır. YOLO model ağırlığının SHA-256 özeti yükleme öncesi doğrulanır. 12 Aralık 2026 tarihli yerel örnekte **YOLO12s-800**, Kayseri fotoğrafında en yüksek **%66 timsah sırtı çatlağı** skoru verdi. Bu, tek fotoğraftaki gözlemdir. [RDD2022 YOLO ağırlıkları](https://huggingface.co/SreekarAditya/yolo-rdd2022-benchmark) · [SegFormer ağırlıkları](https://huggingface.co/onebeans/segformer_crack_detection)

Modeli değiştirirken `.env` içindeki `ROAD_YOLO_MODEL` değerini güncelleyip `docker compose up -d --no-deps --wait model` çalıştırın. Yeni seçim sonraki fotoğraf işlemlerinde kullanılır.

## Temel yapılandırma

| İhtiyaç | `.env` ayarları |
| --- | --- |
| Uygulama adresi | `PUBLIC_ORIGIN` |
| İlk yönetici | `ADMIN_EMAIL`, `ADMIN_PASSWORD` |
| Demo veya gerçek posta | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` |
| SMTP şifreleme | `SMTP_SECURE`, `SMTP_REQUIRE_TLS` |
| İzleme | `GRAFANA_PASSWORD` |
| Fotoğraf analizi | `ROAD_YOLO_MODEL`, `EXIF_TIMEZONE`, `GPS_TOLERANCE_METERS`, `PHOTO_MAX_AGE_HOURS` |
| WAF modu | `WAF_RULE_ENGINE`. Yeni kurulumda `DetectionOnly`. |

Demo varsayılanı Mailpit. Gerçek SMTP’de ayarları sağlayıcınıza göre doldurun. Örneğin STARTTLS kullanan 587 numaralı port için `SMTP_SECURE=false` ve `SMTP_REQUIRE_TLS=true`. Değişiklikten sonra `docker compose up -d --no-build api worker` çalıştırın.

`.env`, parolalar ve TLS özel anahtarı yerelde tutulur. Depoda örnek değişkenler [.env.example](.env.example) içinde bulunur. KVKK aydınlatma, açık rıza, çerez ve saklama-imha metinleri uygulamada taslak olarak yer alır.

## İzleme ve test

Nginx, HTTPS ve **ModSecurity + OWASP CRS** ile HTTP trafiğini işler. **Wazuh** olaylardan alarm üretir. **CrowdSec** günlükleri inceler ve ayrı Linux hostta Firewall Bouncer ile kullanılabilir. **Prometheus ve Grafana** sistem metriklerini, **Alloy ve Loki** ise güvenlik olaylarının özetlerini gösterir. Kurulum ve olay doğrulama ayrıntıları [işletim kılavuzunda](docs/OPERATIONS.md).

```powershell
docker compose exec -T api node --test core.test.mjs
docker compose --profile test run --rm integration
```

Entegrasyon testini **Mailpit ayarlı, test için ayrılmış bir kurulumda** çalıştırın. Sentetik hesaplar ve bildirimler oluşturur, mevcut yetki alanını test poligonuyla değiştirir. Yalnızca admin girişini kontrol etmek için [özel doğrulama betiği](ops/update-admin-login.ps1) kullanılabilir.

| Kontrol | Durum |
| --- | --- |
| Temel bildirim akışı, OTP, rol, temiz fotoğraf ve EXIF | Paylaşılan Windows Docker entegrasyon çalıştırması geçti. |
| EICAR reddi ve tarama arızasında indirme engeli | Windows Compose üzerinde ayrı senaryolarla doğrulandı. |
| WAF engellemesi, Wazuh alarmı ve Atomic telemetri | Windows üzerinde doğrulandı. |
| Prometheus hedefleri ve Grafana sağlık yanıtı | Doğrulandı. Yeni Güvenlik Olayları panosundaki canlı veri ayrıca kontrol edilmeli. |
| Parola sıfırlama ve gerçek SMTP | Kod ve test senaryosu mevcut. Son Docker ve gerçek teslim çıktıları bekleniyor. |
| GitHub Actions, GHCR ve Linux Firewall Bouncer | Yapılandırma ve doğrulama adımları mevcut. Çalıştırma kanıtı bekleniyor. |

[GitHub Actions iş akışı](.github/workflows/ci.yml) lint, birim testleri, entegrasyon, Docker derlemeleri, kod ve bağımlılık taramaları ve koşullu GHCR imaj yayını içerir. GHCR adımı başarılı bir `main` gönderiminde çalışır.

## Depo yapısı

```text
.
├── web/                 React arayüzü ve Nginx web yapılandırması
├── server/              API, PostgreSQL şeması, BullMQ işçisi ve testler
├── model/               Python çıkarım servisi ve model seçimi
├── ops/                 Kurulum, izleme, telemetri ve işletim betikleri
├── docs/OPERATIONS.md   Ayrıntılı komutlar, test senaryoları ve doğrulama kayıtları
├── compose.yaml         Servisler, ağlar, birimler ve profiller
└── .github/workflows/   GitHub Actions
```

Servisleri durdurmak ve veri birimlerini korumak için:

```powershell
docker compose --profile wazuh --profile test --profile atomic down
```
