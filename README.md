# CointMU Mining Feed — Bot Discord

Bot Discord untuk chain CointMU (PoW, chain ID 1912, Geth 1.10.26):

1. **Memposting setiap block final** ke channel Discord `#block-update` lewat webhook: siapa (alamat wallet) yang mendapat block berapa, beserta hash, nonce, mixHash, difficulty dan estimasi hashrate jaringan.
2. **Opsional: modul pengumuman** (bagian 10): admin menulis pengumuman lewat `/announce` di Discord, bot menyajikan feed bertanda tangan untuk aplikasi desktop, mobile dan CLI, plus push Expo.

Versi sebelumnya juga bot Telegram (kartu block, command, alert kesehatan node). Bagian itu sudah dihapus; lihat bagian 8 untuk server yang masih punya `.env` lama.

Bot **hanya** memanggil method RPC baca: `eth_blockNumber`, `eth_getBlockByNumber`, `eth_chainId`. Method lain ditolak di kode sebelum dikirim (lihat `src/rpc/client.ts`).

## Contoh posting

Satu embed per block final, judul `⛏️ Block #234075`, dengan field:

```
✅ Status        Final
💪 Difficulty    1.288.031
👛 Wallet        0x3c9b08645c616ae3966252f276aa23825b3dcd85
🔗 Hash          0x7ce6f6dc…74f9 (penuh di Discord)
⬅️ Prev block    0xde250982…a0c6
🎲 Nonce         0x63bcedf92f5600f3
⚡ Hashrate      ≈ 90,14 kH/s (rata-rata 20 block)
🧬 MixHash       0x78378235…7899
```

- Bonus di deskripsi embed: 🎉 `Block pertama!` untuk wallet yang baru pertama kali muncul, 🔥 streak di kelipatan 10 (x10, x20, …) untuk wallet yang sama berturut-turut, 🚀 kalau block time < 3 detik, 🐢 kalau > 60 detik.
- Hashrate = jumlah difficulty `HASHRATE_WINDOW` block terakhir ÷ selisih timestamp block terbaru dan block ke-N sebelumnya. Ini hashrate **jaringan total**, bukan per miner.

## 1. Webhook Discord

1. Di Discord: klik kanan channel `#block-update` → **Edit Channel** → **Integrations** → **Webhooks** → **New Webhook**. Beri nama (mis. `CointMU Mining Feed`), lalu **Copy Webhook URL**.
2. Tempel ke `.env` di server (bukan ke chat, issue, atau command line):
   ```
   DISCORD_WEBHOOK_BLOCK_UPDATE=https://discord.com/api/webhooks/<id>/<token>
   ```
   URL ini **rahasia**: siapa pun yang memegangnya bisa memposting ke channel. Kalau bocor, hapus webhook-nya di Discord lalu buat yang baru. Bot hanya menerima `https://discord.com/api/webhooks/<id>/<token>` (juga `discordapp.com` dan `/api/v10/...`), dan URL tidak pernah ditulis ke log.
3. Variabel ini **wajib** (kecuali `DRY_RUN=true`): tanpa webhook bot berhenti saat start dengan `DISCORD_WEBHOOK_BLOCK_UPDATE: required unless DRY_RUN=true`.

### Tes webhook

Dari folder bot di server. URL dibaca dari `.env` lewat stdin `curl -K -`, jadi tidak muncul di command line maupun `ps`:

```bash
printf 'url = "%s?wait=true"\n' "$(grep -m1 '^DISCORD_WEBHOOK_BLOCK_UPDATE=' .env | cut -d= -f2-)" \
  | curl -sS -K - -H 'content-type: application/json' \
      -d '{"content":"tes webhook CointMU","allowed_mentions":{"parse":[]}}' \
      -o /dev/null -w '%{http_code}\n'
```

`200` = berhasil (pesan "tes webhook CointMU" muncul di channel). `401`/`404` = URL salah atau webhook sudah dihapus.

## 2. Konfigurasi

Salin `.env.example` menjadi `.env`, lalu isi. Semua variabel:

