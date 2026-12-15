import { useEffect } from "react";
import { useLocation } from "react-router";
import { publicOrigin } from "./content";

function setMeta(selector: string, attr: "name" | "property", key: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.content = content;
}

function setCanonical(href: string): void {
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "canonical";
    document.head.appendChild(link);
  }
  link.href = href;
}

/** Title, description, canonical and link-preview tags for one public page. */
export function usePageMeta(title: string, description: string): void {
  const { pathname } = useLocation();
  useEffect(() => {
    const full = pathname === "/" ? `Smash It Up Mandya · ${title}` : `${title} · Smash It Up Mandya`;
    const url = `${publicOrigin()}${pathname === "/" ? "/" : pathname}`;
    document.title = full;
    setMeta('meta[name="description"]', "name", "description", description);
    setMeta('meta[property="og:title"]', "property", "og:title", full);
    setMeta('meta[property="og:description"]', "property", "og:description", description);
    setMeta('meta[property="og:url"]', "property", "og:url", url);
    setCanonical(url);
  }, [title, description, pathname]);
}

/** Structured data for one page (FAQ, breadcrumbs). Removed again when the page unmounts. */
export function useJsonLd(id: string, data: object | null): void {
  const json = data ? JSON.stringify(data) : null;
  useEffect(() => {
    if (!json) return;
    const el = document.createElement("script");
    el.type = "application/ld+json";
    el.dataset.ld = id;
    el.text = json;
    document.head.appendChild(el);
    return () => el.remove();
  }, [id, json]);
}
