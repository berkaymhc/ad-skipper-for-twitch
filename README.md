# TTV Kesintisiz (Firefox)

Twitch reklam arasında yayını **reklamsız bir yedek akıştan** oynatmaya çalışan Firefox eklentisi.

## Nasıl çalışır

1. Twitch reklamları ayrı bir adresten değil, video çalma listesinin (`.m3u8`) içine gömerek gönderir.
2. Eklenti, Firefox'un `webRequest.filterResponseData` özelliğiyle bu listeleri oynatıcıya ulaşmadan yakalar.
3. Listede reklam segmenti görürse, aynı yayının farklı oynatıcı türleri için (`site/ps4`, `site/android`, `autoplay`, `embed`, …) Twitch'ten yeni jeton alır. Hepsini paralel dener ve reklamsız gelen ilk akışı seçer.
4. Reklam süresince oynatıcıya o reklamsız akışın segmentlerini verir; yayın kesilmeden devam eder. Yedek playlist'in sıra numaraları kanal başına sabitlenir (kaliteler arasında ortak); ilk yedek segment her zaman oynatıcının gördüğü son yerel segmentten sonra numaralanır. fMP4 yayınlarda eski segmentler kırpılırken `#EXT-X-MAP` başlatma satırı korunur.
5. Hiçbir yedek reklamsız değilse reklam oynatıcıya olduğu gibi bırakılır, çünkü segmentleri atmak oynatıcıya "yayın kapandı" dedirtiyor. Eklenti sesi kapatır ve oynatıcının üstünü geri sayımlı bir perdeyle örter. Reklam bitince ses ve görüntü geri gelir.
6. Yedek akışa geçildiğinde oynatıcının tamponunda birkaç saniyelik reklam kalmış olabilir. Twitch'in "Reklam" etiketi görünür kaldığı sürece perde kalkmaz. Eklenti tampondaki reklamı ileri sararak atlar.
7. Yayın açıldıktan birkaç saniye sonra eklenti arka planda "hazır" yedek oturumlar açar ve canlı tutar. Reklam bloğu başlamadan önce açılmış oturumlar o reklamı almıyor, bu yüzden yayın ortası reklamda çoğunlukla anında temiz bir kaynak bulunur.
   - **Önceden ısıtma (prewarm):** Fare bir Twitch kanal bağlantısının üzerine gelince eklenti önceden BİR yedek oturum (`site/ps4`) açar. Kanala tıklanınca diğer ikisini (`popout/web`, `site/xbox`) açar. Ayar: `prewarmHover` (varsayılan açık).
   - **Açılış kapısı:** Önceden ısıtma yoksa sayfanın ilk master playlist isteği, yedek oturumlar açılırken en fazla 2,5 sn bekletilir. Reklam başlamadan ÖNCE açılan oturumlar çoğunlukla reklamsız kalır; böylece preroll anında yedek akışla değiştirilir. Ayar: `prewarmGate` (varsayılan açık).
   - Sayfaya giden durum mesajları (perde) 3 sn'de bir yeniden gönderilir; sayfa hâlâ yükleniyor olsa bile perde kapanır.
8. Bazı reklamlar akışın içinde değil. Playlist'te sadece `twitch-maf-ad` etiketi görünür ve segmentler canlı kalır. Eklenti Twitch sayfasından Amazon reklam sunucularına (`amazon-adsystem.com`, `media-amazon.com`) giden istekleri engeller. Twitch bu sırada küçük bir ikinci oynatıcı ("picture-by-picture") açabilir. Eklenti onu tanır ve ana oturumun durumunu bozmaz.

Twitch değişikliklerine karşı güncellenecek her şey `src/config.js` içindedir: reklam işaretleri, oynatıcı türü listeleri, süreler.

## Test için yükleme

