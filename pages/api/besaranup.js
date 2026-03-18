// import { Pool } from "pg";

// const pool = new Pool({
//   connectionString: process.env.DATABASE_URL,
// });

// export default async function handler(req, res) {
//   if (req.method !== "GET") {
//     return res.status(405).json({ error: "Method not allowed" });
//   }

//   let client;
//   let page = 1;
//   let totalDataBerhasil = 0;
//   let continues = true;
//   const limit = 100;

//   try {
//     const token = process.env.SIPD_TOKEN;
//     const cookie = process.env.SIPD_COOKIE;

//     if (!token || !cookie) {
//       return res.status(400).json({ error: "SIPD_TOKEN atau SIPD_COOKIE belum diisi di .env" });
//     }

//     client = await pool.connect();

//     while (continues) {
//       console.log(`Sedang mengambil halaman: ${page}...`);

//       // Gunakan URL persis seperti yang ada di browser
//       const url = `https://service.sipd.kemendagri.go.id/referensi/strict/besaran-up?page=${page}&limit=${limit}`;

//       const response = await fetch(url, {
//         method: "GET",
//         headers: {
//           "accept": "application/json, text/plain, */*",
//           "accept-language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
//           "authorization": token.startsWith("Bearer ") ? token : `Bearer ${token}`,
//           "cache-control": "no-cache",
//           "pragma": "no-cache",
//           "sec-ch-ua": '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
//           "sec-ch-ua-mobile": "?0",
//           "sec-ch-ua-platform": '"Windows"',
//           "sec-fetch-dest": "empty",
//           "sec-fetch-mode": "cors",
//           "sec-fetch-site": "same-site",
//           "cookie": cookie,
//           "Referer": "https://sipd.kemendagri.go.id/",
//           "Referrer-Policy": "strict-origin-when-cross-origin",
//           "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
//         },
//       });

//       if (!response.ok) {
//         const errorBody = await response.text();
//         console.error(`Gagal di halaman ${page}. Status: ${response.status}`);
        
//         // Jika kena Cloudflare (403), kita hentikan loop
//         if (response.status === 403) {
//           console.error("DIBLOKIR CLOUDFLARE: Perbarui Cookie dan Token Anda dari Browser.");
//         }
//         continues = false;
//         break;
//       }

//       const jsonData = await response.json();
//       // SIPD mengembalikan data di properti 'data'
//       const items = Array.isArray(jsonData) ? jsonData : (jsonData.data || []);

//       if (items.length === 0) {
//         console.log("Semua data sudah terambil.");
//         continues = false;
//         break;
//       }

//       const query = `
//         INSERT INTO besaran_up (
//           id_besaran_up, id_daerah, tahun, id_unit, id_skpd, 
//           id_sub_skpd, kode_skpd, nama_skpd, pagu, 
//           besaran_up, besaran_up_kkpd
//         )
//         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
//         ON CONFLICT (id_skpd, tahun) 
//         DO UPDATE SET 
//           pagu = EXCLUDED.pagu, 
//           besaran_up = EXCLUDED.besaran_up,
//           besaran_up_kkpd = EXCLUDED.besaran_up_kkpd,
//           id_besaran_up = EXCLUDED.id_besaran_up,
//           updated_at = NOW();
//       `;

//       // Simpan data ke database
//       for (const item of items) {
//         try {
//           await client.query(query, [
//             item.id_besaran_up,
//             item.id_daerah,
//             item.tahun,
//             item.id_unit,
//             item.id_skpd,
//             item.id_sub_skpd,
//             item.kode_skpd,
//             item.nama_skpd,
//             item.pagu ? item.pagu.toString() : "0",
//             item.besaran_up || 0,
//             item.besaran_up_kkpd || 0,
//           ]);
//           totalDataBerhasil++;
//         } catch (err) {
//           console.error(`Gagal simpan SKPD ${item.nama_skpd}:`, err.message);
//         }
//       }

//       // Paginasi: jika jumlah data yang didapat kurang dari limit, berarti halaman terakhir
//       if (items.length < limit) {
//         continues = false;
//       } else {
//         page++;
//         // Jeda 1.5 detik agar tidak dianggap serangan bot (Rate Limiting)
//         await new Promise((resolve) => setTimeout(resolve, 1500));
//       }
//     }

//     return res.status(200).json({
//       success: true,
//       total_halaman_diproses: page,
//       total_row_berhasil: totalDataBerhasil
//     });

//   } catch (err) {
//     console.error("Internal Server Error:", err.message);
//     return res.status(500).json({ error: err.message });
//   } finally {
//     if (client) client.release();
//   }
// }

import { Pool } from "pg";
import puppeteer from "puppeteer";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