| Variabel                       | Default         | Keterangan                                                                                 |
| ------------------------------ | --------------- | ------------------------------------------------------------------------------------------ |
| `RPC_URL`                      | —               | **Wajib**. RPC HTTP node CointMU, mis. `http://<GETH_HOST>:<PORT>`                         |
| `DISCORD_WEBHOOK_BLOCK_UPDATE` | —               | **Wajib** (kecuali `DRY_RUN=true`), **rahasia**. Webhook `#block-update` (bagian 1)        |
| `RPC_TIMEOUT_MS`               | `5000`          | Timeout tiap panggilan RPC                                                                 |
| `EXPECTED_CHAIN_ID`            | `1912`          | Bot berhenti saat start kalau chain ID tidak cocok                                         |
| `POLL_INTERVAL_MS`             | `1000`          | Interval cek `eth_blockNumber`                                                             |
| `SEND_INTERVAL_MS`             | `10000`         | Interval cek block final yang belum diposting                                              |
| `CONFIRMATIONS`                | `6`             | Konfirmasi untuk dianggap final (head − number + 1)                                        |
| `HASHRATE_WINDOW`              | `20`            | Jumlah block untuk rata-rata hashrate                                                      |
| `START_BACKFILL`               | `50`            | Saat DB kosong: N block terakhir disimpan diam-diam (statistik saja, tidak diposting)      |
| `HEARTBEAT_URL`                | kosong          | Opsional, **rahasia**. Di-ping tiap 60 detik selama collector sehat (mis. healthchecks.io) |
| `STALL_MINUTES`                | `5`             | Heartbeat berhenti kalau head tidak naik selama ini; `0` = tidak pernah (maintenance)      |
| `RPC_FAIL_THRESHOLD`           | `10`            | Heartbeat berhenti setelah N poll gagal berturut-turut                                     |
| `ANNOUNCE_SIGNING_KEY` dst.    | kosong          | Opsional. Modul pengumuman, lihat bagian 10 dan `.env.example`                             |
| `DB_PATH`                      | `./data/bot.db` | File SQLite (`./data/dry-run.db` saat dry-run)                                             |
| `DATA_RETENTION_DAYS`          | `30`            | Data yang lebih tua dari ini dihapus tiap jam                                              |
| `DRY_RUN`                      | `false`         | `true` = payload dicetak ke konsol, tidak ada yang diposting                               |
| `LOG_LEVEL`                    | `info`          | `debug`/`info`/`warn`/`error`                                                              |

Variabel Telegram lama (`BOT_TOKEN`, `CHAT_ID`, `ALERT_CHAT_ID`, `ALLOWED_*`, `COMMAND_*`, `MIN_PEERS`, `ALERT_COOLDOWN_MINUTES`, dst.) tidak dibaca lagi. Hapus dari `.env` (bagian 8).

## 3. Menjalankan

### Dengan Docker (disarankan)

```bash
cp .env.example .env   # cukup isi RPC_URL dan DISCORD_WEBHOOK_BLOCK_UPDATE
docker compose up -d --build
docker compose logs -f bot
```

- Container jalan sebagai user non-root, root filesystem read-only, `cap_drop: ALL`. Secara default tidak ada port yang dipublikasikan. `HTTP_PORT` untuk feed pengumuman hanya dipublikasikan di `127.0.0.1` host lewat `compose.announcements.yml` (bagian 10).
- Data SQLite ada di volume `bot-data` (`/data/bot.db`).
- Log ditulis ke journald host (`journalctl -t cointmu-telegram-bot`), jadi host harus Linux dengan systemd. `docker compose logs` tetap bisa dipakai. Di server produksi, Alloy mengirim log ini ke Loki (bagian 7).
- Di dalam container, `127.0.0.1` adalah container itu sendiri. Pakai alamat node yang bisa dijangkau dari container (`http://<GETH_HOST>:<PORT>`), jangan `127.0.0.1`.
- Berhenti: `docker compose stop`. `docker compose down` juga aman: data tetap tersimpan di volume. **Jangan pernah** pakai `-v`, itu menghapus DB.

### Tanpa Docker

Butuh Node 22.

```bash
npm ci
npm run build
npm start          # membaca .env otomatis (node --env-file-if-exists)
```

### Mode dry-run

Payload Discord (JSON embed) dicetak ke konsol, tidak ada yang diposting. `DISCORD_WEBHOOK_BLOCK_UPDATE` boleh kosong.

```bash
DRY_RUN=true RPC_URL=http://127.0.0.1:8545 npm run dry-run
```

**Penting:** dry-run memakai DB terpisah (default `./data/dry-run.db`) dan menandai block yang dicetak sebagai sudah diposting. Jadi **jangan** arahkan dry-run ke DB produksi, atau block itu tidak akan pernah diposting ke Discord.

## 4. Perilaku dan ketahanan

