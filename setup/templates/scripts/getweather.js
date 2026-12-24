/**
 * XPKM User Script: `tp.user.getweather(city, qweatherKey)`
 * Resolves real domestic city via `.com.cn` direct route (immune to Clash/VPN foreign proxy exit IPs),
 * fetches Chinese 3-day weather + AQI via QWeather (matching target diary date) with key-less Open-Meteo
 * Chinese WMO fallback, e.g. `北京 ⛅多云，-4~1℃ 优 微风习习🌕`.
 */
const DEFAULT_QWEATHER_KEY = "524d78200dca4be4a8536a8355c4b575";
const MOON_EMOJIS = ["🌑", "🌒", "🌓", "🌔", "🌕", "🌖", "🌗", "🌘"];

function getAstronomicalMoon(dateStr) {
  const parts = String(dateStr || "").split("-").map(Number);
  const now = new Date();
  const dtUtc = Date.UTC(
    parts[0] || now.getFullYear(),
    (parts[1] || now.getMonth() + 1) - 1,
    parts[2] || now.getDate(),
    12,
    0,
    0,
  );
  const refUtc = Date.UTC(2000, 0, 6, 18, 14, 0);
  const synodicMs = 29.530588853 * 86400000;
  const phase = ((((dtUtc - refUtc) % synodicMs) + synodicMs) % synodicMs) / synodicMs;
  return MOON_EMOJIS[Math.floor(phase * 8 + 0.5) % 8] || "🌖";
}

function mapMoonNameToEmoji(moonName, dateStr) {
  const m = String(moonName || "");
  if (m.includes("新月") || m.includes("朔月")) return "🌑";
  if (m.includes("峨眉") || m.includes("娥眉")) return "🌒";
  if (m.includes("上弦")) return "🌓";
  if (m.includes("盈凸")) return "🌔";
  if (m.includes("满月")) return "🌕";
  if (m.includes("亏凸")) return "🌖";
  if (m.includes("下弦")) return "🌗";
  if (m.includes("残月")) return "🌘";
  return getAstronomicalMoon(dateStr);
}

function pickWeatherIcon(condZh) {
  const c = String(condZh || "");
  if (c.includes("雷")) return "⛈";
  if (c.includes("雪")) return "❄";
  if (c.includes("雨")) return "🌧";
  if (c.includes("云")) return "⛅";
  if (c.includes("晴")) return "🌞";
  if (c.includes("阴")) return "🌥";
  if (c.includes("雾") || c.includes("霾")) return "🌫";
  if (c.includes("风")) return "🍃";
  return "⛅";
}

function formatWindDesc(speedKmh, dirZh, scaleStr) {
  const s = Number(speedKmh || 0);
  if (s < 12) return "微风习习";
  if (s < 39) return "清风徐徐";
  if (dirZh && scaleStr) return `有${dirZh}出没，风力${scaleStr}级`;
  return `风速${Math.round(s)}km/h`;
}

function mapWmoCodeToZh(code) {
  const c = Number(code);
  if (c === 0) return "晴";
  if (c === 1 || c === 2) return "多云";
  if (c === 3) return "阴";
  if (c >= 45 && c <= 48) return "雾";
  if (c >= 51 && c <= 57) return "细雨";
  if (c >= 61 && c <= 67) return "小雨";
  if (c >= 71 && c <= 77) return "小雪";
  if (c >= 80 && c <= 82) return "阵雨";
  if (c >= 85 && c <= 86) return "阵雪";
  if (c >= 95) return "雷阵雨";
  return "多云";
}

