/**
 * XPKM User Script: `tp.user.getTitleSnippet(msg)`
 * Extracts clean title stem when prefixed by category/date dashes.
 */
function getCleanTitle(msg) {
  const str = String(msg || "").trim();
  if (!str || str.includes("Untitled") || str.includes("未命名")) {
    return " ";
  }
  const count = (str.match(/-/g) || []).length;
  if (count === 0) return str;
  if (count === 2 && /(\d{4})-(\d{2})-(\d{2})/.test(str)) {
    return str;
  }
  return str.split("-").slice(1).join("-").trim() || str;
}

module.exports = getCleanTitle;