- **Hanya block final** (`CONFIRMATIONS`, default 6) yang diposting, sekali, dan tidak pernah diedit. Block yang kalah reorg sebelum final tidak diposting; yang diposting adalah block dari cabang yang menang. Batasannya: reorg yang lebih dalam dari `CONFIRMATIONS` tidak dikoreksi di Discord.
- Satu pesan berisi maksimal **10 embed** dan 6000 karakter embed; batch yang lebih besar dipecah. Tidak ada `content` dan `allowed_mentions` selalu `{"parse": []}`, jadi tidak ada yang ter-ping.
- Status terkirim dicatat per block di SQLite (`blocks.discord_sent`). Tidak ada block yang ditandai terkirim sebelum Discord menjawab sukses, jadi Discord mati atau kena rate limit hanya menunda, tidak menghilangkan block.
- HTTP 429: bot menunggu persis `retry_after` lalu mencoba lagi; header `X-RateLimit-Remaining: 0` juga dihormati. Error lain (5xx, timeout, jaringan): backoff 10 dtk, 20 dtk, … sampai maksimal 5 menit.
- **Batas backlog 100 block.** Kalau lebih banyak yang menunggu (mis. setelah Discord mati lama), block yang lebih lama diganti satu embed ringkasan `⏩ Discord tertinggal: N block (#a–#b)`, lalu 100 block terbaru diposting.
- Semua state ada di SQLite (WAL). Restart aman: bot melanjutkan dari block terakhir di DB, block yang sudah diposting tidak diposting ulang, dan yang belum menyusul. Satu-satunya celah duplikasi: proses mati (atau timeout) tepat setelah Discord menyimpan pesan tetapi sebelum DB ditulis.
- Reorg: kalau `parentHash` block baru tidak cocok dengan hash di DB, bot mencari titik temu (sampai 64 block), menandai block yang kalah sebagai `orphaned`, lalu mengambil ulang rantai baru. Reorg yang lebih dalam diterima apa adanya dan dicatat di log (`reorg detected` dengan `"isDeep":true`).
- Shutdown graceful (SIGINT/SIGTERM): loop dihentikan, pekerjaan yang sedang jalan diselesaikan, lalu DB ditutup. Ada batas paksa 30 detik.
- Retensi: block yang belum diposting tetap disimpan sampai diposting. Block yang sudah diposting dan block `orphaned` dihapus setelah `DATA_RETENTION_DAYS`. Tabel `wallets` tidak pernah dihapus, supaya badge `Block pertama!` tetap benar.
- Hasil polling disimpan per menit (`rpc_samples`: jumlah sukses/gagal, head, error terakhir). Healthcheck Docker membaca tabel ini.
- **Tidak ada alert kesehatan node dari bot.** RPC mati, chain berhenti, peer dan sync dipantau oleh stack CointMU-Telemetry (Grafana). Kalau bot sendiri berhenti, Grafana mengirim "Bot silent" ke `#infra`.

## 5. Catatan hosting

- Firewall node: izinkan **hanya IP mesin bot** ke port RPC 8585. Jangan buka 8585 ke publik.
- Jangan aktifkan modul `personal`, `miner` atau `admin` di HTTP RPC (`--http.api`). Bot tidak membutuhkannya.
- `HEARTBEAT_URL` memberi tahu kalau bot mati atau tidak bisa membaca node; taruh layanan heartbeat-nya di luar mesin bot.

## 6. Pengembangan

```bash
npm run lint        # eslint + prettier --check
npm run typecheck
npm test            # vitest: unit + integrasi (mock RPC & mock Discord di 127.0.0.1, port acak)
npm run build
```

Setiap PR dan push ke `main` menjalankan CI (`.github/workflows/`). Job-nya terpisah supaya bisa dijadikan required check:

| Job                                                    | Isi                                                                 |
| ------------------------------------------------------ | ------------------------------------------------------------------- |
| `lint`, `typecheck`, `test`                            | `npm ci --ignore-scripts` lalu script npm yang sama seperti di atas |
| `docker-build`                                         | `docker build .` (tidak di-push)                                    |
| `secret-scan`                                          | gitleaks atas seluruh history git                                   |
| `analyze (javascript-typescript)`, `analyze (actions)` | CodeQL                                                              |

- Versi Node di CI dibaca dari `FROM node:<versi>` di `Dockerfile`, jadi cukup ganti di satu tempat (Dependabot juga mengusulkannya di sana).
- Versi + sha256 gitleaks di `ci.yml` diganti manual; Dependabot tidak melihatnya.

