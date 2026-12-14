export function shareLinks(path: string, origin: string, title: string) {
  const url = new URL(path, origin).href;
  const x = new URL("https://twitter.com/intent/tweet");
  const linkedin = new URL("https://www.linkedin.com/sharing/share-offsite/");
  x.searchParams.set("text", `${title}`);
  x.searchParams.set("url", `\n\nRead more on ${url}`);
  linkedin.searchParams.set("url", url);
  return { url, x: x.href, linkedin: linkedin.href };
}
