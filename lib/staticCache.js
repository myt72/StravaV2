const path = require("node:path");

const STATIC_EXTENSIONS = new Set([
  ".js", ".mjs", ".css", ".woff", ".woff2", ".ttf", ".otf",
  ".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg", ".avif", ".ico"
]);

function staticCacheOptions(root, { versionedAssets = false } = {}) {
  return {
    setHeaders(res, filename) {
      const relative = path.relative(root, filename).split(path.sep).join("/");
      if (!STATIC_EXTENSIONS.has(path.extname(filename).toLowerCase())) return;

      const builtAsset = versionedAssets &&
        /^assets\/[^/]+-[A-Za-z0-9_-]{8,}\.[^.]+$/.test(relative);
      const bikePhoto = /^images\/bikes\/[A-Za-z0-9_-]+\/\d+-[a-z0-9]{1,8}\.(jpg|png|webp|gif)$/.test(relative);
      const cacheControl = builtAsset
        ? "private, max-age=31536000, immutable"
        : bikePhoto
          ? "private, max-age=2592000, immutable"
          : "private, max-age=0, must-revalidate";

      res.setHeader("Cache-Control", cacheControl);
      res.removeHeader("Pragma");
      res.removeHeader("Expires");
    }
  };
}

module.exports = { staticCacheOptions };
