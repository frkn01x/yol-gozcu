<div align="center">

# 🚧 Yol Gözcü

### Haritadan yol hasarı bildir, fotoğrafı incelet, onarıma kadar takip et

![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![Leaflet](https://img.shields.io/badge/Leaflet-199900?style=for-the-badge&logo=leaflet&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Python](https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white)

![PostGIS](https://img.shields.io/badge/PostGIS-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-DC382D?style=for-the-badge&logo=redis&logoColor=white)
![BullMQ](https://img.shields.io/badge/BullMQ-B91C1C?style=for-the-badge)
![Docker](https://img.shields.io/badge/Docker_Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white)

[Özellikler](#-özellikler) •
[Mimari](#-mimari) •
[Hızlı Başlangıç](#-hızlı-başlangıç) •
[Fotoğraf Analizi](#-fotoğraf-analizi) •
[Güvenlik](#-güvenlik-katmanı) •
[Testler](#-test-ve-doğrulama)

</div>

---

## 📌 Proje Hakkında

**Yol Gözcü**, haritadan konum seçerek yol hasarı bildirmeyi sağlayan Türkçe bir demo uygulamasıdır. Kullanıcı bir fotoğraf ve konum gönderir. Yetkili; fotoğrafı, konum kontrollerini ve model önerilerini değerlendirip bildirimin durumunu günceller. Kullanıcı her değişiklikte e-posta alır.

> [!NOTE]
> Yapay zekâ çıktıları **öneri** niteliğindedir. Bildirimin durumunu yetkili günceller.

---

## ✨ Özellikler

| | Özellik | Açıklama |
|:-:|---|---|
| 📍 | **Haritadan bildirim** | Leaflet haritasında konum işaretleme ve fotoğraf yükleme |
| 🧭 | **Coğrafi yetki alanı** | Adminin çizdiği poligona göre PostGIS ile konum kontrolü |
| 🤖 | **Model destekli analiz** | YOLO ile hasar adayı tespiti, boş sonuçta SegFormer |
| 📷 | **EXIF kontrolleri** | GPS tutarlılığı ve fotoğraf yaşı denetimi |
| 🔐 | **OTP ve rol yönetimi** | E-posta kodu ile giriş, sunucu tarafında yetki denetimi |
| 📨 | **E-posta bildirimleri** | Her durum değişikliğinde kullanıcıya posta |
| 🧾 | **Denetim kaydı** | Kimin, neyi, hangi gerekçeyle değiştirdiği |
| 📊 | **Gözlemlenebilirlik** | Prometheus, Grafana, Loki ve Alloy |

---

## 👥 Roller

| Rol | Yapabildikleri |
|---|---|
| 🙋 **Kullanıcı** | Kayıt olur, konumu haritada işaretler, fotoğraf yükler ve kendi bildirimlerini takip eder. |
| 🦺 **Yetkili** | Gelen bildirimleri inceler, temiz fotoğrafı indirir, gerekçe ekler ve durum değiştirir. |
| 👑 **Admin** | Yetki alanını çizer, doğrulanmış kullanıcılara yetkili rolü verir veya geri alır, denetim günlüğünü görüntüler. Yetkili işlemlerini de yapabilir. |

**Kimlik doğrulama**

- Kullanıcı ve yetkili girişinde **e-posta OTP'si** kullanılır.
- İlk admin, boş veritabanında `ADMIN_EMAIL` ve `ADMIN_PASSWORD` ile oluşturulur ve e-posta ile parolasıyla doğrudan giriş yapar.
- **Şifremi unuttum** akışı, e-posta alabilen doğrulanmış hesaplara kod gönderir.
- Rol ve kayıt erişimi **her korumalı istekte sunucuda** denetlenir.

---

## 🧩 Mimari

```mermaid
flowchart LR
    U(["👤 Tarayıcı"]) -->|HTTPS| N["Nginx<br/>ModSecurity + OWASP CRS"]
    N --> W["React + Leaflet"]
    N --> A["Node.js API"]

    subgraph DATA["Veri katmanı"]
        P[("PostgreSQL<br/>+ PostGIS")]
        R[("Redis")]
    end

    A --> P
    A --> R
    R --> Q["BullMQ İşçisi"]
    Q --> P
    Q --> M["Python Model Servisi<br/>YOLO + SegFormer"]
    Q --> C["ClamAV"]
    Q --> S["SMTP / Mailpit"]
```

| Bileşen | Görevi |
|---|---|
| **React + Leaflet** | Arayüz, harita ve konum seçimi |
| **Node.js API** | Kimlik doğrulama, rol denetimi ve bildirim işlemleri |
| **PostgreSQL + PostGIS** | Bildirimler, fotoğraflar, durum geçmişi, e-posta kuyruğu ve poligon kontrolü |
| **Redis + BullMQ** | Oturumlar ve arka plan işleri |
| **Python servisi** | API'den ayrı çalışan model çıkarımı |
| **Nginx** | HTTPS, web sunumu ve WAF |

---

## 🔄 Bildirim Akışı

```mermaid
sequenceDiagram
    autonumber
    actor K as Kullanıcı
    participant A as API
    participant I as İşçi
    participant M as Model
    actor Y as Yetkili

    K->>A: Fotoğraf + konum
    A->>A: Yetki alanı kontrolü (PostGIS)
    A->>I: İş kuyruğa alınır
    A-->>K: Takip numarası
    I->>I: Zararlı yazılım taraması ve EXIF kontrolü
    I->>M: Fotoğraf analizi
    M-->>I: Aday hasar türü ve skor
    Y->>A: İnceleme, gerekçe ve yeni durum
    A->>A: Denetim kaydı + e-posta kuyruğu
    I-->>K: Durum e-postası
```

**Bilinmesi gerekenler**

- 🧭 Seçilen nokta, poligonun **içinde veya sınırında** olmalıdır.
- 📷 EXIF GPS veya çekim tarihi eksikse kayıt **incelemeye** gider.
- 🔍 Model hiç aday döndürmese de yetkili fotoğrafı inceleyebilir.
- 🧾 Önceki durum, yeni durum, işlemi yapan hesap ve gerekçe denetim kaydına yazılır.
- 🔗 Durum değişikliği ile e-posta kuyruğu kaydı **aynı veritabanı işlemi** içinde oluşturulur.

---

## 🧠 Fotoğraf Analizi

```mermaid
flowchart TD
    F["📷 Fotoğraf"] --> Y["YOLO<br/>RDD2022 ağırlığı"]
    Y --> D{"Aday var mı?"}
    D -->|Evet| K["Hasar türü + model skoru<br/>kayda yazılır"]
    D -->|Hayır| S1["SegFormer<br/>tam kare"]
    S1 -->|Gerekirse| S2["SegFormer<br/>alt bölüm"]
    S1 --> K
    S2 --> K
    K --> H["🦺 Yetkili değerlendirmesi"]
```

### Model seçenekleri

| `ROAD_YOLO_MODEL` | Çıkarım boyutu | Güven eşiği | Not |
|---|:-:|:-:|---|
| `yolo11s` *(varsayılan)* | 640 px | %20 | Standart seçim |
| `yolo12s-800` | 800 px | %10 | CPU'da daha fazla işlem gerektirebilir |

Modeli değiştirmek için `.env` içindeki `ROAD_YOLO_MODEL` değerini güncelleyin ve çalıştırın:

```powershell
docker compose up -d --no-deps --wait model
```

Yeni seçim sonraki fotoğraf işlemlerinde kullanılır.

### Kontrol eşikleri

| Ayar | Varsayılan | Açıklama |
|---|---|---|
| `GPS_TOLERANCE_METERS` | 150 | GPS toleransı (metre) |
| `PHOTO_MAX_AGE_HOURS` | 48 | En fazla fotoğraf yaşı (saat). Gelecekteki çekim saatleri için 5 dakika tolerans vardır. |
| `EXIF_TIMEZONE` | `Europe/Istanbul` | EXIF saat dilimi yoksa kullanılır |

Ağırlıklar sabit sürümlerden indirilir ve çıkarım Docker içinde yapılır. YOLO ağırlığının SHA-256 özeti yükleme öncesi doğrulanır.

> [!TIP]
> 12 Aralık 2026 tarihli yerel örnekte `yolo12s-800`, bir Kayseri fotoğrafında en yüksek **%66 timsah sırtı çatlağı** skoru verdi. Bu tek fotoğraftaki bir gözlemdir, genel başarım ölçümü değildir.

Ağırlık kaynakları: [RDD2022 YOLO](https://huggingface.co/SreekarAditya/yolo-rdd2022-benchmark) · [SegFormer](https://huggingface.co/onebeans/segformer_crack_detection)

---

## 🚀 Hızlı Başlangıç

### Gereksinimler

- Docker Desktop **veya** Docker Engine + Compose v2
- PowerShell 7.4+ (aşağıdaki Windows örneği için)

Komutları depo kökünde, `compose.yaml` dosyasının bulunduğu klasörde çalıştırın.

### 1. Ortamı hazırlayın

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File .\ops\init-demo.ps1
notepad .env
```

Betik `.env` dosyasını ve yerel HTTPS sertifikasını oluşturur. Mevcut ayarların üzerine yazmadan yeniden çalıştırılabilir.

> [!IMPORTANT]
> İlk başlatmadan önce `ADMIN_EMAIL` ve `ADMIN_PASSWORD` değerlerini kontrol edin. Seed, mevcut admin hesabını sonraki başlatmalarda güncellemez.

### 2. Servisleri başlatın

```powershell
docker compose config --quiet
docker compose build api web model
docker compose up -d
docker compose ps
```

İlk açılışta Docker imajları, ClamAV imzaları ve model ağırlıkları indirilebilir.

### 3. Sağlık kontrolü

```powershell
curl.exe --fail --show-error --cacert .\tls\server.crt https://localhost:8443/api/health
```

Beklenen yanıt:

```json
{"ok":true}
```

Yerel sertifika için tarayıcınızda güven ayarı gerekebilir.

### 4. Ekranlar

| Ekran | Adres | Kullanım |
|---|---|---|
| 🖥️ Uygulama | [localhost:8443](https://localhost:8443/) | Bildirim, takip, inceleme ve admin işlemleri |
| 📬 Mailpit | [127.0.0.1:8025](http://127.0.0.1:8025/) | Demo OTP ve durum e-postaları |
| 📊 Sistem metrikleri | [Grafana · Yol Hasarı](http://127.0.0.1:3001/d/road-demo) | API gecikmesi, 5xx oranı, işçi ve kuyruk durumu |
| 🛡️ Olay izleme | [Grafana · Güvenlik Olayları](http://127.0.0.1:3001/d/road-security) | WAF olayları ve Wazuh alarmları |

Grafana kullanıcı adı `admin`, parolası `.env` içindeki `GRAFANA_PASSWORD` değeridir.

---

## 🎬 Demoyu Deneyin

1. **Admin** olarak giriş yapın. Yetki alanı haritasında en az üç köşe seçip alanı kaydedin.
2. Normal bir **kullanıcı** hesabı oluşturun. Varsayılan SMTP ayarlarıyla OTP'yi Mailpit'ten alın.
3. Bir **JPEG veya PNG** yükleyin (en fazla 8 MiB) ve poligon içindeki konumu işaretleyin.
4. Takip numarasıyla durumu izleyin.
5. Yetkili veya admin olarak *İncelemede* durumundaki bildirimi açın ve gerekçesiyle güncelleyin.

---

## 🔧 Yapılandırma

| İhtiyaç | `.env` ayarları |
|---|---|
| Uygulama adresi | `PUBLIC_ORIGIN` |
| İlk yönetici | `ADMIN_EMAIL`, `ADMIN_PASSWORD` |
| Posta sunucusu | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` |
| SMTP şifreleme | `SMTP_SECURE`, `SMTP_REQUIRE_TLS` |
| İzleme | `GRAFANA_PASSWORD` |
| Fotoğraf analizi | `ROAD_YOLO_MODEL`, `EXIF_TIMEZONE`, `GPS_TOLERANCE_METERS`, `PHOTO_MAX_AGE_HOURS` |
| WAF modu | `WAF_RULE_ENGINE` (yeni kurulumda `DetectionOnly`) |

Demo varsayılanı Mailpit'tir. Gerçek SMTP için ayarları sağlayıcınıza göre doldurun. Örneğin STARTTLS kullanan 587 portu için `SMTP_SECURE=false` ve `SMTP_REQUIRE_TLS=true`. Değişiklikten sonra:

```powershell
docker compose up -d --no-build api worker
```

> [!CAUTION]
> `.env`, parolalar ve TLS özel anahtarı yalnızca yerelde tutulmalıdır. Örnek değişkenler [.env.example](https://github.com/frkn01x/yol-gozcu/blob/main/.env.example) dosyasındadır.

KVKK aydınlatma, açık rıza, çerez ve saklama-imha metinleri uygulamada **taslak** olarak yer alır.

---

## 🔒 Güvenlik Katmanı

| Araç | Rolü |
|---|---|
| **ModSecurity + OWASP CRS** | Nginx üzerinde web uygulama güvenlik duvarı |
| **ClamAV** | Yüklenen dosyalarda zararlı yazılım taraması |
| **Wazuh** | Olaylardan alarm üretimi |
| **CrowdSec** | Günlük analizi, ayrı Linux hostta Firewall Bouncer desteği |
| **Alloy + Loki** | Güvenlik olayı özetlerinin toplanması ve gösterimi |

> [!WARNING]
> WAF yeni kurulumda `DetectionOnly` modundadır: olayları kaydeder, istekleri engellemez.

Wazuh alarm akışını başlatmak için:

```powershell
docker compose --profile wazuh up -d wazuh
```

Kurulum ve olay doğrulama ayrıntıları [işletim kılavuzundadır](https://github.com/frkn01x/yol-gozcu/blob/main/docs/OPERATIONS.md).

---

## 🧪 Test ve Doğrulama

```powershell
docker compose exec -T api node --test core.test.mjs
docker compose --profile test run --rm integration
```

> [!WARNING]
> Entegrasyon testini yalnızca Mailpit ayarlı, **test için ayrılmış** bir kurulumda çalıştırın. Sentetik hesaplar ve bildirimler oluşturur, mevcut yetki alanını test poligonuyla değiştirir.

Yalnızca admin girişini kontrol etmek için [özel doğrulama betiği](https://github.com/frkn01x/yol-gozcu/blob/main/ops/update-admin-login.ps1) kullanılabilir.

| Kontrol | Durum |
|---|---|
| Temel bildirim akışı, OTP, rol, temiz fotoğraf ve EXIF | ✅ Paylaşılan Windows Docker entegrasyon çalıştırması geçti |
| EICAR reddi ve tarama arızasında indirme engeli | ✅ Windows Compose üzerinde ayrı senaryolarla doğrulandı |
| WAF engellemesi, Wazuh alarmı ve Atomic telemetri | ✅ Windows üzerinde doğrulandı |
| Prometheus hedefleri ve Grafana sağlık yanıtı | ✅ Doğrulandı (Güvenlik Olayları panosundaki canlı veri ayrıca kontrol edilmeli) |
| Parola sıfırlama ve gerçek SMTP | ⏳ Kod ve test senaryosu mevcut, son Docker ve gerçek teslim çıktıları bekleniyor |
| GitHub Actions, GHCR ve Linux Firewall Bouncer | ⏳ Yapılandırma ve doğrulama adımları mevcut, çalıştırma kanıtı bekleniyor |

### CI/CD

[GitHub Actions iş akışı](https://github.com/frkn01x/yol-gozcu/blob/main/.github/workflows/ci.yml) şu adımları içerir:

```mermaid
flowchart LR
    A["Lint"] --> B["Birim testleri"] --> C["Entegrasyon"] --> D["Docker derleme"] --> E["Kod ve bağımlılık<br/>taraması"] --> F["GHCR yayını<br/>(koşullu)"]
```

GHCR adımı başarılı bir `main` gönderiminde çalışır.

---

## 📁 Depo Yapısı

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

---

## ⏹️ Servisleri Durdurma

Veri birimlerini koruyarak durdurmak için:

```powershell
docker compose --profile wazuh --profile test --profile atomic down
```

---

<div align="center">

**🚧 Yol Gözcü** · Daha güvenli yollar için bildir, takip et.

[📘 İşletim ve Doğrulama Kılavuzu](https://github.com/frkn01x/yol-gozcu/blob/main/docs/OPERATIONS.md)

</div>
