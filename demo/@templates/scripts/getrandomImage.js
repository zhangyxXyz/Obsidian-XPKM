/**
 * XPKM User Script: `tp.user.getrandomImage(folder, isFormatDoubleChain)`
 * Picks a random banner image from `@attachments/banners` (seamlessly compatible with legacy `attachment/banner`).
 */
async function getrandomImage(folders, isFormatDoubleChain = false) {
  const raw = typeof folders === "string" ? folders.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").trim() : "";
  const folder = !raw || /^attachment\/banners?$/i.test(raw) ? "@attachments/banners" : raw;
  const prefix = folder.toLowerCase() + "/";
  const allFiles = app?.vault?.getFiles ? app.vault.getFiles() : [];
  const images = allFiles.filter((f) => {
    const p = String(f.path || "").replace(/\\/g, "/");
    return p.toLowerCase().startsWith(prefix) && /\.(?:jpe?g|png|webp|avif|gif)$/i.test(p);
  });

  if (images.length === 0) {
    return "@attachments/banners/blue-mountain-layers.jpg";
  }
  const picked = String(images[Math.floor(Math.random() * images.length)].path).replace(/\\/g, "/");
  return isFormatDoubleChain === true ? `[[${picked}]]` : picked;
}

module.exports = getrandomImage;
