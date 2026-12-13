import fs from "node:fs";
import type { HTTPRequest } from "puppeteer";

export async function resolveMissavUrl(url: string) {
  // Use eval to prevent Next.js from bundling puppeteer-extra which causes utils.typeOf error
  const req = eval("require");
  const puppeteer = req("puppeteer-extra");
  const StealthPlugin = req("puppeteer-extra-plugin-stealth");

  // Only use stealth plugin if not already added to avoid memory leak / duplicate warnings
  if (!puppeteer._plugins?.some((p: { name: string }) => p.name === 'stealth')) {
    puppeteer.use(StealthPlugin());
  }

  console.log(`[downloader] Resolving MissAV URL: ${url}`);
  
  const chromePaths = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ];
  let executablePath = undefined;
  for (const p of chromePaths) {
    if (fs.existsSync(/* turbopackIgnore: true */ p)) {
      executablePath = p;
      break;
    }
  }

  const browser = await puppeteer.launch({ 
    headless: true,
    executablePath,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--disable-software-rasterizer"
    ]
  });
  const page = await browser.newPage();
  
  // Set random User-Agent to ensure consistency if needed, but stealth plugin handles it
  let m3u8Url = "";
  
  page.on("request", (req: HTTPRequest) => {
    const reqUrl = req.url();
    if (reqUrl.includes(".m3u8") && reqUrl.includes("surrit.com")) {
      if (!m3u8Url || reqUrl.endsWith("playlist.m3u8")) {
        m3u8Url = reqUrl;
      }
    }
  });

  try {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
    } catch (e) {
      console.warn("[downloader] page.goto threw an error, but continuing:", (e as Error).message);
    }
    // Wait for the video player to load the stream or cloudflare to pass
    await new Promise(r => setTimeout(r, 8000));
    
    let title = await page.title();
    title = title.replace(" - MissAV", "").trim();
    
    const thumbnail = await page.evaluate(() => {
      const meta = document.querySelector('meta[property="og:image"]');
      return meta ? meta.getAttribute("content") : "";
    });

    if (!m3u8Url) {
      throw new Error("Could not find m3u8 stream for MissAV video. Cloudflare block or network error.");
    }
    
    const videoIdMatch = url.match(/\/([^/]+)$/);
    const id = videoIdMatch ? videoIdMatch[1] : "unknown";

    const client = await page.target().createCDPSession();
    const { cookies } = await client.send("Network.getAllCookies");
    const userAgent = await page.evaluate(() => navigator.userAgent);

    return {
      m3u8: m3u8Url,
      title,
      thumbnail: thumbnail || "",
      id,
      cookies,
      userAgent
    };
  } finally {
    await browser.close();
  }
}
