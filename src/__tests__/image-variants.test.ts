import { describe, expect, it } from "vitest";
import { IMAGE_SIZES, imageReferer, imageVariant, remapGalleryCache } from "../../server/lib/image-variants";
import { yupooThumbnailUrl } from "../types";

const album = "https://photo.yupoo.com/xingkong-sports/abcdef/";

describe("supplier image variants", () => {
  it("uses the NBA supplier's real siblings for hash-named originals and proxy fallbacks", () => {
    const url = album + "12ac92.jpg";
    expect(IMAGE_SIZES.map(size => imageVariant(url, size))).toEqual([
      album + "small.jpg", album + "medium.jpg", album + "big.jpg",
    ]);
    expect(decodeURIComponent(yupooThumbnailUrl(url, "large"))).toContain(album + "big.jpg");
    expect(imageReferer(url)).toBe("https://xingkong-sports.x.yupoo.com/");
  });

  it("preserves other suppliers' filenames and query values", () => {
    const base = "https://photo.yupoo.com/minkang/1234/";
    expect(imageVariant(base + "small.jpg?v=1", "large")).toBe(base + "large.jpg?v=1");
    expect(imageVariant(base + "a123.jpg?original=/small.jpg", "large")).toBe(base + "a123.jpg?original=/small.jpg");
    expect(imageReferer(base + "a123.jpg")).toBe("https://minkang.x.yupoo.com/");
  });

  it("reorders cached variants with their original photos, including the women's gallery", () => {
    const previous = {
      imagem_urls: ["a", "b"], imagem_urls_feminina: ["c"],
      cached_image_urls: [{ small: "1" }, { medium: "2" }, { large: "3" }],
    };
    expect(remapGalleryCache(previous, { imagem_urls: ["b", "new", "a"], imagem_urls_feminina: ["c"] }))
      .toEqual([{ medium: "2" }, {}, { small: "1" }, { large: "3" }]);
  });
});