1. Firefox'ta adres çubuğuna `about:debugging#/runtime/this-firefox` yaz.
2. **Geçici Eklenti Yükle…** düğmesine bas ve bu klasördeki `manifest.json` dosyasını seç.
3. Twitch'te bir yayın aç. Araç çubuğundaki mor kalkan simgesi durumu ve sayaçları gösterir.
4. Reklam gelince oynatıcının sol üstünde bir etiket çıkar:
   - **Yeşil:** yayın yedek akıştan devam ediyor.
   - **Turuncu:** reklamsız akış bulunamadı, reklam atlanıyor.
5. Sorun olursa simgeye tıkla ve **Logları kopyala** de, logları gönder. Daha fazla ayrıntı için önce **Ayrıntılı log** kutusunu işaretle.

Geçici eklenti Firefox kapanınca kalkar. Her açılışta yeniden yüklemek gerekir.

İpucu: reklam görmek için gizli pencerede ya da çıkış yapmış olarak, yeni açılan bir yayına girmek en kolay yol (preroll).

## Geliştirme

Otomatik test düzeneği (`tools/harness`) eklentiyi ayrı bir Firefox profiline yükler, kanalları açar ve eklenti loglarını, sayfa durumunu ve ekran görüntülerini `tools/harness/out/` altına kaydeder:

```sh
cd tools/harness && npm install
node run.js --zap 45 --minutes 30 --headless   # popüler kanallar arasında gez (preroll testi)
node run.js --top 4 --minutes 90 --headless    # en popüler 4 kanalı uzun süre izle (midroll testi)
node run.js --zap 45 --minutes 30 --noext      # karşılaştırma için eklentisiz
```