Struktur singkat:

```
src/
  main.ts, app.ts        start, loop, shutdown
  core.ts, wiring.ts     infrastruktur dan perakitan komponen
  config.ts              validasi env (zod)
  rpc/                   whitelist method baca + validasi block
  collector/             polling head, backfill, deteksi reorg
  sender/                posting block final ke Discord
  discord/               client webhook Discord, dry-run
  render/                embed Discord, badge, format angka
  health/                kondisi collector + heartbeat
  db/                    SQLite (migrasi, repository)
  maintenance/           retensi data
  announcements/         pengumuman: validasi, feed bertanda tangan, service, audit
  discord-bot/           /announce di Discord (gateway discord.js), form dan tombol
  http/                  GET /v1/announcements, POST /v1/push-tokens, rate limit
  push/                  Expo Push: client dan dispatcher
```

## 7. Produksi: server104

Bot produksi jalan di **server104**, VM telemetry yang juga menjalankan stack CointMU-Telemetry, dengan Docker Compose dari clone git repo ini. server248 sudah dimatikan dan **tidak boleh dinyalakan lagi**: dua instance memposting setiap block dua kali.

| Item      | Nilai                                                                                          |
| --------- | ---------------------------------------------------------------------------------------------- |
| Folder    | `/opt/cointmu-bot`, clone repo ini, milik `adminlab`, mode `750`                               |
| Project   | `cointmu-telegram-bot` (dikunci dengan `name:` di `docker-compose.yml`)                        |
| Container | `cointmu-telegram-bot-bot-1`                                                                   |
| Volume DB | `cointmu-telegram-bot_bot-data` (`/data/bot.db` di container)                                  |
| Network   | `cointmu-telegram-bot_default`, dan `cointmu-bot-feed` (eksternal) saat pengumuman nyala       |
| RPC       | langsung ke RPC HTTP satu node (port 8585), tanpa proxy; alamatnya hanya ada di `.env`         |
| Port host | tanpa pengumuman tidak ada; dengan pengumuman `127.0.0.1:HTTP_PORT` (hanya untuk curl)         |
| Log       | journald host → Alloy scope `bot` (CointMU-Telemetry) → Loki, `{job="cointmu-bot"}` di Grafana |

- `.env` hanya ada di server (mode `600`), tidak pernah di git. Isinya `RPC_URL` dan `DISCORD_WEBHOOK_BLOCK_UPDATE` (bagian 1 dan 2); modul pengumuman dan `HEARTBEAT_URL` kosong.
- Bot hanya memakai satu `RPC_URL`, tanpa failover. Node melihat bot sebagai IP server104 (NAT Docker), jadi firewall node harus mengizinkan IP itu ke port 8585. Kalau node itu mati, posting berhenti (Grafana memberi tahu); ganti `RPC_URL` ke node lain lalu `docker compose up -d`.
- Nama project dikunci supaya volume tetap sama, apa pun nama foldernya.
- **DB mulai kosong** di server104 (2 Desember 2026), tanpa migrasi dari server248. `START_BACKFILL` block terakhir disimpan diam-diam saat start pertama, jadi hanya block baru yang diposting.
- Log dikirim ke Loki oleh Alloy di server104 (scope `bot` di repo CointMU-Telemetry), yang membaca journal container ini. URL webhook, token dan ID Discord disamarkan sebelum dikirim; log lengkap tetap ada di server (`docker compose logs bot`).

### Deploy pertama

Folder dibuat sekali dengan sudo, sisanya sebagai `adminlab`:

```bash
sudo install -d -o adminlab -g adminlab -m 750 /opt/cointmu-bot
cd /opt/cointmu-bot
git clone https://github.com/Cointmu-ORG/CointMU-Bot .
(umask 077 && cp .env.example .env)   # lalu isi .env dengan editor, jangan lewat command line
docker compose up -d --build
docker compose logs -f bot            # cek "running", lalu "discord batch posted"
```

### Deploy dari git

Semua perubahan masuk lewat PR ke `main` (CI hijau dulu). Setelah merge:

```bash
ssh server104
cd /opt/cointmu-bot
git pull --ff-only
docker compose up -d --build     # build dulu, lalu satu restart container
docker compose logs -f bot       # cek "running" dan "discord batch posted"
```

