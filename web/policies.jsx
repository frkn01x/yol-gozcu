import React from 'react';

export function Policies({registration=false}){
  return <div className="policies">
    <details><summary>KVKK aydınlatma metni taslağı</summary>
    <p>Veri sorumlusu [unvan, açık adres, iletişim ve varsa temsilci]. Hesap ve e-posta bilgileri, IP ve güvenlik kayıtları, bildirim açıklaması, konum, fotoğraf ve fotoğrafın konum ve çekim bilgileri web formu ve sistem kayıtları üzerinden elektronik olarak elde edilir.</p>
    <p>Bu veriler hesap doğrulama, yol hasarı inceleme, durum bildirimi ve güvenlik için işlenir. Faaliyete göre KVKK m. 5 ve varsa m. 6 kapsamındaki işleme şartı [faaliyet ve hukuki sebep] doldurulur. Alıcı grupları ve amaçlar [yetkili yol birimleri, barındırma ve e-posta sağlayıcısı, kanunen yetkili merciler] olarak somutlaştırılır. Harita açıldığında OpenStreetMap karo sunucusuna IP adresi, uygulamanın origin bilgisi ve görüntülenen karo istekleri iletilir. Varsa yurt dışı aktarımına ilişkin veri, alıcı ve dayanak [doldurulacak].</p>
    <p>KVKK m. 11 kapsamındaki bilgi alma, düzeltme, silme ve diğer haklarınız için [başvuru adresi, e-posta, KEP ve yöntem] üzerinden veri sorumlusuna başvurabilirsiniz.</p></details>
    {registration && <details><summary>Ayrı açık rıza metni taslağı</summary>
    <p>Yalnızca rızaya dayalı ayrı bir işlem tanımlandığında kullanılır. [Belirli isteğe bağlı işlem, veri, amaç, alıcı ve aktarım] için özgür irademle açık rıza veriyorum. Tercihimi [başvuru kanalı] üzerinden geri çekebilirim. Bildirim ve takip hizmetini bu tercihten bağımsız kullanabilirim. Demoda bu taslak için rıza toplanmaz.</p></details>}
    {!registration && <><details><summary>Çerez politikası taslağı</summary>
    <p>Birinci taraf <code>__Host-road</code> çerezi oturumu ve istek doğrulamasını destekler. Süre en çok sekiz saattir ve çıkışta çerez silinir. İşleme şartı ve veri sorumlusu iletişim bilgileri [doldurulacak]. Demo ölçüm veya reklam çerezi yerleştirmez.</p></details>
    <details><summary>Saklama ve imha politikası taslağı</summary>
    <p>Veri sorumlusu [unvan]. Hesap, bildirim, tarama ve güvenlik günlükleri, e-posta kayıtları ve yedekler için amaç, hukuki dayanak, süre ve sorumlu [envanterde doldurulacak]. İşlenen karantina kopyaları uygulama tarafından kaldırılır. Diğer kategoriler için silme, yok etme veya anonimleştirme yöntemi ile periyodik imha süresi [doldurulacak]. İmha ve başvuru işlemleri [sorumlu birim] tarafından kayda alınır.</p></details></>}
  </div>;
}