Diğer seçenekler: `--pool N` (kanal havuzunu oyun kategorileri üzerinden 30'un ötesine genişletir), `--prewarm SANİYE`, `--hq` (varsayılan olarak test tarayıcıları bant genişliğini korumak için 160p oynatır). Geçici Firefox profilleri `tools/harness/tmp` altında (D: sürücüsünde) oluşturulur.

```sh
npm test        # birim/entegrasyon testleri (playlist, splice, puanlama, arka plan, içerik betiği)
npm run lint    # Mozilla'nın AMO doğrulayıcısı (web-ext lint)
npm start       # eklenti yüklü temiz bir Firefox profili açar
npm run build   # AMO'ya yüklenecek .zip'i web-ext-artifacts/ içine üretir
```

## Proxy (deneysel — yayında değil)

> **Not:** Bu bölümdeki proxy desteği yayınlanan eklentide **yoktur**. Kaynak kod `tools/disabled/proxy.js` altında arşiv olarak durur; `manifest.json` içinde proxy izni, popup'ta Proxy arayüzü veya "Test et" düğmesi bulunmaz. Aşağıdaki notlar ileride yeniden ele alınmak üzere saklanmaktadır.

Twitch her yeni oturuma açılış reklamı veriyor ve bu sırada hiçbir yedek akış reklamsız gelmiyor (Aralık 2026 testleri). Açılışta yayını görmenin tek yolu Twitch'in reklam göstermediği bir ülkedeki proxy.

**Kapsam (varsayılan: sadece yedek akış):** Proxy'den yalnızca eklentinin kendi yedek akış istekleri geçer. Sayfanın oturumu doğrudan ve tam kalitede kalır. Reklam arasında yedek akış proxy'nin ülkesinden reklamsız alınır, sonra yayın ana akışa döner. Bu modda proxy'den kullanıcının Twitch oturum bilgisi de geçmez. İstenirse "tüm oturum" moduna alınabilir.

**Ne proxy'den geçer:** sadece `gql.twitch.tv` (oynatma jetonu), `usher.ttvnw.net` (master playlist) ve medya playlist'leri. Video segmentleri doğrudan gelir, proxy'den saniyede birkaç KB geçer. Reklam kararı büyük ihtimalle jeton istenirken IP'ye göre veriliyor: jetonun içinde `show_ads` ve `user_ip` alanları var.

**Test:** Modülün birim testleri `node --test tools/disabled/proxy.test.js` ile çalıştırılabilir. Yayınlanan eklentide proxy arayüzü bulunmaz.

**Reklamsız olduğu bildirilen ülkeler** ([TTV LOL PRO wiki](https://wiki.cdn-perfprod.com/guides/proxy/host-your-own-proxy), "son 12 ayda reklam kaydı yok"; kesin değil, zamanla değişir):
- **Reklamsız:** Rusya (720p sınırı), Güney Kore (720p sınırı), Arnavutluk, Moldova, Belarus, Romanya, Letonya, Litvanya, Estonya, Bulgaristan, Slovenya, İzlanda, Portekiz, Hırvatistan, Kuzey Makedonya, Gürcistan, Ermenistan, Kazakistan, Seyşeller
- **Kısmen reklamsız:** Ukrayna, Slovakya, Lüksemburg, BAE, Sırbistan, Polonya, Mısır, İsrail
- **Reklamlı olduğu bilinen:** Türkiye, Fransa, Almanya, ABD

Avrupa'da yaygın VPS sağlayıcıları olan ülkeler (Romanya, Bulgaristan, Litvanya, Letonya, Estonya, Portekiz, Slovenya) en kolay seçenek.

### Kendi proxy'ni kurmak (squid, Ubuntu/Debian VPS)

Sunucunun **IPv4** adresi olmalı (Twitch IPv6 desteklemiyor).

```sh
sudo apt install -y squid apache2-utils
sudo htpasswd -c /etc/squid/passwd kullanici     # şifre sorar
```

`/etc/squid/squid.conf` dosyasının içeriğini şununla değiştir:

```
http_port 38129
auth_param basic program /usr/lib/squid/basic_ncsa_auth /etc/squid/passwd
auth_param basic realm proxy
acl auth proxy_auth REQUIRED
acl twitch dstdomain usher.ttvnw.net gql.twitch.tv .playlist.ttvnw.net .playlist.live-video.net
acl twitch dstdom_regex ^video-weaver\..*\.hls\.ttvnw\.net$
acl SSL_ports port 443
acl CONNECT method CONNECT
http_access deny CONNECT !SSL_ports
http_access allow auth twitch
http_access deny all
via off
forwarded_for delete
access_log none
```

```sh
sudo systemctl restart squid
sudo ufw allow 38129/tcp   # güvenlik duvarı varsa
```

Eklentide proxy satırı: `kullanici:sifre@SUNUCU_IP:38129`. Port numarası örnektir; rastgele bir port seç. Proxy sadece Twitch adreslerine izin verir ve şifre ister, yani başkaları kullanamaz.

## Bilinen sınırlar (Aralık 2026)

- **Açılış reklamı (preroll):** Twitch reklam bloğunu izleyiciye (IP'ye) bağlıyor. Blok sürerken açılan her yedek oturum aynı reklamı alıyor. Bu yüzden açılış reklamında yayın genelde ilk ~30–35 sn görünmez. Eklenti reklamı sessize alıp perdeyle örter, ilk temiz kaynakta yayına geçer. Testlerde eklentisiz kanal açılışlarının ~%21'inde preroll geldi. Tamamen önlemenin bilinen tek yolu reklamsız bir ülkeden proxy (yukarıdaki deneysel bölüm; yayında değil).
- Yayın açıldıktan hemen sonra (hazır oturumlar açılmadan) gelen reklam da preroll gibi davranır.
- **Gecikmeli reklam:** Kanal açıldıktan birkaç sn sonra başlayan reklamlar da önceden açılmış oturumlara denk gelir; perde ~30 sn kadar görünür.
- **Test sonuçları (v0.7.7, tarihsel kayıt — otomatik düzenek, ~60 kanal açılışı):** 20 reklam yakalandı; 13'ü anında atlandı (reklam yok, perde yok), 7'si 6–84 sn perdeyle örtüldükten sonra reklamsız akışa geçildi, 0 reklam örtülmeden gösterildi. Güncel düzenek çıktıları `tools/harness/out/` altına yazılır (depoda saklanmaz).
- Yedek akış bazı türlerde sadece 360p verir; reklam süresince kalite düşebilir.
- Akışlar arası geçişte kısa bir takılma olabilir.