- Restart aman: block yang sudah diposting tidak diposting ulang, block yang terlewat selama restart diposting setelahnya (bagian 4).
- Sebelum deploy yang membawa migrasi DB, backup dulu (lihat "Backup DB" di bawah).

### Backup DB

`/tmp` di container adalah tmpfs, dan `docker cp` tidak bisa membaca tmpfs ("Could not find the file"). Jadi file backup dikeluarkan lewat `docker exec … cat`:

```bash
cd /opt/cointmu-bot
install -d -m 700 ~/backups
f=~/backups/bot.db-$(date +%F-%H%M)
docker exec cointmu-telegram-bot-bot-1 node -e "require('better-sqlite3')('/data/bot.db',{readonly:true}).backup('/tmp/bot.db.bak').then(()=>console.log('ok'))"
(umask 077 && docker exec cointmu-telegram-bot-bot-1 cat /tmp/bot.db.bak > "$f")
docker exec cointmu-telegram-bot-bot-1 sha256sum /tmp/bot.db.bak && sha256sum "$f"   # kedua hash harus sama
docker exec cointmu-telegram-bot-bot-1 rm /tmp/bot.db.bak
```

Cek backup-nya di container sekali pakai. Salinannya ditulis ke `/tmp` container itu, karena DB mode WAL tidak bisa dibuka dari folder read-only:

```bash
docker run --rm -i --network none cointmu-telegram-bot:local sh -c 'cat > /tmp/c.db && node -e "console.log(require(\"better-sqlite3\")(\"/tmp/c.db\").pragma(\"integrity_check\",{simple:true}))"' < "$f"   # harus "ok"
```

### Rollback

```bash
cd /opt/cointmu-bot
git checkout <commit-sebelumnya>
docker compose up -d --build
```

Kembali ke `main` dengan `git checkout main && git pull --ff-only` setelah perbaikannya di-merge.

## 8. Pindah dari versi Telegram

Versi ini menghapus semua fitur Telegram: kartu block, command dan tombol, admin (`/claim`), `/setchat`, `/setalert`, dan alert kesehatan node. Yang tetap: posting Discord dan modul pengumuman.

- `DISCORD_WEBHOOK_BLOCK_UPDATE` sekarang **wajib**. Tanpa itu bot berhenti saat start.
- Variabel Telegram di `.env` diabaikan. Setelah deploy, hapus `BOT_TOKEN` dari `.env` di server dan cabut token-nya di BotFather (`/revoke`), supaya token lama tidak berguna lagi kalau bocor.
- Tabel lama (`messages`, `admins`, `pending_actions`, `incidents`, `kv`) dan kolom `blocks.sent`, `blocks.message_ref`, `rpc_samples.last_peers`, `rpc_samples.last_syncing` **tetap ada** di DB, tetapi tidak dibaca atau ditulis lagi. Tidak ada migrasi baru, jadi rollback ke versi Telegram tetap bisa (bagian 7, Rollback). Datanya baru dihapus nanti lewat migrasi tersendiri.
- Isi tabel lama berhenti di saat deploy. Block baru tetap ditulis dengan `blocks.sent = 1`, jadi rollback ke versi Telegram melanjutkan dengan admin dan chat yang lama tanpa mengumumkan ulang semua block sejak deploy; block dari masa itu memang tidak pernah muncul di Telegram.

## 9. Migrasi DB

- Migrasi ke-4 menambah kolom `blocks.discord_sent` (default 1, jadi block yang sudah ada saat itu dianggap sudah diposting). Backup `bot.db` dulu sebelum deploy yang membawa migrasi (bagian 7).
- Migrasi ke-5: lihat bagian 10.

## 10. Announcements (Discord admin → signed feed → apps)

Admins write announcements in Discord with `/announce`. The bot stores them in SQLite, serves one signed feed that the desktop, mobile and CLI apps read, and sends an Expo push to mobile. Spec: #22. Feature: #23. The module is off until `ANNOUNCE_SIGNING_KEY` is set (variables in `.env.example`).

### Setup

1. **Signing key.** Generate it on the server and put it only in `.env`:
   ```bash
   docker run --rm node:22-slim node -e "console.log('0x'+require('crypto').randomBytes(32).toString('hex'))"
   ```
   At start the log prints `"announcement feed served"` with `"signer":"0x…"`. Embed that **address** in every app; clients accept only feeds signed by it. If the key leaks, generate a new one and ship apps with the new address.