function parseCookieHeader(cookieHeader) {
  if (!cookieHeader) return [];

  cookieHeader = cookieHeader.replace(/^cookie:\s*/i, "").trim();

  return cookieHeader
    .split(";")
    .map((c) => c.trim())
    .filter(Boolean)
    .filter((c) => c.includes("="))
    .map((c) => {
      const idx = c.indexOf("=");
      const name = c.slice(0, idx).trim();
      const value = c.slice(idx + 1).trim(); // aman untuk '=' di value
      return { name, value };
    })
    .filter((c) => c.name && typeof c.value === "string");
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  let browser;
  let client;

  let pageNum = 1;
  let totalDataBerhasil = 0;
  const limit = 100;

  try {
    const tokenRaw = process.env.SIPD_TOKEN;
    const cookieString = process.env.SIPD_COOKIE;

    if (!tokenRaw || !cookieString) {
      return res.status(400).json({
        error: "SIPD_TOKEN atau SIPD_COOKIE belum diisi di .env",
      });
    }

    const token = tokenRaw.startsWith("Bearer ") ? tokenRaw : `Bearer ${tokenRaw}`;

    client = await pool.connect();

    browser = await puppeteer.launch({
      headless: "new",
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });

    const page = await browser.newPage();

    const UA =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
    await page.setUserAgent(UA);

    // ====== COOKIE ======
    const parsedCookies = parseCookieHeader(cookieString);
    if (parsedCookies.length === 0) {
      return res.status(400).json({
        error: "SIPD_COOKIE tidak valid. Pastikan formatnya seperti header Cookie dari browser.",
      });
    }

    // Set cookie untuk dua domain agar aman
    await page.setCookie(
      ...parsedCookies.map((c) => ({ ...c, url: "https://sipd.kemendagri.go.id/" }))
    );
    await page.setCookie(
      ...parsedCookies.map((c) => ({ ...c, url: "https://service.sipd.kemendagri.go.id/" }))
    );

    // ====== INTERCEPT REQUEST: PAKSA ORIGIN/REFERER ======
    await page.setRequestInterception(true);

    page.on("request", (request) => {
      const url = request.url();

      // hanya inject untuk request ke domain SIPD service
      if (url.startsWith("https://service.sipd.kemendagri.go.id/")) {
        const headers = {
          ...request.headers(),
          Authorization: token,
          Accept: "application/json, text/plain, */*",
          Origin: "https://sipd.kemendagri.go.id",
          Referer: "https://sipd.kemendagri.go.id/",
          "Cache-Control": "no-cache",
          Pragma: "no-cache",
          // Ini kadang membantu “mendekati” request browser asli
          "Sec-Fetch-Site": "same-site",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Dest": "empty",
        };

        request.continue({ headers });
        return;
      }

      request.continue();
    });

    // Buka origin utama dulu (biar sesi kebentuk)
    await page.goto("https://sipd.kemendagri.go.id/", {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });

    // ====== UPSERT QUERY ======
    const upsertQuery = `
      INSERT INTO besaran_up (
        id_besaran_up, id_daerah, tahun, id_unit, id_skpd,
        id_sub_skpd, kode_skpd, nama_skpd, pagu,
        besaran_up, besaran_up_kkpd
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT (id_skpd, tahun)
      DO UPDATE SET
        pagu = EXCLUDED.pagu,
        besaran_up = EXCLUDED.besaran_up,
        besaran_up_kkpd = EXCLUDED.besaran_up_kkpd,
        id_besaran_up = EXCLUDED.id_besaran_up,
        updated_at = NOW();
    `;

    let continues = true;

    while (continues) {
      console.log(`Sedang mengambil halaman: ${pageNum}...`);

      const apiUrl = `https://service.sipd.kemendagri.go.id/referensi/strict/besaran-up?page=${pageNum}&limit=${limit}`;

      const response = await page.goto(apiUrl, {
        waitUntil: "networkidle2",
        timeout: 60000,
      });

      if (!response) {
        console.error("Tidak ada response (kemungkinan diblok / timeout).");
        break;
      }

      const status = response.status();

      if (status !== 200) {
        const text = await response.text();
        console.error(`Gagal halaman ${pageNum}. Status: ${status}`);
        console.error(text.slice(0, 300));
        break;
      }

      let data;
      try {
        data = await response.json();
      } catch (e) {
        const text = await response.text();
        console.error("Gagal parse JSON. Potongan response:");
        console.error(text.slice(0, 300));
        break;
      }

      const items = Array.isArray(data) ? data : data?.data || [];

      if (!items || items.length === 0) {
        console.log("Semua data sudah terambil / data kosong.");
        break;
      }

      for (const item of items) {
        try {
          await client.query(upsertQuery, [
            item.id_besaran_up,
            item.id_daerah,
            item.tahun,
            item.id_unit,
            item.id_skpd,
            item.id_sub_skpd,
            item.kode_skpd,
            item.nama_skpd,
            item.pagu?.toString() || "0",
            item.besaran_up || 0,
            item.besaran_up_kkpd || 0,
          ]);
          totalDataBerhasil++;
        } catch (err) {
          console.error(`Gagal simpan SKPD ${item?.nama_skpd}:`, err.message);
        }
      }

      if (items.length < limit) {
        continues = false;
      } else {
        pageNum++;
        await new Promise((r) => setTimeout(r, 2000));
      }
    }

    return res.status(200).json({
      success: true,
      total_data: totalDataBerhasil,
      halaman_terakhir: pageNum,
    });
  } catch (err) {
    console.error("Error:", err.message);
    return res.status(500).json({ error: err.message });
  } finally {
    if (client) client.release();
    if (browser) await browser.close();
  }
}