async function fetchWithTimeout(url, timeoutMs = 2600) {
  const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), timeoutMs) : null;
  try {
    return await fetch(url, { method: "GET", ...(ac ? { signal: ac.signal } : {}) });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function detectDomesticLocation() {
  // 1. Primary `.com.cn` direct domestic IP endpoint (never routed via foreign Clash/Surge proxy exit nodes)
  try {
    const res = await fetchWithTimeout("https://whois.pconline.com.cn/ipJson.jsp?json=true", 2400);
    if (res.ok) {
      const buf = await res.arrayBuffer();
      let txt = "";
      try {
        txt = new TextDecoder("gbk").decode(buf);
      } catch {
        txt = new TextDecoder("utf-8").decode(buf);
      }
      const start = txt.indexOf("{");
      const end = txt.lastIndexOf("}");
      if (start >= 0 && end > start) {
        const obj = JSON.parse(txt.slice(start, end + 1));
        const rawCity = String(obj.city || obj.pro || "").replace(/[市省自治区特别行政区]+$/u, "").trim();
        const cityCode = String(obj.cityCode || "").trim();
        if (rawCity) return { city: rawCity, query: cityCode || rawCity };
      }
    }
  } catch {
    // Fall through to backup domestic endpoint
  }

  // 2. Secondary domestic IP endpoint (`myip.ipip.net`)
  try {
    const res = await fetchWithTimeout("https://myip.ipip.net/json", 2200);
    if (res.ok) {
      const data = await res.json();
      const loc = Array.isArray(data?.data?.location) ? data.data.location : [];
      const rawCity = String(loc[2] || loc[1] || "").replace(/[市省自治区]+$/u, "").trim();
      if (rawCity) return { city: rawCity, query: rawCity };
    }
  } catch {
    // Fall through to Beijing default
  }

  return { city: "北京", query: "北京" };
}

async function fetchQWeatherFormatted(locInfo, targetDate, key) {
  const geoRes = await fetchWithTimeout(
    `https://geoapi.qweather.com/v2/city/lookup?location=${encodeURIComponent(locInfo.query)}&key=${encodeURIComponent(key)}&number=1`,
    2500,
  );
  if (!geoRes.ok) return null;
  const geo = await geoRes.json();
  const hit = geo?.code === "200" ? geo?.location?.[0] : null;
  if (!hit?.id) return null;

  const cityName = locInfo.city || String(hit.name || "北京").replace(/市$/u, "");
  const [wRes, airRes] = await Promise.all([
    fetchWithTimeout(`https://devapi.qweather.com/v7/weather/3d?location=${encodeURIComponent(hit.id)}&key=${encodeURIComponent(key)}`, 2600),
    fetchWithTimeout(`https://devapi.qweather.com/v7/air/now?location=${encodeURIComponent(hit.id)}&key=${encodeURIComponent(key)}`, 2200).catch(() => null),
  ]);
  if (!wRes.ok) return null;
  const wData = await wRes.json();
  if (wData?.code !== "200" || !Array.isArray(wData.daily) || wData.daily.length === 0) return null;

  const day = wData.daily.find((d) => d.fxDate === targetDate) || wData.daily[0];
  let airCat = "";
  if (airRes && airRes.ok) {
    try {
      const airData = await airRes.json();
      if (airData?.code === "200" && airData?.now?.category) {
        airCat = String(airData.now.category).trim();
      }
    } catch {
      // Optional AQI
    }
  }

  const cond = String(day.textDay || "多云").trim();
  const icon = pickWeatherIcon(cond);
  const maxWind = Math.max(Number(day.windSpeedDay || 0), Number(day.windSpeedNight || 0));
  const windDesc = formatWindDesc(maxWind, day.windDirDay, day.windScaleDay);
  const moon = mapMoonNameToEmoji(day.moonPhase, targetDate);
  const airPart = airCat ? ` ${airCat}` : "";
  return `${cityName} ${icon}${cond}，${day.tempMin}~${day.tempMax}℃${airPart} ${windDesc}${moon}`;
}

async function fetchOpenMeteoChineseBackup(cityName, targetDate) {
  const geoRes = await fetchWithTimeout(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityName)}&count=1&language=zh&format=json`,
    2500,
  );
  if (!geoRes.ok) return null;
  const geo = await geoRes.json();
  const loc = geo?.results?.[0];
  if (!loc) return null;

  const wRes = await fetchWithTimeout(
    `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&daily=weathercode,temperature_2m_max,temperature_2m_min,windspeed_10m_max&timezone=auto`,
    2600,
  );
  if (!wRes.ok) return null;
  const w = await wRes.json();
  const dates = Array.isArray(w?.daily?.time) ? w.daily.time : [];
  let idx = dates.indexOf(targetDate);
  if (idx < 0) idx = 0;
  if (dates.length === 0) return null;

  const cond = mapWmoCodeToZh(w.daily.weathercode?.[idx]);
  const icon = pickWeatherIcon(cond);
  const tMin = Math.round(Number(w.daily.temperature_2m_min?.[idx] ?? 0));
  const tMax = Math.round(Number(w.daily.temperature_2m_max?.[idx] ?? 0));
  const windDesc = formatWindDesc(w.daily.windspeed_10m_max?.[idx] ?? 8);
  const moon = getAstronomicalMoon(targetDate);
  return `${cityName} ${icon}${cond}，${tMin}~${tMax}℃ ${windDesc}${moon}`;
}

async function getWeather(city, customKey) {
  const targetDate =
    typeof tp !== "undefined" && tp?.date?.now ? tp.date.now("YYYY-MM-DD") : new Date().toISOString().slice(0, 10);
  const moon = getAstronomicalMoon(targetDate);
  const cleanCity = typeof city === "string" ? city.trim() : "";
  const fallback = `${cleanCity ? cleanCity + " " : ""}⛅晴朗宜人 微风习习${moon}`;

  if (typeof fetch !== "function") {
    return fallback;
  }

  const locInfo = cleanCity ? { city: cleanCity, query: cleanCity } : await detectDomesticLocation();
  const qwKey = (typeof customKey === "string" && customKey.trim()) || DEFAULT_QWEATHER_KEY;

  try {
    const qw = await fetchQWeatherFormatted(locInfo, targetDate, qwKey);
    if (qw) return qw;
  } catch {
    // Fall back to Open-Meteo Chinese weather
  }

  try {
    const om = await fetchOpenMeteoChineseBackup(locInfo.city, targetDate);
    if (om) return om;
  } catch {
    // Fall back to static Chinese summary with domestic city
  }

  return `${locInfo.city} ⛅晴朗宜人 微风习习${moon}`;
}

module.exports = getWeather;