2. **Discord application.** Developer Portal → New Application → Bot → Reset Token → `DISCORD_BOT_TOKEN`. No privileged intents are needed. Invite it with OAuth2 URL Generator, scopes `bot` + `applications.commands`, permissions _View Channel_ and _Send Messages_ (for the audit channel). Set `DISCORD_GUILD_ID` and `DISCORD_AUDIT_CHANNEL_ID`.
   - There is no role check: everyone in that server is an admin. Commands are registered in, and answered for, that server only.
3. **HTTP.** Set `HTTP_PORT=8080`, `HTTP_BEHIND_PROXY=true` and `COMPOSE_FILE=docker-compose.yml:compose.announcements.yml`, then `docker compose up -d`. `compose.announcements.yml` puts the bot on the `cointmu-bot-feed` network as `cointmu-bot`, and publishes the port on the host's `127.0.0.1` for `curl` only.
   - HTTPS is the CointMU-Telemetry proxy on the same host (`nginx/default.conf`, `location ~ ^/v1/(announcements|push-tokens)$`). It owns `cointmu-bot-feed` and proxies to `cointmu-bot:8080`, so `HTTP_PORT` must stay `8080`. Deploy the telemetry side first: without the network, `docker compose up` stops.
   - The proxy sets `X-Real-IP` to the client address; with `HTTP_BEHIND_PROXY=true` the bot rate-limits token registration by it. Without it every client would share the proxy's address.
   - Feed URL for the apps: `https://10.64.24.104/v1/announcements`, push tokens `https://10.64.24.104/v1/push-tokens`. The proxy's certificate is self-signed (SAN `IP:10.64.24.104`), so each app trusts exactly that certificate or pins its key (the telemetry pin). Off campus and ZeroTier the fetch fails, and the apps show no banner.

### Discord flow

- `/announce new type platforms [dismissible] [min_version] [max_version]` → a form (title, message, start, end, link) → an ephemeral preview with **Publish / Edit / Discard**.
- Times are typed as `YYYY-MM-DD HH:mm` in **WIB**. A published announcement whose start is in the future is _scheduled_: it enters the feed, and is pushed, at its start.
- `/announce list` shows drafts, scheduled and live ones; `/announce show id:<id>` reopens one with **Edit / Withdraw** (withdraw asks for confirmation).
- Edits to a published announcement update the feed right away but are **not** pushed again. Type and targets cannot be edited: withdraw and create a new one. A push that already went out cannot be recalled.
- Rules: warnings are never dismissible; `link` must be https and start with a prefix in `ANNOUNCE_LINK_ALLOWLIST`; all values are checked again on the server whatever the buttons carry.
- Every action (draft, edit, publish, discard, withdraw, push result) is posted to the audit channel (no pings) and logged.

### HTTP API

| Method + path           | Response                                                                                                              |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/announcements` | `200 {"payload": "<JSON string>", "signature": "0x…", "signer": "0x…"}`; `503` until the first feed is signed         |
| `POST /v1/push-tokens`  | Body `{"token": "ExponentPushToken[…]"}` → `204`. `400` bad body, `413` over 1 KiB, `429` over 10 requests/min per IP |

Client checks:

1. `ethers.verifyMessage(payload, signature)` must equal the **embedded** address (ignore `signer`, it is informational).
2. Then `JSON.parse(payload)` → `{version: 1, issuedAt, items: [...]}`. Items follow spec #22; optional fields are omitted. `startAt`/`endAt` are ISO 8601 with `+07:00`. With `ANNOUNCE_POS_SWITCH_AT` set, the payload also has `posSwitch: {switchAt}`, which moves the desktop app's switch date.
3. The feed holds only items live right now and is re-signed at least hourly, so a client can reject an `issuedAt` older than, say, 24 hours (replay).

### Push

- Sent once per announcement that targets `mobile`, when it goes live, to every registered token, in batches of 100.
- Tokens Expo answers with `DeviceNotRegistered` are deleted. Expo receipts are not checked yet.
- If Expo fails, the push is retried every 30 s while the announcement is live. A failure in the middle of a large send can resend the earlier batches.
- `min_version`/`max_version` are not applied to push (tokens carry no app version); apps still filter the banner.

### Migration

Migration 5 adds the `announcements` and `push_tokens` tables. Back up `bot.db` before deploying (bagian 7). Announcements that ended more than `DATA_RETENTION_DAYS` ago are deleted by retention; push tokens are only deleted when Expo reports them invalid.
