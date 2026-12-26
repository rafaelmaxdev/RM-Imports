export const IMAGE_SIZES = ["small", "medium", "large"] as const;
type ImageSize = typeof IMAGE_SIZES[number];
export type ImageCache = Partial<Record<ImageSize, string>>;

const NBA_SOURCE = "https://photo.yupoo.com/xingkong-sports/";

export function imageReferer(url: string): string {
  return url.startsWith(NBA_SOURCE) ? "https://xingkong-sports.x.yupoo.com/" : "https://minkang.x.yupoo.com/";
}

/** NBA albums point to a hash-named file. Its full-size sibling is big.jpg. */
export function imageVariant(url: string, size: ImageSize): string {
  const [path] = url.split(/[?#]/, 1);
  const variant = url.startsWith(NBA_SOURCE)
    ? path.replace(/\/[^/]+\.jpe?g$/i, `/${size === "large" ? "big" : size}.jpg`)
    : path.replace(/\/(small|medium|large)\.jpg$/i, `/${size}.jpg`);
  return variant + url.slice(path.length);
}

type Gallery = {
  imagem_urls: string[] | string | null;
  imagem_urls_feminina?: string[] | string | null;
  cached_image_urls?: ImageCache[] | null;
};

export function galleryUrls(product: Gallery): string[] {
  return [product.imagem_urls, product.imagem_urls_feminina].flat()
    .filter((url): url is string => typeof url === "string" && !!url);
}

/** Cache positions follow the main gallery, then the women's gallery. */
export function remapGalleryCache(previous: Gallery, current: Gallery): ImageCache[] {
  const urls = galleryUrls(previous);
  return galleryUrls(current).map(url => previous.cached_image_urls?.[urls.indexOf(url)] ?? {});
}
