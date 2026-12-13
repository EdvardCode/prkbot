
const fs = require('fs');
const puppeteer = require('puppeteer');

let browser
let page

const minimal_args = [
  '--autoplay-policy=user-gesture-required',
  '--disable-background-networking',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-breakpad',
  '--disable-client-side-phishing-detection',
  '--disable-component-update',
  '--disable-default-apps',
  '--disable-dev-shm-usage',
  '--disable-domain-reliability',
  '--disable-extensions',
  '--disable-features=AudioServiceOutOfProcess',
  '--disable-hang-monitor',
  '--disable-ipc-flooding-protection',
  '--disable-notifications',
  '--disable-offer-store-unmasked-wallet-cards',
  '--disable-popup-blocking',
  '--disable-print-preview',
  '--disable-prompt-on-repost',
  '--disable-renderer-backgrounding',
  '--disable-setuid-sandbox',
  '--disable-speech-api',
  '--disable-sync',
  '--hide-scrollbars',
  '--ignore-gpu-blacklist',
  '--metrics-recording-only',
  '--mute-audio',
  '--no-default-browser-check',
  '--no-first-run',
  '--no-pings',
  '--no-sandbox',
  '--no-zygote',
  '--password-store=basic',
  '--use-gl=swiftshader',
  '--use-mock-keychain',
];

async function closeBrowser() {
  if (browser) {
    const currentBrowser = browser;
    browser = undefined;
    page = undefined;
    try {
      await currentBrowser.close();
    } catch (error) {
      console.error("Ошибка при закрытии браузера:", error.message);
    }
  } else {
    page = undefined;
  }
}

async function htmlToImage(html, outputPath, norecurseve) {
  try {
    // В puppeteer 24+ метод isConnected() удалён. Проверяем живость браузера
    // по наличию процесса (.process()) — если он завершился, пересоздаём.
    const browserAlive = browser && browser.process() && !browser.process().killed;
    if (!browserAlive) {
      await closeBrowser();
      browser = await puppeteer.launch({ headless: "new", args: minimal_args });
    }
    if (!page || page.isClosed()) {
      page = await browser.newPage();
    }
    console.log("Генерируем изображение... ", outputPath)
    // setContent не ограничен длиной URL, в отличие от data:-ссылки
    await page.setContent(html, { waitUntil: "load", timeout: 60000 });
    await page.screenshot({ path: outputPath, fullPage: true });
    console.log("Изображение сгенерированно!")
  } catch (error) {
    console.error("Ошибка внутри генератора изображений");
    console.error(error);
    // Пересоздаём браузер при следующем вызове, иначе все дальнейшие
    // генерации будут падать на уже закрытом браузере/странице.
    await closeBrowser();
    throw error;
  }
}
module.exports = htmlToImage
