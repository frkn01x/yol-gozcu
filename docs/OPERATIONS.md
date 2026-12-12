# İşletim ve Doğrulama Kılavuzu

React, Leaflet ve OpenStreetMap ile Türkçe bir yol hasarı bildirim demosu. API Node.js, konum sorguları PostgreSQL/PostGIS, oturumlar ve BullMQ işleri Redis üzerinde çalışır. İlk admin boş veritabanında `.env` üzerinden oluşturulur. Admin, doğrulanmış kullanıcıların yetkili rolünü verir ve geri alır. Yetkili arayüzü rollere göre açılır ve API her korumalı istekte güncel rolü veritabanından okur.

## Mimari

Tarayıcı → HTTPS Nginx / ModSecurity / OWASP CRS → React sunan Nginx → Express API → PostGIS ve Redis. API, bildirim ve orijinal fotoğrafı PostgreSQL içindeki ayrı karantina tablosuna aynı işlemde yazar. İşçi bekleyen bildirimleri BullMQ'ya aktarır. PostgreSQL bekleyen işlerin kaynağıdır. API yeniden başlatılsa da karantina ve iş durumu veritabanında kalır.

İşçi → ClamAV INSTREAM → EXIF denetimi ve JPEG yeniden kodlama → özel Python/YOLO servisi → inceleme. Yalnızca ClamAV'ın olumlu yanıt verdiği, çözümlenebilen ve EXIF uyuşmazlığı bulunmayan kopyalar indirme tablosuna yazılır. Orijinal fotoğraf son işlemle birlikte karantinadan silinir. İndirmeden önce API sahipliği veya yetkili rolünü kontrol eder. JPEG ve PNG kabul edilir. Dosya sınırı 8 MiB, piksel sınırı 24 milyondur. Virüs taraması başarısız olduğunda işçi sınırlı yeniden denemeden sonra bildirimi reddeder ve indirme yolu 404 döner.

