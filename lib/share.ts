const READ_MORE = "Read more: ";

export class InvalidXPostError extends Error {
  constructor() {
    super("The generated post is too long or contains unsupported characters.");
  }
}

export function xShareText(title: string, generated = false) {
  return [title, READ_MORE].join("\n\n");
}

/**
 * Generated text is restricted to ASCII without URL-like punctuation, so each character weighs
 * one on X. Public article URLs are transformed to 23 characters by X; for local addresses,
 * conservatively allow for either the raw URL length or the transformed length.
 */
export function validGeneratedXPost(title: string, url?: string): boolean {
  let urlLength = 23;
  if (url !== undefined) {
    try {
      const parsed = new URL(url);
      if (!["http:", "https:"].includes(parsed.protocol)) return false;
      if (!parsed.hostname.includes(".") || /^\d+(?:\.\d+){3}$/.test(parsed.hostname)) {
        urlLength = Math.max(urlLength, parsed.href.length);
      }
    } catch {
      return false;
    }
  }
  return Boolean(title.trim()) &&
    /^[\x20-\x7e\n]+$/.test(title) &&
    !/[:/@\\]|[.](?=[a-zA-Z0-9])/.test(title) &&
    xShareText(title, true).length + 1 + urlLength <= 280;
}

export function shareLinks(path: string, origin: string, title: string, generated = false) {
  const url = new URL(path, origin).href;
  const x = new URL("https://twitter.com/intent/tweet");
  const linkedin = new URL("https://www.linkedin.com/sharing/share-offsite/");
  x.searchParams.set("text", xShareText(title, generated));
  x.searchParams.set("url", url);
  linkedin.searchParams.set("url", url);
  return { url, x: x.href, linkedin: linkedin.href };
}