Konum için varsayılan EXIF toleransı 150 metredir. Tarih için geçmişe 48 saat, ileriye 5 dakika tolerans uygulanır. Fotoğraf saat dilimi varsa kullanılır. Saat dilimi eksikse `EXIF_TIMEZONE` kullanılır. Mevcut EXIF alanlarından birinin uyuşmaması reddedilir. Eksik veya okunamayan alan, modelin hasar bulamaması veya modelin hata vermesi inceleme gerekçesi olarak görünür. EXIF kullanıcı tarafından değiştirilebilir. Model, SreekarAditya'nın RDD2022 üzerinde eğittiği YOLO11s ağırlığını sabit Hugging Face revizyonundan indirir ve yüklemeden önce SHA-256 özetini doğrular. CPU'da 640 piksel ve 0,20 güven eşiği kullanır. Tür ve güven skoru saklanır. Model kartı ağırlıklar için CC BY 4.0 lisansı belirtir. Model ağırlığı kaynak paketine veya imaja konmaz. Kayseri örneğinde yeni modelin sonucu henüz doğrulanmadı. [Model kartı](https://huggingface.co/SreekarAditya/yolo-rdd2022-benchmark) · [Sabit ağırlık revizyonu](https://huggingface.co/SreekarAditya/yolo-rdd2022-benchmark/blob/885af172a1a1fa4e980627b63bb0b23c43439168/yolo-rdd2022-benchmark/yolo11s_seed0_best.pt)

Bildirim önce **Alındı** durumundadır. Tarama ve kontrollerden sonra **İncelemede** veya **Reddedildi** durumuna geçer. Yetkili ya da admin incelemedeki kaydı **Onaylandı** ya da **Reddedildi** olarak günceller, onaylanan kaydı **Çözüldü** durumuna geçirir. Durum, denetim kaydı ve e-posta outbox kaydı aynı PostgreSQL işlemiyle yazılır. SMTP'ye gönderim yeniden denenir. SMTP teslim alındıktan hemen sonra işçi kesilirse aynı bildirim e-postası tekrarlanabilir. Yetki alanının sınırı kapsama dahildir. Alan tanımsızsa veya nokta poligon dışındaysa API 422 ve **Yetki alanımız dışında** yanıtını döndürür.

Normal kullanıcı ve yetkili için uygulama kayıt ve girişte altı haneli e-posta OTP'si üretir. Doğrulanmış admin hesabı mevcut e-posta ve parolasıyla doğrudan giriş yapar. Sunucu admin rolünü veritabanından okur. Redis oturumu başarılı kimlik doğrulama sonrasında yeni oturum kimliğiyle kurulur. Her kod beş dakika geçerlidir, beş hatalı denemeden sonra kullanılamaz ve tek kullanımlıktır. PostgreSQL'de gizli anahtarlı HMAC saklanır. Parolalar Argon2id ile saklanır. Oturum çerezi Secure, HttpOnly ve SameSite=Lax özniteliklerini taşır. Durum değiştiren istekler aynı origin ve oturuma bağlı CSRF belirteci gerektirir. Redis limitleri, girdi şemaları, parametreli SQL, Helmet ve Nginx başlıkları uygulanır.

Prometheus API ve işçiyi iç porttan ölçer. Grafana yalnızca host `127.0.0.1:3001` adresinde yayınlanır. CrowdSec Nginx erişim ve API güvenlik günlüklerini okur. Linux hosttaki Firewall Bouncer LAPI kararlarını iptables'a uygular. İsteğe bağlı Wazuh profili, API ve WAF hata günlüklerini alan bağımsız **Wazuh Manager** çalıştırır. Alarmlar `alerts.json` dosyasından okunur. Bu demo için Indexer ve Dashboard kurulumu eklenmedi.

## 1. Windows PowerShell kurulumu

Docker Desktop'ı Linux container modunda ve PowerShell 7.4 veya üstüyle kullanın. İlk açılış ClamAV imzaları, model ve imajlar için internet gerektirir. Aşağıdaki yolu indirdiğiniz veya açtığınız proje klasörüne göre düzenleyin.

```powershell
# Depo kokunde calistirin.
pwsh -NoProfile -ExecutionPolicy Bypass -File .\ops\init-demo.ps1
notepad .env
```

İlk başlatmadan önce `ADMIN_EMAIL` değerini belirleyin. Üretilen `ADMIN_PASSWORD` değerini kullanabilir veya en az 14 karakterli bir değer seçebilirsiniz. Sonradan `.env` değişikliği mevcut admin hesabını güncellemez. Varsayılan SMTP yerel Mailpit'tir. Gerçek SMTP için `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_USER`, `SMTP_PASSWORD` ve TLS seçeneklerini düzenleyin. Genellikle 587 için `SMTP_SECURE=false` ve `SMTP_REQUIRE_TLS=true`, 465 için `SMTP_SECURE=true` kullanılır. Gerçek SMTP doğrulamasını ayrı bir test ortamında yapın.

```powershell
docker compose --profile test --profile wazuh config --quiet
docker compose build api web model
docker compose up -d
docker compose ps -a
docker compose logs --tail 60 api worker clamav model waf
curl.exe --fail --show-error --cacert tls/server.crt https://localhost:8443/api/health
```

Beklenen sağlık yanıtı `{"ok":true}`. Başlatma sürüyorsa `docker compose ps -a` ve log komutunu tekrarlayın. Test sertifikası sadece localhost içindir. Sağlık isteği sertifika dosyasıyla doğrulanır. Tarayıcıda demo sertifikası için yerel güven ayarı gerekebilir. Ana ekran [HTTPS demo](https://localhost:8443), OTP ve durum e-postaları [Mailpit](http://127.0.0.1:8025), paneller [Grafana](http://127.0.0.1:3001) üzerinden açılır. Grafana kullanıcısı `admin`, şifresi `GRAFANA_PASSWORD` değeridir. Admin olarak giriş yaptıktan sonra haritada en az üç köşeyle yetki alanını kaydedin. Demo hesapları için gerçek kişisel veri kullanmadan kullanıcı kaydı ve bildirim akışını deneyebilirsiniz.

## 2. Uygulama, ClamAV ve model doğrulaması

Bu senaryo özel demo veritabanına test hesapları ve bildirimler yazar ve **mevcut yetki alanını değiştirir**. SMTP Mailpit olmalı. Test, modelin hazır olmasını bekler. Windows antivirüsü için EICAR örneği hosta dosya olarak yazılmaz. Test, standart diziyi test konteynerinin belleğinde oluşturur.

```powershell
docker compose exec -T api node --test core.test.mjs
docker compose --profile test run --rm integration
docker compose logs --tail 100 api worker clamav model
```

Beklenen son satır `PASS TLS, CSRF, OTP replay/attempts, role revocation, jurisdiction, quarantine, ClamAV, EXIF, photo authorization, audit and mail`. Senaryo HTTP tür denetimine EICAR gönderip 415, ham örneği doğrudan ClamAV'a gönderip `infected`, işçi karantinasına aynı standart örneği enjekte edip indirmede 404 arar. Temiz PNG'nin taranmasını, incelemeye gitmesini ve meta verisiz JPEG olarak indirilmesini doğrular. Boş görüntünün model yanıtı, eski EXIF tarihinin reddi, başka kullanıcının dosyasına erişimin engellenmesi, yetki geri alma, OTP tekrar ve deneme sınırı, audit ve SMTP de kontrol edilir. Pozitif hasar tespiti ve EXIF GPS için ayrıca izinli bir gerçek fotoğrafla eşik içi ve dışı konumu deneyin. Görüntünün çekim saati ve modelin döndürdüğü sınıf/skoru kayda alın.

Taramanın tamamlanamadığı durumda erişimin kapalı kalmasını doğrulamak için işçi çalışırken ClamAV'ı geçici durdurun. Bu adım sentetik test yığını içindir.

```powershell
docker compose stop clamav
$env:TEST_SCAN_FAILURE = '1'
try {
    docker compose --profile test run --rm --no-deps integration
    if ($LASTEXITCODE -ne 0) { throw 'Taramaya erişilememe testi başarısız.' }
} finally {
    Remove-Item Env:TEST_SCAN_FAILURE -ErrorAction SilentlyContinue
    docker compose start clamav
}
```

Beklenen sonuç `PASS incomplete scan is inaccessible`. Yeniden denemeler birkaç tur sürer. ClamAV tekrar sağlıklı olana kadar yeni test yüklemesi yapmayın.

## 3. WAF, Wazuh ve metrikler

WAF varsayılanı `DetectionOnly`. Yerel demoda `.env` içindeki `WAF_RULE_ENGINE=On` ayarı, WAF yeniden oluşturulunca CRS engellemesini açar. Üretim için yanlış pozitif doğrulamaları ayrıca tamamlanmalıdır. Aşağıdaki zararsız deneme User-Agent içermeyen bir sağlık isteği yapar. DetectionOnly modunda 200 beklenir. CRS sürümü ilgili kuralı çalıştırıyorsa günlükte sağlık isteğine ait uyarı görülür. Çıktıda yalnızca HTTP sonucunu görmek kural tespitini kanıtlamaz.

```powershell
curl.exe --show-error --cacert tls/server.crt -H 'User-Agent:' -i https://localhost:8443/api/health
docker compose exec -T waf sh -c 'tail -n 60 /security/waf-audit.log'
docker compose exec -T waf sh -c 'tail -n 30 /security/waf-error.log'
docker compose exec -T waf nginx -T 2>&1 | Select-String 'modsecurity|access_log'
```

Üretim öncesi temsili geçerli kayıt, OTP, normal fotoğraf yükleme ve indirme, Türkçe metin, poligon ve durum güncelleme trafiğini DetectionOnly modunda kaydedin. Bu geçerli isteklerin ihlal kayıtlarını CRS kural kimliği ve istek bağlamıyla inceleyin. Gerekli dar kapsamlı ayarları hazırlayın, aynı geçerli trafikle ayrı deneme ortamında 403 oluşmadığını doğrulayın. Onaydan sonra deneme ortamının `.env` dosyasında `WAF_RULE_ENGINE=On` kullanıp WAF'ı yeniden oluşturun ve geçerli akışları bir kez daha kontrol edin. Başarısızlıkta `WAF_RULE_ENGINE=DetectionOnly` ayarına dönüp WAF'ı yeniden oluşturun. Kayıtlarda hassas istek parçaları yer alabileceğinden erişim ve saklama politikasını gerçek veri öncesinde belirleyin. [Resmî CRS konteyner ayarları](https://github.com/coreruleset/modsecurity-crs-docker)

```powershell
docker compose --profile wazuh up -d wazuh
docker compose --profile wazuh logs --tail 50 wazuh
docker compose --profile wazuh exec -T wazuh sh -c 'grep -E "Analyzing file|ERROR" /var/ossec/logs/ossec.log | tail -n 20'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ops\test-wazuh.ps1
docker compose --profile wazuh exec -T wazuh sh -c 'tail -n 8 /var/ossec/logs/alerts/alerts.json'
```

Log collector'ın `app.jsonl` dosyasını açmasını bekleyin. Betik benzersiz istek kimliği taşıyan bir HTTPS isteği ile gerçek CSRF reddi üretir ve **110100** alarmında aynı kimliği ve `csrf_denied` olayını arar. Çalışan profil sonrasında EICAR işçi testi **110101**, WAF hata günlüğü kural eşleşmesi **110102** için ek gözlem sağlar.

```powershell
docker compose exec -T prometheus promtool check config /etc/prometheus/prometheus.yml
docker compose exec -T prometheus wget -qO- http://localhost:9090/api/v1/targets
docker compose port grafana 3000
docker compose exec -T crowdsec cscli metrics
docker compose exec -T crowdsec cscli alerts list
docker compose logs --tail 80 crowdsec prometheus grafana
```

Grafana'da **Yol Hasarı** panosunda 5xx oranı, p95 gecikme, worker durumu, kuyruk durumları ve işçi hataları yer alır. İşçi durdurulup başlatıldığında hedef ve worker panellerindeki değişimi gözleyin. `docker compose port grafana 3000` sonucunun `127.0.0.1:3001` olduğunu kaydedin.

**Güvenlik Olayları** panosu WAF engellemeleri ve uyarıları ile Wazuh alarmlarını gösterir. Alloy dosyaları salt okunur takip eder. Loki'ye yalnızca olay tipi, kural numarası, alarm seviyesi ve varsa korelasyon kimlikleri gönderilir. Ham günlük içeriği, IP ve istek gövdeleri bu panoya aktarılmaz. Loki'deki özetler için 7 günlük saklama ayarı vardır. İlk çalıştırmada yalnızca yeni satırlar toplanır.

```powershell
docker compose --profile wazuh up -d wazuh loki alloy grafana
docker compose logs --tail 40 loki alloy grafana
```

Grafana'da [Güvenlik Olayları](http://127.0.0.1:3001/d/road-security) panosunu açın. WAF `On` modundaysa `curl.exe --show-error --cacert '.\tls\server.crt' -i -X PROPFIND 'https://localhost:8443/api/health'` komutuyla zararsız bir yöntem denetimi yapın. WAF satırında `blocked`, Wazuh satırında beklenen `rule=31333` ve aynı `transaction` değerini karşılaştırın. Yeni panonun Docker çalışma zamanı ve canlı veri kontrolü henüz yapılmadı.

### Atomic Red Team ile konteyner içi telemetri kontrolü

`atomic` profili ayrı bir geçici konteynerde Invoke-AtomicRedTeam çalıştırır. İmaj yalnızca yerel `T0000` telemetri tanımını içerir. Konteyner WAF'a ayrılmış iç ağdan tek bir CSRF reddi üretir ve salt okunur Wazuh günlüklerinde aynı istek kimliğini arar. Docker socket'i, uygulama parolaları ve TLS özel anahtarı bu konteynere bağlanmaz.

```powershell
docker compose --profile wazuh --profile atomic up -d waf wazuh
docker compose --profile wazuh --profile atomic run --rm --build atomic
```

Windows Docker çıktısında özel `T0000-2` testi iki kez `HTTP 403 CSRF_DENIED` ve `PASS Atomic telemetry, Wazuh rule 110100` sonuçlarıyla tamamlandı. Her çalıştırmada HTTP ve alarm çıktıları kendi istek kimliğini taşıdı ve çıkış kodu 0 oldu. WAF denetim günlüğünde aynı zaman aralığında iki işlem kaydı görüldü. H bölümleri boş olduğundan bu iki istekte CRS kural uyarısı gözlenmedi. Grafana Explore bölümünde `sum(increase(road_http_requests_total{status="403"}[5m]))` sorgusuyla 403 sayacını gözleyin. Bu çalıştırmalara ait Grafana veya Prometheus sorgu değeri henüz paylaşılmadı. [Invoke-AtomicRedTeam çalıştırıcısı](https://github.com/redcanaryco/invoke-atomicredteam)

## 4. CrowdSec Firewall Bouncer ve Linux host kanıtı

Windows ve Docker Desktop, Linux hostta `DOCKER-USER` zincirinden paket geçtiğinin kanıtı değildir. Aşağıdaki adımları root yetkisi olan bağımsız Linux Docker Engine hostunda uygulayın. Host Docker'ın iptables firewall arka ucunu kullanmalı ve `DOCKER-USER` zinciri bulunmalı. `.env` içindeki `EDGE_BIND` değerini izole test arayüzünün IP adresine ayarlayın. Linux için uygun sertifika ve `PUBLIC_ORIGIN` değerini ayarlayın. CrowdSec paket kaynağını resmî kılavuzla ekleyin. [Linux kurulum kılavuzu](https://docs.crowdsec.net/u/getting_started/installation/linux/) · [Firewall Bouncer ve DOCKER-USER](https://docs.crowdsec.net/u/bouncers/firewall/)

```bash
sudo iptables -S DOCKER-USER
docker compose build api web model
docker compose up -d
read -r -p 'PUBLIC_ORIGIN degeri: ' DEMO_ORIGIN
curl --fail --cacert tls/server.crt "$DEMO_ORIGIN/api/health"
sudo apt install crowdsec-firewall-bouncer-iptables
docker compose exec -T crowdsec cscli bouncers add road-linux
sudoedit /etc/crowdsec/bouncers/crowdsec-firewall-bouncer.yaml.local
sudo systemctl restart crowdsec-firewall-bouncer
sudo systemctl status crowdsec-firewall-bouncer --no-pager
docker compose exec -T crowdsec cscli bouncers list
sudo iptables -nvxL DOCKER-USER --line-numbers
```

`sudoedit` ile açılan dosyaya [örnek ayarları](../ops/linux/crowdsec-firewall-bouncer.yaml.example) ve üretilen anahtarı ekleyin. Anahtarı çıktılara veya repoya eklemeyin. Ayrı bir istemciden 8443'e HTTPS erişiminin önce başarılı olduğunu doğrulayın. İstemcinin kaynak IP'si hosta doğrudan ulaşmalı. Yönetim IP'nizden farklı bir test istemcisi kullanın. CrowdSec hub allowlist'ine giren özel IP'ler otomatik karar üretmeyebilir. Tespit kanıtı için whitelist dışında kalan size ait istemciden sentetik hesapla kısa aralıklarla altı geçersiz giriş yapın. API güvenlik günlüğündeki IP'yi ve `local/road-auth-abuse` kararını eşleştirin.

```bash
docker compose exec -T crowdsec cscli alerts list
docker compose exec -T crowdsec cscli decisions list
read -r -p 'Ayrı test istemcisinin kaynak IPv4 adresi: ' TEST_IP
sudo iptables -nvxL DOCKER-USER --line-numbers
docker compose exec -T crowdsec cscli decisions add --ip "$TEST_IP" --duration 2m --reason road-firewall-smoke
```

Manuel karar firewall yolu için bağımsız bir kontroldür. Bouncer eşitlemesinden sonra **aynı uzak istemciden** HTTPS isteğini yineleyin. Bağlantı başarısız olmalı ve Linux hostta zincir kuralının paket sayacı artmalı. Kararı silip eşitlemeden sonra istemcinin erişimi yeniden kazandığını kaydedin.

```bash
sudo iptables -nvxL DOCKER-USER --line-numbers
sudo ipset list -name
docker compose exec -T crowdsec cscli decisions delete --ip "$TEST_IP"
sudo journalctl -u crowdsec-firewall-bouncer --since '10 minutes ago' --no-pager
```

Çıktıda host Docker arka ucu, kural zinciri, karar nedeni, önce/sonra sayaç ve istemci sonucu birlikte bulunmalı. IPv6 yayınlanacaksa IPv6 zinciri ve ayrı uzak IPv6 istemcisiyle aynı deneyi yapın.

## 5. CI/CD ve durdurma

GitHub Actions, Node sözdizimi denetimi, birim testleri, Vite build, Python lint, npm/pip bağımlılık taraması, entegrasyon, Wazuh, Docker build, Gitleaks, CodeQL ve Trivy adımları içerir. Başarılı `main` push'unda sunucu, web ve model imajları aynen taranan sürüm ve commit SHA etiketi ile GHCR'a gönderilir. CodeQL için repo erişim ve Code Security ayarlarının uygun olması gerekir. Uzak hosta otomatik dağıtım yapılmaz. Kurulum sonrası aynı SHA'ya ait imajlar `SERVER_IMAGE`, `WEB_IMAGE` ve `MODEL_IMAGE` ile seçilip `docker compose pull api web model` ve `docker compose up -d --no-build` ile başlatılabilir.

```powershell
docker compose --profile wazuh --profile test ps -a
docker compose --profile wazuh --profile test logs --tail 100
docker compose --profile wazuh --profile test down
```

Bu durdurma komutu Compose veri birimlerini korur. Günlük veya test çıktısı paylaşmadan önce e-posta adreslerini, OTP'leri, erişim anahtarlarını ve gerçek IP'leri maskeleyin. `.env` ve TLS dosyaları Git dışında tutulur. Paket kilit dosyaları bu teslimde oluşturulmadı. npm kurulumları ve pip çözümleme, belirtilen sürüm kısıtlarıyla CI sırasında yapılır.

## KVKK taslakları

Aydınlatma metni kayıt ekranında ve alt bölümde yer alır. Açık rıza ayrı bir taslak olarak gösterilir ve demo rıza toplamaz. Çerez ve saklama-imha taslakları uygulamanın alt bölümündedir. Veri sorumlusu, hukuki sebepler, alıcılar, aktarım ve süreler doldurulacak alanlardır. Gerçek veriye geçmeden önce veri envanteriyle tamamlayın. Taslak politikada belirtilen otomatik karantina temizliği teknik işlem sonundadır. Diğer veri kategorileri için süreler ve otomatik imha işi henüz tanımlı değildir. [KVKK aydınlatma rehberi](https://kvkk.gov.tr/SharedFolderServer/CMSFiles/a569a068-c079-4189-b134-f57bc727af7d.pdf) · [KVKK çerez rehberi](https://kvkk.gov.tr/SharedFolderServer/CMSFiles/fb193dbb-b159-4221-8a7b-3addc083d33f.pdf)

## Teslimde doğrulama durumu

| Bileşen | Kanıt / durum |
| --- | --- |
| Node kaynak dosyaları | Yerelde `node --check` başarılı. |
| OTP HMAC, dosya imzası, durum grafiği | Yerelde üç birim testi geçti. |
| PowerShell hazırlığı, TLS dosyası, Wazuh ve Grafana dosya biçimleri | Hazırlık betiği yerelde geçici dizinde çalıştı. Üretilen altı gizli alanın biçimi, sertifikanın localhost ve 127.0.0.1 SAN değerleri ve özel anahtar eşleşmesi kontrol edildi. PowerShell sözdizimi, Wazuh XML ve Grafana JSON ayrıştırıldı. |
| React, Leaflet, KVKK ekranları | Paylaşılan Windows çıktısında Vite build ve web imajı oluşturma başarılı. Giriş ekranı tarayıcıda açıldı ve kullanıcı yeni fotoğraf bildirimi gönderdi. |
| Compose ve imaj oluşturma | Paylaşılan Windows çıktısında Compose yapılandırma kontrolü ve API, web, model imajları başarılı. PostgreSQL, Redis ve ClamAV ilk durum çıktısında sağlıklı. |
| PostgreSQL/PostGIS, ilk admin, rol verme ve geri alma, oturum, CSRF, OTP, Argon2id, Redis | Windows Compose entegrasyon senaryosu geçti. |
| Mailpit, gerçek SMTP, outbox, audit | Mailpit durum e-postaları ve denetim kaydı entegrasyonda doğrulandı. Gerçek SMTP teslimi bekliyor. |
| BullMQ, karantina, ClamAV, EICAR, temiz dosya indirme ve tarama arızası | EICAR reddi, temiz dosya indirme ve indirme yetkisi entegrasyonda doğrulandı. Ayrı senaryoda ClamAV durdurulduğunda taraması tamamlanamayan dosyanın indirilemediği doğrulandı ve ClamAV yeniden başlatıldı. |
| EXIF, model ve metadata temizliği | Eksik, eski ve eşik dışı EXIF, eşleşen GPS ve temiz JPEG metadata kontrolü entegrasyonda geçti. YOLO12s 800 piksel seçeneğiyle 12 Aralık 2026 örneğinde pozitif tespit görüldü. |
| Nginx, HTTPS, ModSecurity ve CRS | Windows çıktısında demo sertifikasıyla HTTPS sağlık isteği 200 döndü. Ayrı kontrollü POST isteği CRS 920180 uyarısı olarak denetim günlüğüne yazıldı ve API'ye ulaştı. Sağlık isteği için aynı isteğe ait bir CRS uyarısı görülmedi. Üretim öncesi yanlış pozitif deneyi bekliyor. |
| CrowdSec ve Firewall Bouncer | Windows metriklerinde 98 Nginx erişim satırı ve 16 uygulama güvenlik satırı başarıyla ayrıştırıldı. 112 satır özel IP izin listesine girdi, hiçbir satır senaryo bucket'ına aktarılmadı. Otomatik karar ve Linux `DOCKER-USER` paket engelleme kanıtı bekliyor. |
| Prometheus, Grafana | Windows çıktısında Grafana `127.0.0.1:3001` adresine bağlı. Prometheus `road-api` ve `road-worker` hedefleri `up` ve son scrape hatası boş. Grafana panelinde canlı veri gözlemi bekliyor. |
| Wazuh | Windows Compose üzerinde HTTPS isteği → API CSRF reddi → ortak güvenlik günlüğü → Wazuh 110100 alarmı doğrulandı. Paylaşılan alarm zamanı 11 Aralık 2026 14.37.27 (Türkiye saati). |
| GitHub Actions, güvenlik taramaları, GHCR | Workflow eklendi. GitHub'da çalıştırma ve yayın kanıtı bekliyor. |

Docker komutları kullanıcı tarafından Windows'ta çalıştırıldı. Yukarıdaki çalışma zamanı ve entegrasyon kayıtları paylaşılan terminal çıktısına dayanır. CRS kural eşleşmesi, metrikler, Linux güvenlik duvarı ve GitHub yayın doğrulamaları için yukarıdaki ilgili bölümlere bakın.

Sonraki kod incelemesinde giriş limitleri ve SMTP TLS, işçi ve e-posta döngüleri, model yanıt doğrulaması, oturum arayüzü, Wazuh istek eşleştirmesi ve CI bağımlılık denetimi güncellendi. Önceki Windows test kanıtları bu güncellemelerden önceki imajlara aittir. Yeni kodu sınamak için API ve web imajlarını yeniden oluşturup API, worker ve web servislerini güncelleyin, ardından entegrasyon ve Wazuh alarm senaryolarını tekrar çalıştırın.

Cloudflare kaynak denetiminden sonra doğrulanmamış kayıt yeniden başlatılabilir. Bu işlem önceki kodu geçersiz kılar ve yeni kod yalnızca başlatan oturumda tüketilebilir. Doğrulanmış hesapların parolası kayıt yoluyla değiştirilemez. Rapor durum değişikliği güncel yetkiyi yazma işlemi içinde tekrar denetler. Karantina kabulü kullanıcı başına 8 ve toplam 128 bekleyen bildirimle sınırlıdır. Bu sınır yayımlanmış kopyaları ve veritabanı disk kullanımını kapsamaz.

Son Windows doğrulamasında üç birim testi, terk edilmiş kayıt regresyonunu içeren entegrasyon, ClamAV arızasında indirme engeli, Wazuh 110100, HTTPS sağlık kontrolü, Prometheus yapılandırması ve iki scrape hedefi, Grafana sağlık uç noktası ve CrowdSec günlük ayrıştırması geçti. Karantina kotasının eşik testi ve eşzamanlı yetki geri alma senaryosu bu testlerde ayrı ayrı ölçülmedi. WAF günlüğünde geçerli `PUT /api/jurisdiction` için 911100 ve 949110 yanlış pozitifleri görüldü. Compose izin listesine `PUT` eklendi, WAF DetectionOnly olarak kaldı. WAF yeniden oluşturulduktan sonra geçerli PUT için yeni günlükte bu uyarının kaybolması doğrulanmalıdır.

Tekrarlanan tam entegrasyon çalışmaları, aynı test istemcisinin 15 dakikalık kimlik doğrulama limitine takılıp HTTP 429 ile durdu. 11 Aralık 2026 tarihinde yapılan odaklı WAF kontrolünde etkin `ALLOWED_METHODS` değeri `GET HEAD POST PUT OPTIONS` olarak okundu. `PUT /api/jurisdiction` uygulamaya ulaştı, uygulama HTTP 403 ve `CSRF_DENIED` döndürdü ve isteğe ait yeni günlük bölümünde 911100 oluşmadı. Bu istek yetki alanını değiştirmedi. CRS 920400'ün toplam HTTP gövdesini değerlendirdiği günlükte görüldü. WAF toplam gövde sınırı 9 MiB, tek dosya sınırı API'de 8 MiB, WAF birleşik dosya sınırı 8 MiB olacak şekilde ayrıldı. Yeni boyut ayarında dosya sınırı testi ve üretim öncesi kapsamlı yanlış pozitif deneyi bekliyor. Yinelenen tam testlerden önce kimlik doğrulama limitinin süresinin dolmasını bekleyin.

Çalışan Windows demosu yerel `.env` ayarıyla `On` moduna alındı. 11 Aralık 2026 15:14:58 Türkiye saatiyle `PROPFIND /api/health` isteğinde CRS 911100 eşleşti ve 949110 aşamasında ModSecurity HTTP 403 döndürdü. WAF işlem kimliği `179699129848.807209`. İlk TLS denemesi başarısız oldu, sonraki normal GET sağlık isteği `{"ok":true}` döndürdü. Wazuh aynı işlem kimliğini `/security/waf-error.log` üzerinden okuyup hazır **31333** kuralıyla seviye 7 alarm üretti. Bu kayıt WAF engelleme → Wazuh alarm yolunu doğruladı. Üretim öncesi kapsamlı yanlış pozitif testi ayrı kalır.

Sonraki giriş değişikliğinde admin için parola ile doğrudan oturum açma eklendi ve entegrasyon senaryosu yeni giriş yanıtını kontrol edecek şekilde güncellendi. Normal kullanıcı ve yetkili OTP akışı korunur. Bu değişiklik Docker çalışma zamanında henüz doğrulanmadı.

Giriş ekranındaki **Şifremi unuttum** akışı doğrulanmış e-posta adresine beş dakikalık, tek kullanımlık kod gönderir. Yeni parola Argon2id ile saklanır ve hesabın açık oturumları geçersizleşir. E-posta alabilen admin hesapları sıfırlama ekranını kullanabilir. Adminin normal parola ile girişi OTP istemez. `admin@example.test` adresi gerçek Gmail teslimi alamaz.

Fotoğraf işleme akışında seçili YOLO modeli sonuç bulamazsa [çatlak ve çukur SegFormer modeli](https://huggingface.co/onebeans/segformer_crack_detection) önce bütün kareyi, gerekirse alt bölümü inceler. Model sabit revizyon ve SafeTensors ağırlıklarıyla CPU üzerinde yerelde çalışır. Tespitler aday olarak kaydedilir, bildirim yetkili incelemesine gider. Eksik GPS ve çekim tarihi ayrı gösterilir. Parola sıfırlama senaryosunun Docker çıktısı henüz paylaşılmadı.

Yerel `.env` dosyasında `ROAD_YOLO_MODEL=yolo12s-800` seçilerek RDD2022 için yayımlanan 800 piksel girişli ağırlık kullanılır. Paket varsayılanı `yolo11s`. Kullanıcının 12 Aralık 2026 tarihli Docker denemesinde örnek fotoğraf için en yüksek sonuç **Alligator, %66** oldu. Diğer çıktılar Alligator %24, Longitudinal %11 ve Transverse %10. EXIF GPS ve çekim tarihi eksikliği ayrıca raporlandı. Bu gözlem tek fotoğrafa aittir. [YOLO12s 800 piksel ağırlığı](https://huggingface.co/SreekarAditya/yolo-rdd2022-benchmark/blob/885af172a1a1fa4e980627b63bb0b23c43439168/yolo-rdd2022-benchmark/yolo12s_800px_seed0_best.pt)
